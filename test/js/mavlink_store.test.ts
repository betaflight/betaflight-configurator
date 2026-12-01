import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";

import type { SerialProtocol } from "../../src/js/serial";
import { MavlinkParser, type AnyMavlinkFrame } from "../../src/js/protocols/mavlink/codec";
import { MAV_AUTOPILOT, MAV_CMD, MAV_PROTOCOL_CAPABILITY, MAV_TYPE } from "../../src/js/protocols/mavlink/definitions";
import { useMavlinkStore } from "../../src/stores/mavlink";
import { FakeTransport, vehicleFrame, vehicleHeartbeat } from "./mavlinkFakes";

function versionRequests(transport: FakeTransport): AnyMavlinkFrame[] {
    const parser = new MavlinkParser();
    return transport.sent
        .flatMap((data) => parser.push(data))
        .filter((f) => f.name === "COMMAND_LONG" && f.fields.command === MAV_CMD.REQUEST_MESSAGE);
}

function autopilotVersion(capabilities: bigint, header: { sysid?: number } = {}): Uint8Array {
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
