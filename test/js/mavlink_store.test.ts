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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";

import type { SerialProtocol } from "../../src/js/serial";
import { MavlinkParser, type AnyMavlinkFrame } from "../../src/js/protocols/mavlink/codec";
import { MAV_AUTOPILOT, MAV_CMD, MAV_PROTOCOL_CAPABILITY, MAV_TYPE } from "../../src/js/protocols/mavlink/definitions";
import { CLOSE_TIMEOUT_MS } from "../../src/js/protocols/mavlink/link";
import { useMavlinkStore } from "../../src/stores/mavlink";
import { FakeTransport, vehicleFrame, vehicleHeartbeat } from "./mavlinkFakes";

function versionRequests(transport: FakeTransport): AnyMavlinkFrame[] {
    const parser = new MavlinkParser();
    return transport.sent
        .flatMap((data) => parser.push(data))
        .filter((f) => f.name === "COMMAND_LONG" && f.fields.command === MAV_CMD.REQUEST_MESSAGE);
}

function autopilotVersion(capabilities: bigint, header: { sysid?: number; compid?: number } = {}): Uint8Array {
    return vehicleFrame(
        "AUTOPILOT_VERSION",
        {
            capabilities,
            uid: 0n,
            flight_sw_version: 0x07ea0600,
            middleware_sw_version: 0,
            os_sw_version: 0,
            board_version: 0,
            vendor_id: 0,
            product_id: 0,
            flight_custom_version: [],
            middleware_custom_version: [],
            os_custom_version: [],
        },
        header,
    );
}

