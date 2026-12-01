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

import type { SerialConnectOptions, SerialProtocol } from "../../serial";
import {
    encodeFrame,
    MavlinkParser,
    type AnyMavlinkFrame,
    type MavlinkMessageInput,
    type MavlinkMessageName,
    type MavlinkParserStats,
} from "./codec";
import { MAV_AUTOPILOT, MAV_COMPONENT, MAV_STATE, MAV_TYPE } from "./definitions";
import { createMavlinkTransport, mavlinkTransportKind } from "./transport";

const logHead = "[MAVLINK]";

/** Outlasts the 15 s TCP handshake budget of the native backends (tcp.rs, BetaflightTcpPlugin.java). */
const CONNECT_TIMEOUT_MS = 20_000;

export interface MavlinkLinkOptions {
    /** Our system id. 255 is the conventional ground station id. */
    sysid?: number;
    compid?: number;
    /** GCS heartbeat period; 0 sends none. */
    heartbeatIntervalMs?: number;
    createTransport?: (path: string) => SerialProtocol;
}

/**
 * One MAVLink connection, separate from the MSP connection: its own transport, framing and
 * sequence numbers. Emits `message` (detail: the decoded frame) and `close` (the transport went away).
 *
 * While open it sends a GCS heartbeat (MAV_TYPE_GCS, MAV_AUTOPILOT_INVALID), which is how the firmware
 * tracks a ground station. With a GCS-loss failsafe configured, stopping it in flight triggers that failsafe.
 */
/** How long closing a transport may take; a close that never settles must not hold up what follows. */
export const CLOSE_TIMEOUT_MS = 5000;

/** Closes a transport, waiting at most CLOSE_TIMEOUT_MS. Never rejects. */
async function closeTransport(transport: SerialProtocol): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
            console.warn(`${logHead} The transport did not close in time; going on without it.`);
            resolve();
        }, CLOSE_TIMEOUT_MS);
    });
    const closed = (async () => {
        try {
            await transport.disconnect();
        } catch (error) {
            console.error(`${logHead} Error closing the link:`, error);
        }
    })();
    await Promise.race([closed, deadline]);
    clearTimeout(timer);
}

/** Each connect makes its own transport; once the link is done with one, it releases its native listeners. */
async function release(transport: SerialProtocol): Promise<void> {
    try {
        await transport.dispose?.();
    } catch (error) {
        console.warn(`${logHead} Failed to release a transport:`, error);
    }
}

export class MavlinkLink extends EventTarget {
    readonly sysid: number;
    readonly compid: number;
    private readonly heartbeatIntervalMs: number;
    private readonly createTransport: (path: string) => SerialProtocol;

    private transport: SerialProtocol | null = null;
    private readonly parser = new MavlinkParser();
    private seq = 0;
    private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    private bytesReceived = 0;
    private bytesSent = 0;

    constructor(options: MavlinkLinkOptions = {}) {
        super();
        this.sysid = options.sysid ?? 255;
        this.compid = options.compid ?? MAV_COMPONENT.MAV_COMP_ID_MISSIONPLANNER;
        this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 1000;
        this.createTransport = options.createTransport ?? createMavlinkTransport;
    }

    get connected(): boolean {
        return this.transport !== null;
    }

    get stats(): MavlinkParserStats & { bytesReceived: number; bytesSent: number } {
        return { ...this.parser.stats, bytesReceived: this.bytesReceived, bytesSent: this.bytesSent };
    }

    private readonly onReceive = (event: Event): void => {
        const data = (event as CustomEvent<Uint8Array>).detail;
        this.bytesReceived += data.byteLength;
        for (const frame of this.parser.push(data)) {
            this.dispatchEvent(new CustomEvent<AnyMavlinkFrame>("message", { detail: frame }));
        }
    };

    private readonly onDisconnect = (): void => {
        const transport = this.transport;
        if (transport) {
            this.teardown();
            void release(transport);
            this.dispatchEvent(new Event("close"));
        }
    };

