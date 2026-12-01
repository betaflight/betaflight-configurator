import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";

import type { SerialProtocol } from "../../src/js/serial";
import { MavlinkParser } from "../../src/js/protocols/mavlink/codec";
import { MAV_CMD, MAV_FRAME, MAV_MISSION_RESULT, SPEED_TYPE } from "../../src/js/protocols/mavlink/definitions";
import { MavlinkMissionClient } from "../../src/js/protocols/mavlink/mission";
import {
    compareMissions,
    orbitPeriodDs,
    planToMissionItems,
    type MissionItem,
    type PlanWaypoint,
} from "../../src/js/protocols/mavlink/missionItems";
import { useMavlinkStore } from "../../src/stores/mavlink";
import { useMavlinkMissionStore } from "../../src/stores/mavlinkMission";
import { FakeTransport, FakeVehicle, vehicleFrame, vehicleHeartbeat } from "./mavlinkFakes";

/** A Flight Plan tab waypoint: feet AMSL, knots, minutes. */
function wp(overrides: Partial<PlanWaypoint>): PlanWaypoint {
    return {
        latitude: -33.85,
        longitude: 151.21,
        altitude: 400,
        speed: 10,
        type: "flyover",
        duration: 0,
        pattern: "orbit",
        ...overrides,
    };
}

const ORBIT = { holdRadiusCm: 200, maxVelocityCmS: 500 };

/** Items as they arrive after crossing the wire, where the params and z are float32. */
function asWire(items: readonly MissionItem[]): MissionItem[] {
    return items.map((it) => ({
        ...it,
        param1: Math.fround(it.param1),
        param2: Math.fround(it.param2),
        param3: Math.fround(it.param3),
        param4: Math.fround(it.param4),
        z: Math.fround(it.z),
    }));
}

describe("planToMissionItems", () => {
    it("converts the Flight Plan tab's units to the firmware's", () => {
        const { items } = planToMissionItems([wp({ altitude: 400, speed: 10, duration: 0.5 })], {
            speedItems: true,
            orbit: ORBIT,
        });
        // 10 kn = 514 cm/s, 400 ft = 12192 cm, 0.5 min = 300 ds.
        expect(items).toEqual([
            expect.objectContaining({ command: MAV_CMD.DO_CHANGE_SPEED, param1: SPEED_TYPE.GROUNDSPEED, param2: 5.14 }),
            expect.objectContaining({
                command: MAV_CMD.NAV_WAYPOINT,
                frame: MAV_FRAME.GLOBAL_INT,
                x: -338500000,
                y: 1512100000,
                z: 121.92,
                param1: 30,
                param3: 0,
            }),
        ]);
    });

    it("marks fly-by with a pass radius and flyover without", () => {
        const { items } = planToMissionItems([wp({ type: "flyover" }), wp({ type: "flyby" })], {
            speedItems: false,
        });
        expect(items.map((it) => it.param3)).toEqual([0, 1]);
    });

    it("sends a speed item only where the speed changes, and none before modifiers", () => {
        const plan = [wp({ speed: 10 }), wp({ speed: 10 }), wp({ type: "delay", duration: 1 }), wp({ speed: 20 })];
        const commands = planToMissionItems(plan, { speedItems: true }).items.map((it) => it.command);
        expect(commands).toEqual([
            MAV_CMD.DO_CHANGE_SPEED,
            MAV_CMD.NAV_WAYPOINT,
            MAV_CMD.NAV_WAYPOINT,
            MAV_CMD.NAV_DELAY,
            MAV_CMD.DO_CHANGE_SPEED,
            MAV_CMD.NAV_WAYPOINT,
        ]);
    });

    it("returns to the default speed with -2, never a speed of 0", () => {
        const { items } = planToMissionItems([wp({ speed: 10 }), wp({ speed: 0 })], { speedItems: true });
        const speeds = items.filter((it) => it.command === MAV_CMD.DO_CHANGE_SPEED).map((it) => it.param2);
        expect(speeds).toEqual([5.14, -2]);
    });

    it("turns an orbit hold's duration into turns at the firmware's orbit rate", () => {
        // 2 m radius at the 5 m/s default is capped at 0.25 rad/s: 2π / 0.25 = 25.13 s = 251 ds.
        expect(orbitPeriodDs(0, ORBIT)).toBe(251);
        const { items } = planToMissionItems([wp({ type: "hold", pattern: "orbit", duration: 1, speed: 0 })], {
            speedItems: false,
            orbit: ORBIT,
        });
        expect(items[0]).toMatchObject({ command: MAV_CMD.NAV_LOITER_TURNS, param3: 2 });
        expect(items[0].param1).toBeCloseTo(600 / 251, 6);
    });

    it("reports a figure 8, which MAVLink can't carry, and sends a timed hold", () => {
        const result = planToMissionItems([wp({}), wp({ type: "hold", pattern: "figure8", duration: 2 })], {
            speedItems: false,
        });
        expect(result.losses).toEqual([{ waypoint: 1, kind: "figure8" }]);
        expect(result.items[1]).toMatchObject({ command: MAV_CMD.NAV_LOITER_TIME, param1: 120 });
    });

    it("converts the modifiers, which have no position", () => {
        const { items } = planToMissionItems(
            [
                wp({ type: "alt_change", altitude: 100 }),
                wp({ type: "delay", duration: 0.25 }),
                wp({ type: "yaw_rate", speed: 45 }),
            ],
            { speedItems: true },
        );
        expect(items).toEqual([
            expect.objectContaining({ command: MAV_CMD.NAV_CONTINUE_AND_CHANGE_ALT, x: 0, y: 0, z: 30.48 }),
            expect.objectContaining({ command: MAV_CMD.NAV_DELAY, param1: 15, x: 0, z: 0 }),
            expect.objectContaining({ command: MAV_CMD.NAV_SET_YAW_SPEED, param2: 45 }),
        ]);
    });

    it("converts land and takeoff with their position", () => {
        const { items } = planToMissionItems([wp({ type: "takeoff" }), wp({ type: "land" })], { speedItems: false });
        expect(items.map((it) => [it.command, it.x])).toEqual([
            [MAV_CMD.NAV_TAKEOFF, -338500000],
            [MAV_CMD.NAV_LAND, -338500000],
        ]);
    });
});

