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
import { MavlinkParser } from "../../src/js/protocols/mavlink/codec";
import {
    MAV_AUTOPILOT,
    MAV_CMD,
    MAV_FRAME,
    MAV_MISSION_RESULT,
    MISSION_STATE,
    SPEED_TYPE,
} from "../../src/js/protocols/mavlink/definitions";
import { MavlinkMissionClient } from "../../src/js/protocols/mavlink/mission";
import {
    compareMissions,
    orbitPeriodDs,
    planToMissionItems,
    type MissionItem,
    type PlanWaypoint,
} from "../../src/js/protocols/mavlink/missionItems";
import { useMavlinkStore } from "../../src/stores/mavlink";
import { missionTotal, useMavlinkMissionStore } from "../../src/stores/mavlinkMission";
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

    it("computes orbit turns at the default speed when no speed items go with them", () => {
        // On a 20 m radius 2 kn (103 cm/s) orbits at 0.0515 rad/s, the 5 m/s default at the 0.25 rad/s cap.
        const wide = { holdRadiusCm: 2000, maxVelocityCmS: 500 };
        const hold = [wp({ type: "hold", pattern: "orbit", duration: 1, speed: 2 })];
        const withSpeed = planToMissionItems(hold, { speedItems: true, orbit: wide }).items.at(-1)!;
        const without = planToMissionItems(hold, { speedItems: false, orbit: wide }).items.at(-1)!;
        expect(withSpeed.param1).toBeCloseTo(600 / orbitPeriodDs(103, wide), 6);
        expect(without.param1).toBeCloseTo(600 / orbitPeriodDs(0, wide), 6);
        expect(without.param1).not.toBeCloseTo(withSpeed.param1, 3);
    });

    it("reports a figure 8, which MAVLink can't carry, and sends a timed hold", () => {
        const result = planToMissionItems([wp({}), wp({ type: "hold", pattern: "figure8", duration: 2 })], {
            speedItems: false,
        });
        expect(result.losses).toEqual([{ waypoint: 1, kind: "figure8" }]);
        expect(result.items[1]).toMatchObject({ command: MAV_CMD.NAV_LOITER_TIME, param1: 120 });
    });

    it("converts the modifiers, which have no position, and reports the yaw rate MAVLink can't carry", () => {
        const { items, losses, waypoints } = planToMissionItems(
            [
                wp({ type: "alt_change", altitude: 100 }),
                wp({ type: "delay", duration: 0.25 }),
                wp({ type: "yaw_rate", speed: 45 }),
            ],
            { speedItems: true },
        );
        expect(items).toEqual([
            expect.objectContaining({ command: MAV_CMD.NAV_CONTINUE_AND_CHANGE_ALT, x: 0, y: 0, z: 30.48 }),
            expect.objectContaining({
                command: MAV_CMD.NAV_DELAY,
                param1: 15,
                param2: -1,
                param3: -1,
                param4: -1,
                x: 0,
                z: 0,
            }),
        ]);
        // NAV_SET_YAW_SPEED's param2 is a vehicle speed, not a yaw rate: nothing is sent for it.
        expect(losses).toEqual([{ waypoint: 2, kind: "yaw_rate" }]);
        expect(waypoints).toEqual([0, 1]);
    });

    it("leaves a positional item's yaw to the vehicle (NaN), never north", () => {
        const plan = [
            wp({ type: "takeoff" }),
            wp({}),
            wp({ type: "hold", pattern: "orbit", duration: 1 }),
            wp({ type: "hold", pattern: "figure8", duration: 1 }),
            wp({ type: "land" }),
        ];
        const { items } = planToMissionItems(plan, { speedItems: true });
        const positional = items.filter((it) => it.command !== MAV_CMD.DO_CHANGE_SPEED);
        expect(positional).toHaveLength(5);
        expect(positional.every((it) => Number.isNaN(it.param4))).toBe(true);
        expect(items.find((it) => it.command === MAV_CMD.DO_CHANGE_SPEED)?.param4).toBe(0);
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

    it("judges an orbit's duration at each side's own speed", () => {
        const wide = { holdRadiusCm: 2000, maxVelocityCmS: 500 };
        const hold = [wp({ type: "hold", pattern: "orbit", duration: 1, speed: 2 })];
        const intended = planToMissionItems(hold, { speedItems: true, orbit: wide }).items;
        const fallback = planToMissionItems(hold, { speedItems: false, orbit: wide }).items;
        // The speedless fallback holds as long as planned: only the speed is reported.
        expect(compareMissions(intended, asWire(fallback), { passRadiusKept: true, orbit: wide })).toEqual([
            { waypoint: 0, kind: "speed" },
        ]);
        // Turns computed at the plan's speed but flown at the default would end the hold early.
        const atPlanSpeed = intended.filter((it) => it.command !== MAV_CMD.DO_CHANGE_SPEED);
        expect(compareMissions(intended, atPlanSpeed, { passRadiusKept: true, orbit: wide })).toContainEqual({
            waypoint: 0,
            kind: "duration",
        });
    });

    it("reports changed positions and altitudes, but not the wire's rounding", () => {
        const plan = planToMissionItems([wp({}), wp({ latitude: -33.86 })], { speedItems: false }).items;
        expect(compareMissions(plan, asWire(plan), { passRadiusKept: true })).toEqual([]);
        const moved = plan.map((it, i) => (i === 1 ? { ...it, x: it.x + 10, z: it.z + 1 } : it));
        expect(compareMissions(plan, moved, { passRadiusKept: true })).toEqual([
            { waypoint: 1, kind: "position" },
            { waypoint: 1, kind: "altitude" },
        ]);
    });

    it("numbers differences as in the plan when a yaw rate is left out", () => {
        const sent = planToMissionItems([wp({ type: "yaw_rate", speed: 30 }), wp({}), wp({ latitude: -33.86 })], {
            speedItems: false,
        });
        const moved = sent.items.map((it, i) => (i === 1 ? { ...it, x: it.x + 10 } : it));
        expect(compareMissions(sent.items, moved, { passRadiusKept: true, waypoints: sent.waypoints })).toEqual([
            { waypoint: 2, kind: "position" },
        ]);
    });

    it("reports items the vehicle has that weren't sent", () => {
        const plan = planToMissionItems([wp({})], { speedItems: false }).items;
        const extra = [...plan, ...planToMissionItems([wp({ type: "land" })], { speedItems: false }).items];
        expect(compareMissions(plan, extra, { passRadiusKept: true })).toEqual([{ waypoint: 1, kind: "extra" }]);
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

    it("sends nothing more once disposed, and doesn't start a queued transfer", async () => {
        vehicle.ignore.MISSION_REQUEST_LIST = 10;
        const download = client.download();
        const clear = client.clear();
        await vi.advanceTimersByTimeAsync(0);
        client.dispose();
        expect(await download).toEqual({ items: null, missionId: 0 });
        expect(await clear).toBeNull();
        await vi.advanceTimersByTimeAsync(10_000);
        expect(vehicle.received.map((f) => f.name)).toEqual(["MISSION_REQUEST_LIST"]);
    });

    it("ends a download at once when it is disposed between its steps", async () => {
        vehicle.mission = [...plan];
        const parser = new MavlinkParser();
        vehicle.deliver = (bytes) =>
            parser.push(bytes).forEach((frame) => {
                client.handleFrame(frame);
                // Disposed after the count arrives, before the download asks for the first item.
                if (frame.name === "MISSION_COUNT") {
                    client.dispose();
                }
            });
        let settled = false;
        const pending = client.download().then((result) => ((settled = true), result));
        await vi.advanceTimersByTimeAsync(0);
        expect(settled).toBe(true);
        expect((await pending).items).toBeNull();
    });

    it("ends a download of an empty mission as unanswered when it is disposed as the count arrives", async () => {
        vehicle.mission = [];
        const parser = new MavlinkParser();
        vehicle.deliver = (bytes) =>
            parser.push(bytes).forEach((frame) => {
                client.handleFrame(frame);
                if (frame.name === "MISSION_COUNT") {
                    client.dispose();
                }
            });
        const pending = client.download();
        await vi.advanceTimersByTimeAsync(0);
        expect((await pending).items).toBeNull();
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

    it("forgets the mission read when another aircraft returns on the same ids", async () => {
        expect(await mission.download()).toBe(true);
        expect(mission.items).not.toBeNull();
        vi.useFakeTimers({ toFake: ["Date"] });
        try {
            vi.setSystemTime(Date.now() + 3000);
            transport.receive(vehicleHeartbeat({ seq: 9 }));
        } finally {
            vi.useRealTimers();
        }
        expect(mission.items).toBeNull();
        expect(mission.loadedMissionId).toBe(0);
    });

    it("publishes nothing from a clear answered just before another aircraft takes over", async () => {
        vehicle.ignore.MISSION_CLEAR_ALL = 1;
        const pending = mission.clear();
        await Promise.resolve();
        const replacement = vehicleHeartbeat({ seq: 50 }, MAV_AUTOPILOT.ARDUPILOTMEGA);
        const ack = vehicleFrame(
            "MISSION_ACK",
            {
                target_system: 255,
                target_component: 190,
                type: MAV_MISSION_RESULT.MAV_MISSION_ACCEPTED,
                mission_type: 0,
                opaque_id: 0,
            },
            { seq: 51 },
        );
        // The acknowledgement settles the clear; the replacement's heartbeat then resets the mission state
        // before clear() resumes.
        const chunk = new Uint8Array(ack.length + replacement.length);
        chunk.set(ack);
        chunk.set(replacement, ack.length);
        transport.receive(chunk);
        expect(await pending).toBeNull();
        expect(mission.items).toBeNull();
    });

    it("reads MISSION_CURRENT's total as the spec gives it", () => {
        expect(missionTotal(5, MISSION_STATE.NOT_STARTED)).toBe(5);
        expect(missionTotal(0xffff, MISSION_STATE.UNKNOWN)).toBe(0);
        expect(missionTotal(0, MISSION_STATE.NO_MISSION)).toBe(0);
        // 0 without a NO_MISSION state: the count is not reported.
        expect(missionTotal(0, MISSION_STATE.UNKNOWN)).toBeNull();
    });

    it("sends nothing for a plan MAVLink can carry none of, and keeps the vehicle's mission", async () => {
        await mission.uploadPlan(plan);
        const stored = [...vehicle.mission];
        const yawOnly = [wp({ type: "yaw_rate", speed: 30 })];
        const report = await mission.uploadPlan(yawOnly);
        expect(report).toMatchObject({ result: null, empty: true, verified: false });
        expect(report?.losses).toEqual([{ waypoint: 0, kind: "yaw_rate" }]);
        expect(mission.lastUpload).toBe(report);
        expect(vehicle.mission).toEqual(stored);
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