describe("useMavlinkStore", () => {
    let transport: FakeTransport;
    let store: ReturnType<typeof useMavlinkStore>;

    beforeEach(async () => {
        vi.useFakeTimers();
        setActivePinia(createPinia());
        transport = new FakeTransport();
        store = useMavlinkStore();
        store.setLinkOptions({ heartbeatIntervalMs: 0, createTransport: () => transport as unknown as SerialProtocol });
        expect(await store.connect("tcp://127.0.0.1:5762")).toBe(true);
    });

    afterEach(async () => {
        await store.disconnect();
        vi.useRealTimers();
    });

    it("is connected with no vehicle until a heartbeat arrives", () => {
        expect(store.status).toBe("connected");
        expect(store.path).toBe("tcp://127.0.0.1:5762");
        expect(store.vehicle).toBeNull();
        expect(store.vehicleAlive).toBe(false);
    });

    it("identifies Betaflight from the heartbeat", () => {
        transport.receive(vehicleHeartbeat());
        expect(store.vehicle).toEqual({
            sysid: 1,
            compid: 1,
            type: MAV_TYPE.QUADROTOR,
            autopilot: MAV_AUTOPILOT.BETAFLIGHT,
            baseMode: 0x51,
            customMode: 7,
            systemStatus: 3,
        });
        expect(store.isBetaflight).toBe(true);
        expect(store.vehicleAlive).toBe(true);
    });

    it("does not report another autopilot as Betaflight", () => {
        transport.receive(vehicleHeartbeat({}, MAV_AUTOPILOT.ARDUPILOTMEGA));
        expect(store.vehicle?.autopilot).toBe(MAV_AUTOPILOT.ARDUPILOTMEGA);
        expect(store.isBetaflight).toBe(false);
    });

    it("ignores heartbeats from ground stations and radios", () => {
        transport.receive(vehicleHeartbeat({ sysid: 255, compid: 190 }, MAV_AUTOPILOT.INVALID));
        expect(store.vehicle).toBeNull();
    });

    it("marks the vehicle lost after three seconds without a heartbeat", async () => {
        transport.receive(vehicleHeartbeat());
        await vi.advanceTimersByTimeAsync(2500);
        expect(store.vehicleAlive).toBe(true);
        await vi.advanceTimersByTimeAsync(1000);
        expect(store.vehicleAlive).toBe(false);
        transport.receive(vehicleHeartbeat({ seq: 1 }));
        expect(store.vehicleAlive).toBe(true);
    });

    it("stays with the first vehicle while it is alive, then adopts another", async () => {
        transport.receive(vehicleHeartbeat());
        transport.receive(vehicleHeartbeat({ sysid: 2 }));
        expect(store.vehicle?.sysid).toBe(1);

        await vi.advanceTimersByTimeAsync(3000);
        transport.receive(vehicleHeartbeat({ sysid: 2 }));
        expect(store.vehicle?.sysid).toBe(2);
    });

    it("counts a vehicle that comes back with the same ids after a silence as a new one", async () => {
        transport.receive(vehicleHeartbeat());
        transport.receive(autopilotVersion(BigInt(MAV_PROTOCOL_CAPABILITY.PARAM_ENCODE_BYTEWISE)));
        const first = store.vehicleId;
        transport.receive(vehicleHeartbeat({ seq: 1 }));
        expect(store.vehicleId).toBe(first);

        await vi.advanceTimersByTimeAsync(3000);
        transport.receive(vehicleHeartbeat({ seq: 2 }));
        expect(store.vehicleId).toBe(first + 1);
        // Asked again: the aircraft may be another one.
        expect(store.autopilotVersion).toBeNull();
    });

    it("counts another autopilot on the same ids as a new vehicle", () => {
        transport.receive(vehicleHeartbeat({}, MAV_AUTOPILOT.ARDUPILOTMEGA));
        const first = store.vehicleId;
        transport.receive(vehicleHeartbeat({ seq: 1 }));
        expect(store.vehicleId).toBe(first + 1);
        expect(store.isBetaflight).toBe(true);
    });

    it("asks the vehicle for AUTOPILOT_VERSION and retries until it answers", async () => {
        transport.receive(vehicleHeartbeat());
        let requests = versionRequests(transport);
        expect(requests).toHaveLength(1);
        expect(requests[0].fields).toMatchObject({
            target_system: 1,
            target_component: 1,
            param1: 148,
            confirmation: 0,
        });

        await vi.advanceTimersByTimeAsync(1000);
        requests = versionRequests(transport);
        expect(requests.map((f) => (f.fields as { confirmation: number }).confirmation)).toEqual([0, 1]);

        transport.receive(autopilotVersion(0n));
        await vi.advanceTimersByTimeAsync(5000);
        expect(versionRequests(transport)).toHaveLength(2);
    });

    it("stops the old vehicle's version requests when another autopilot takes its ids", async () => {
        transport.receive(vehicleHeartbeat({}, MAV_AUTOPILOT.ARDUPILOTMEGA));
        transport.receive(vehicleHeartbeat({ seq: 1 }));
        await vi.advanceTimersByTimeAsync(5000);
        // One for the first vehicle, three for the second.
        expect(versionRequests(transport)).toHaveLength(4);
    });

    it("stops asking after three attempts", async () => {
        transport.receive(vehicleHeartbeat());
        await vi.advanceTimersByTimeAsync(10_000);
        expect(versionRequests(transport)).toHaveLength(3);
    });

    it("reports parameter support from the bytewise capability", () => {
        transport.receive(vehicleHeartbeat());
        expect(store.supportsParams).toBe(false);
        transport.receive(
            autopilotVersion(BigInt(MAV_PROTOCOL_CAPABILITY.MAVLINK2 | MAV_PROTOCOL_CAPABILITY.PARAM_ENCODE_BYTEWISE)),
        );
        expect(store.autopilotVersion?.flightSwVersion).toBe(0x07ea0600);
        expect(store.supportsParams).toBe(true);
    });

    it("ignores AUTOPILOT_VERSION from another system", () => {
        transport.receive(vehicleHeartbeat());
        transport.receive(autopilotVersion(BigInt(MAV_PROTOCOL_CAPABILITY.PARAM_ENCODE_BYTEWISE), { sysid: 9 }));
        expect(store.autopilotVersion).toBeNull();
    });

    it("ignores AUTOPILOT_VERSION from another component of the vehicle", async () => {
        transport.receive(vehicleHeartbeat());
        transport.receive(autopilotVersion(BigInt(MAV_PROTOCOL_CAPABILITY.PARAM_ENCODE_BYTEWISE), { compid: 191 }));
        expect(store.autopilotVersion).toBeNull();
        // The flight controller is still asked.
        await vi.advanceTimersByTimeAsync(1000);
        expect(versionRequests(transport).length).toBeGreaterThan(1);
    });

    it("forgets the vehicle when the transport drops", () => {
        transport.receive(vehicleHeartbeat());
        transport.drop();
        expect(store.status).toBe("disconnected");
        expect(store.path).toBeNull();
        expect(store.vehicle).toBeNull();
        expect(store.getLink()).toBeNull();
    });

    it("forgets the vehicle on disconnect and closes the transport", async () => {
        transport.receive(vehicleHeartbeat());
        await store.disconnect();
        expect(store.status).toBe("disconnected");
        expect(store.vehicle).toBeNull();
        expect(transport.disconnect).toHaveBeenCalledOnce();
    });

    it("passes every frame to subscribers until they unsubscribe", () => {
        const listener = vi.fn();
        const unsubscribe = store.subscribe(listener);
        transport.receive(vehicleHeartbeat());
        expect(listener).toHaveBeenCalledWith(expect.objectContaining({ name: "HEARTBEAT" }));

        unsubscribe();
        transport.receive(vehicleHeartbeat({ seq: 1 }));
        expect(listener).toHaveBeenCalledOnce();
    });

    it("stays disconnected when disconnect runs during a pending connect", async () => {
        await store.disconnect();
        transport = new FakeTransport();
        transport.openLater = true;
        store.setLinkOptions({ heartbeatIntervalMs: 0, createTransport: () => transport as unknown as SerialProtocol });
        const pending = store.connect("tcp://127.0.0.1:5762");
        await vi.advanceTimersByTimeAsync(0);
        expect(store.status).toBe("connecting");

        await store.disconnect();
        expect(store.status).toBe("disconnected");
        transport.open();
        expect(await pending).toBe(false);
        expect(store.status).toBe("disconnected");
        expect(store.getLink()).toBeNull();
        expect(transport.disconnect).toHaveBeenCalled();
    });

    it("keeps only the newest of two overlapping connects", async () => {
        await store.disconnect();
        const first = new FakeTransport();
        const second = new FakeTransport();
        first.openLater = true;
        const transports = [first, second];
        store.setLinkOptions({
            heartbeatIntervalMs: 0,
            createTransport: () => transports.shift() as unknown as SerialProtocol,
        });
        const older = store.connect("tcp://127.0.0.1:5762");
        await vi.advanceTimersByTimeAsync(0);
        expect(await store.connect("tcp://127.0.0.1:5763")).toBe(true);

        first.open();
        expect(await older).toBe(false);
        expect(first.disconnect).toHaveBeenCalled();
        expect(store.path).toBe("tcp://127.0.0.1:5763");
        expect(store.status).toBe("connected");
    });

    /** Holds the open link's close until the returned function runs. */
    function holdClose(open: FakeTransport): () => void {
        let release!: () => void;
        open.disconnect.mockImplementationOnce(
            () => new Promise<boolean>((resolve) => (release = () => resolve(true))),
        );
        return () => release();
    }

    it("keeps a disconnect made while a connect waits for the old link to close", async () => {
        const release = holdClose(transport);
        const created = vi.fn(() => new FakeTransport() as unknown as SerialProtocol);
        store.setLinkOptions({ heartbeatIntervalMs: 0, createTransport: created });
        const pending = store.connect("tcp://127.0.0.1:5763");
        await vi.advanceTimersByTimeAsync(0);

        await store.disconnect();
        release();
        expect(await pending).toBe(false);
        expect(created).not.toHaveBeenCalled();
        expect(store.status).toBe("disconnected");
        expect(store.getLink()).toBeNull();
    });

    it("lets a newer connect win over one still waiting for the old link to close", async () => {
        const release = holdClose(transport);
        const older = new FakeTransport();
        const newer = new FakeTransport();
        const transports = [newer, older];
        store.setLinkOptions({
            heartbeatIntervalMs: 0,
            createTransport: () => transports.shift() as unknown as SerialProtocol,
        });
        const waiting = store.connect("tcp://127.0.0.1:5763");
        await vi.advanceTimersByTimeAsync(0);
        const newest = store.connect("tcp://127.0.0.1:5764");

        release();
        expect(await waiting).toBe(false);
        expect(await newest).toBe(true);
        expect(transports).toEqual([older]);
        expect(newer.disconnect).not.toHaveBeenCalled();
        expect(store.path).toBe("tcp://127.0.0.1:5764");
        expect(store.status).toBe("connected");
    });

    it("opens a new link only once a link closed without waiting has finished closing", async () => {
        const release = holdClose(transport);
        const created = vi.fn(() => new FakeTransport() as unknown as SerialProtocol);
        store.setLinkOptions({ heartbeatIntervalMs: 0, createTransport: created });
        void store.disconnect();
        const pending = store.connect("/dev/ttyUSB0");
        await vi.advanceTimersByTimeAsync(0);
        expect(created).not.toHaveBeenCalled();

        release();
        expect(await pending).toBe(true);
        expect(created).toHaveBeenCalledOnce();
    });

    it("opens a new link only once a superseded attempt has closed its transport", async () => {
        await store.disconnect();
        const first = new FakeTransport();
        const second = new FakeTransport();
        first.openLater = true;
        const release = holdClose(first);
        const transports = [first, second];
        const created = vi.fn(() => transports.shift() as unknown as SerialProtocol);
        store.setLinkOptions({ heartbeatIntervalMs: 0, createTransport: created });
        const older = store.connect("/dev/ttyUSB0");
        await vi.advanceTimersByTimeAsync(0);
        await store.disconnect();
        first.open();
        await vi.advanceTimersByTimeAsync(0);

        const newer = store.connect("/dev/ttyUSB0");
        await vi.advanceTimersByTimeAsync(0);
        expect(created).toHaveBeenCalledOnce();

        release();
        expect(await older).toBe(false);
        expect(await newer).toBe(true);
        expect(created).toHaveBeenCalledTimes(2);
    });

    it("opens a target only once a superseded open of that target has closed", async () => {
        await store.disconnect();
        const first = new FakeTransport();
        const second = new FakeTransport();
        first.openLater = true;
        const transports = [first, second];
        const created = vi.fn(() => transports.shift() as unknown as SerialProtocol);
        store.setLinkOptions({ heartbeatIntervalMs: 0, createTransport: created });
        const older = store.connect("/dev/ttyUSB0");
        await vi.advanceTimersByTimeAsync(0);
        const newer = store.connect("/dev/ttyUSB0");
        await vi.advanceTimersByTimeAsync(0);
        expect(created).toHaveBeenCalledOnce();

        first.open();
        expect(await older).toBe(false);
        expect(await newer).toBe(true);
        expect(created).toHaveBeenCalledTimes(2);
        expect(first.disconnect.mock.invocationCallOrder[0]).toBeLessThan(second.connect.mock.invocationCallOrder[0]);
    });

    it("opens a new link after a close that never finishes, once the close deadline passes", async () => {
        transport.disconnect.mockImplementationOnce(() => new Promise<boolean>(() => undefined));
        const created = vi.fn(() => new FakeTransport() as unknown as SerialProtocol);
        store.setLinkOptions({ heartbeatIntervalMs: 0, createTransport: created });
        void store.disconnect();
        const pending = store.connect("/dev/ttyUSB0");
        await vi.advanceTimersByTimeAsync(CLOSE_TIMEOUT_MS - 1);
        expect(created).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1);
        expect(await pending).toBe(true);
    });

    it("reports a failed open", async () => {
        await store.disconnect();
        transport = new FakeTransport();
        transport.failOpen = true;
        store.setLinkOptions({ heartbeatIntervalMs: 0, createTransport: () => transport as unknown as SerialProtocol });
        expect(await store.connect("/dev/ttyUSB1")).toBe(false);
        expect(store.status).toBe("disconnected");
        expect(store.path).toBeNull();
    });
});