describe("compareMissions", () => {
    const sent = planToMissionItems([wp({ type: "flyover", speed: 10 }), wp({ type: "flyby", speed: 10 })], {
        speedItems: true,
    }).items;
    const withoutSpeeds = sent.filter((it) => it.command !== MAV_CMD.DO_CHANGE_SPEED);

    it("finds nothing when the vehicle kept the mission", () => {
        expect(compareMissions(sent, sent, { passRadiusKept: true })).toEqual([]);
    });

    it("reports dropped speed items on the waypoints they applied to", () => {
        expect(compareMissions(sent, withoutSpeeds, { passRadiusKept: true })).toEqual([
            { waypoint: 0, kind: "speed" },
            { waypoint: 1, kind: "speed" },
        ]);
    });

    it("reports a flyover that came back as fly-by, only when the firmware keeps the pass radius", () => {
        const flipped: MissionItem[] = sent.map((it) =>
            it.command === MAV_CMD.NAV_WAYPOINT ? { ...it, param3: it.param3 > 0 ? 0 : 1 } : it,
        );
        expect(compareMissions(sent, flipped, { passRadiusKept: true })).toEqual([
            { waypoint: 0, kind: "flyover" },
            { waypoint: 1, kind: "flyover" },
        ]);
        expect(compareMissions(sent, flipped, { passRadiusKept: false })).toEqual([]);
    });

    it("reports changed durations and missing items", () => {
        const changed = [{ ...sent[0] }, { ...sent[1], param1: 9 }];
        expect(compareMissions(sent, changed, { passRadiusKept: true })).toEqual([
            { waypoint: 0, kind: "duration" },
            { waypoint: 1, kind: "missing" },
        ]);
    });
});

