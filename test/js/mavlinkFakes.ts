/*
 * This file is part of Betaflight.
 *
 * Betaflight is free software. You can redistribute this software
 * and/or modify this software under the terms of the GNU General
 * Public License as published by the Free Software Foundation,
 * either version 3 of the License, or (at your option) any later
 * version.
 *
 * Betaflight is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 *
 * See the GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public
 * License along with this software.
 *
 * If not, see <http://www.gnu.org/licenses/>.
 */

import { vi } from "vitest";

import { encodeFrame, type MavlinkMessageInput, type MavlinkMessageName } from "../../src/js/protocols/mavlink/codec";
import { MAV_AUTOPILOT, MAV_STATE, MAV_TYPE } from "../../src/js/protocols/mavlink/definitions";

/** A transport double that behaves like the real ones: "connect" with detail false on failure, "receive" chunks. */
export class FakeTransport extends EventTarget {
    connected = false;
    failOpen = false;
    /** Resolve connect() first and dispatch "connect" only when open() is called, as a WebSocket does. */
    openLater = false;
    sent: Uint8Array[] = [];

    connect = vi.fn((_path: string, _options?: unknown): Promise<boolean | void> => {
        if (this.openLater) {
            return Promise.resolve(undefined);
        }
        if (this.failOpen) {
            this.dispatchEvent(new CustomEvent("connect", { detail: false }));
            return Promise.resolve(false);
        }
        this.open();
        return Promise.resolve(true);
    });

    open(): void {
        this.connected = true;
        this.dispatchEvent(new CustomEvent("connect", { detail: { connectionId: "fake" } }));
    }

    disconnect = vi.fn((): Promise<boolean> => {
        this.connected = false;
        // The real transports announce their own disconnect too.
        this.dispatchEvent(new CustomEvent("disconnect", { detail: true }));
        return Promise.resolve(true);
    });

    dispose = vi.fn((): Promise<void> => Promise.resolve());

    send = vi.fn((data: Uint8Array): Promise<{ bytesSent: number }> => {
        this.sent.push(data);
        return Promise.resolve({ bytesSent: data.length });
    });

    getDevices = vi.fn((): Promise<unknown[]> => Promise.resolve([]));

    getConnectedDevice(): unknown {
        return null;
    }

    receive(data: Uint8Array): void {
        this.dispatchEvent(new CustomEvent("receive", { detail: data }));
    }

    /** The peer went away. */
    drop(): void {
        this.connected = false;
        this.dispatchEvent(new CustomEvent("disconnect", { detail: false }));
    }
}

/** A frame as the flight controller (system 1, component 1) sends it. */
export function vehicleFrame<N extends MavlinkMessageName>(
    name: N,
    input: MavlinkMessageInput<N>,
    header: { sysid?: number; compid?: number; seq?: number } = {},
): Uint8Array {
    return encodeFrame(name, input, { sysid: header.sysid ?? 1, compid: header.compid ?? 1, seq: header.seq ?? 0 });
}

export function vehicleHeartbeat(
    header: { sysid?: number; compid?: number; seq?: number } = {},
    autopilot: number = MAV_AUTOPILOT.BETAFLIGHT,
): Uint8Array {
    return vehicleFrame(
        "HEARTBEAT",
        { type: MAV_TYPE.QUADROTOR, autopilot, base_mode: 0x51, custom_mode: 7, system_status: MAV_STATE.STANDBY },
        header,
    );
}