    /**
     * Opens the link. Resolves false when the transport could not open.
     * @param path - a serial port path, tcp://host:port, or ws(s)://host:port
     */
    async connect(path: string, options?: SerialConnectOptions): Promise<boolean> {
        if (this.transport) {
            await this.disconnect();
        }
        let transport: SerialProtocol;
        try {
            transport = this.createTransport(path);
        } catch (error) {
            console.error(`${logHead} No transport for ${path}:`, error);
            return false;
        }

        // A new transport instance may not have listed its ports yet, and serial transports open by path.
        if (mavlinkTransportKind(path) === "serial") {
            await transport.getDevices?.();
        }

        // Transports differ in what connect() resolves (a WebSocket resolves before it opens), but every
        // one dispatches "connect" with the detail false on failure. One deadline bounds both, so an adapter
        // call that never settles can't hold the link in "connecting".
        const opened = new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => finish(false), CONNECT_TIMEOUT_MS);
            const onConnect = (event: Event) => finish((event as CustomEvent<unknown>).detail !== false);
            function finish(ok: boolean) {
                clearTimeout(timer);
                transport.removeEventListener("connect", onConnect);
                resolve(ok);
            }
            transport.addEventListener("connect", onConnect);
        });
        const adapter = (async () => {
            try {
                return await transport.connect(path, options);
            } catch (error) {
                console.error(`${logHead} Failed to open ${path}:`, error);
                return false;
            }
        })();
        const ok = await Promise.race([adapter.then((result) => (result === false ? false : opened)), opened]);
        if (!ok) {
            const close = () => closeTransport(transport);
            await close();
            // An adapter that settles after the deadline may still open the port; close it then too.
            void adapter.then(async (result) => {
                if (result !== false) {
                    await close();
                }
            });
            void release(transport);
            return false;
        }

        this.transport = transport;
        this.parser.reset();
        this.bytesReceived = 0;
        this.bytesSent = 0;
        transport.addEventListener("receive", this.onReceive);
        transport.addEventListener("disconnect", this.onDisconnect);
        if (this.heartbeatIntervalMs > 0) {
            void this.sendHeartbeat();
            this.heartbeatTimer = setInterval(() => void this.sendHeartbeat(), this.heartbeatIntervalMs);
        }
        return true;
    }

    async disconnect(): Promise<void> {
        const transport = this.transport;
        if (!transport) {
            return;
        }
        this.teardown();
        await closeTransport(transport);
        // Not awaited: the link is done with the transport, and a release that never settles must not
        // hold up the disconnect, or a connect waiting for it.
        void release(transport);
    }

    private teardown(): void {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
        this.transport?.removeEventListener("receive", this.onReceive);
        this.transport?.removeEventListener("disconnect", this.onDisconnect);
        this.transport = null;
        this.parser.reset();
    }

    /** Sends one message. Resolves false when the link is closed or the transport wrote nothing. */
    async send<N extends MavlinkMessageName>(name: N, input: MavlinkMessageInput<N>): Promise<boolean> {
        const transport = this.transport;
        if (!transport?.send) {
            return false;
        }
        const frame = encodeFrame(name, input, { sysid: this.sysid, compid: this.compid, seq: this.seq });
        this.seq = (this.seq + 1) & 0xff;
        try {
            const { bytesSent } = await transport.send(frame);
            this.bytesSent += bytesSent;
            return bytesSent === frame.length;
        } catch (error) {
            console.error(`${logHead} Failed to send ${name}:`, error);
            return false;
        }
    }

    private sendHeartbeat(): Promise<boolean> {
        return this.send("HEARTBEAT", {
            type: MAV_TYPE.GCS,
            autopilot: MAV_AUTOPILOT.INVALID,
            base_mode: 0,
            custom_mode: 0,
            system_status: MAV_STATE.ACTIVE,
        });
    }
}