describe("MavlinkMissionClient", () => {
    let vehicle: FakeVehicle;
    let client: MavlinkMissionClient;

    beforeEach(() => {
        vi.useFakeTimers();
        vehicle = new FakeVehicle([]);
        client = new MavlinkMissionClient(vehicle.sender, { sysid: 1, compid: 1 });
        const parser = new MavlinkParser();
        vehicle.deliver = (bytes) => parser.push(bytes).forEach((frame) => client.handleFrame(frame));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    const plan = planToMissionItems([wp({}), wp({ type: "flyby", speed: 20 }), wp({ type: "land" })], {
        speedItems: true,
    }).items;

    it("uploads every item the vehicle requests, then reads them back", async () => {
        const upload = await client.upload(plan);
        expect(upload.result).toBe(MAV_MISSION_RESULT.MAV_MISSION_ACCEPTED);
        expect(upload.missionId).toBe(vehicle.missionId());
        expect(upload.missionId).not.toBe(0);
        expect(vehicle.mission).toEqual(asWire(plan));

        const download = await client.download();
        expect(download).toEqual({ items: asWire(plan), missionId: upload.missionId });
    });

    it("asks again for an item the link dropped", async () => {
        vehicle.mission = [...plan];
        vehicle.dropMissionItems = new Set([2]);
        const pending = client.download();
        await vi.advanceTimersByTimeAsync(1500);
        expect((await pending).items).toEqual(asWire(plan));
    });

    it("resends the count when the vehicle never asks for the first item", async () => {
        vehicle.ignore.MISSION_COUNT = 1;
        const pending = client.upload(plan);
        await vi.advanceTimersByTimeAsync(1500);
        expect((await pending).result).toBe(MAV_MISSION_RESULT.MAV_MISSION_ACCEPTED);
    });

    it("reports the vehicle's refusal while it flies the mission", async () => {
        vehicle.flyingMission = true;
        expect((await client.upload(plan)).result).toBe(MAV_MISSION_RESULT.MAV_MISSION_DENIED);
        expect(await client.clear()).toBe(MAV_MISSION_RESULT.MAV_MISSION_DENIED);
    });

    it("clears the mission", async () => {
        vehicle.mission = [...plan];
        expect(await client.clear()).toBe(MAV_MISSION_RESULT.MAV_MISSION_ACCEPTED);
        expect(vehicle.mission).toEqual([]);
    });

    it("gives up on a vehicle that stops answering", async () => {
        vehicle.ignore.MISSION_REQUEST_LIST = 10;
        const pending = client.download();
        await vi.advanceTimersByTimeAsync(5000);
        expect(await pending).toEqual({ items: null, missionId: 0 });
    });
});

describe("useMavlinkMissionStore", () => {
    let transport: FakeTransport;
    let vehicle: FakeVehicle;
    let mavlink: ReturnType<typeof useMavlinkStore>;
    let mission: ReturnType<typeof useMavlinkMissionStore>;

    beforeEach(async () => {
        setActivePinia(createPinia());
        transport = new FakeTransport();
        vehicle = new FakeVehicle([]);
        vehicle.deliver = (bytes) => transport.receive(bytes);
        transport.send.mockImplementation(async (data: Uint8Array) => {
            vehicle.accept(data);
            return { bytesSent: data.length };
        });
        mavlink = useMavlinkStore();
        mavlink.setLinkOptions({
            heartbeatIntervalMs: 0,
            createTransport: () => transport as unknown as SerialProtocol,
        });
        mission = useMavlinkMissionStore();
        await mavlink.connect("tcp://127.0.0.1:5762");
        transport.receive(vehicleHeartbeat());
        await Promise.resolve();
    });

    afterEach(async () => {
        await mavlink.disconnect();
    });

    const plan = [
        wp({ type: "flyover", speed: 10 }),
        wp({ type: "flyby", speed: 20 }),
        wp({ type: "land", speed: 20 }),
    ];

    it("uploads a plan to fixed firmware with nothing lost", async () => {
        const report = await mission.uploadPlan(plan);
        expect(report).toEqual({
            result: MAV_MISSION_RESULT.MAV_MISSION_ACCEPTED,
            losses: [],
            differences: [],
            verified: true,
        });
        expect(mission.items).toHaveLength(5);
        expect(mission.loadedMissionId).toBe(vehicle.missionId());
    });

    it("falls back without speed items on older firmware and reports what it lost", async () => {
        vehicle.missionRoundTrip = false;
        const report = await mission.uploadPlan(plan);
        expect(report?.result).toBe(MAV_MISSION_RESULT.MAV_MISSION_ACCEPTED);
        // The flyover is lost (older firmware flies every waypoint as fly-by) and so are the speeds.
        expect(report?.losses).toEqual([{ waypoint: 0, kind: "flyover" }]);
        expect(report?.differences).toEqual([
            { waypoint: 0, kind: "speed" },
            { waypoint: 1, kind: "speed" },
            { waypoint: 2, kind: "speed" },
        ]);
        expect(vehicle.mission.some((it) => it.command === MAV_CMD.DO_CHANGE_SPEED)).toBe(false);
    });

    it("reports an upload refused while the mission is flown", async () => {
        vehicle.flyingMission = true;
        expect((await mission.uploadPlan(plan))?.result).toBe(MAV_MISSION_RESULT.MAV_MISSION_DENIED);
    });

    it("notices the mission changed on the vehicle from MISSION_CURRENT's id", async () => {
        await mission.uploadPlan(plan);
        const current = (missionId: number) =>
            transport.receive(
                vehicleFrame("MISSION_CURRENT", {
                    seq: 1,
                    total: 5,
                    mission_state: 2,
                    mission_mode: 0,
                    mission_id: missionId,
                }),
            );
        current(mission.loadedMissionId);
        expect(mission.stale).toBe(false);
        expect(mission.currentSeq).toBe(1);
        current(mission.loadedMissionId + 1);
        expect(mission.stale).toBe(true);
    });

    it("falls back to the item count for firmware without mission ids", async () => {
        vehicle.missionRoundTrip = false;
        vehicle.mission = planToMissionItems(plan, { speedItems: false }).items;
        await mission.download();
        const current = (total: number) =>
            transport.receive(vehicleFrame("MISSION_CURRENT", { seq: 0, total, mission_state: 0, mission_mode: 0 }));
        current(3);
        expect(mission.stale).toBe(false);
        current(4);
        expect(mission.stale).toBe(true);
    });

    it("clears the mission", async () => {
        await mission.uploadPlan(plan);
        expect(await mission.clear()).toBe(MAV_MISSION_RESULT.MAV_MISSION_ACCEPTED);
        expect(mission.items).toEqual([]);
    });
});
