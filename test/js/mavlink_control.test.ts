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
import { MavlinkCommandClient } from "../../src/js/protocols/mavlink/commands";
import {
    MAV_AUTOPILOT,
    MAV_CMD,
    MAV_DO_REPOSITION_FLAGS,
    MAV_FRAME,
    MAV_MODE_FLAG,
    MAV_MODE_PROPERTY,
    MAV_RESULT,
    MAV_STANDARD_MODE,
    MISSION_STATE,
    SPEED_TYPE,
} from "../../src/js/protocols/mavlink/definitions";
import { useMavlinkStore } from "../../src/stores/mavlink";
import { useMavlinkControlStore } from "../../src/stores/mavlinkControl";
import { FakeTransport, FakeVehicle, vehicleFrame, vehicleHeartbeat } from "./mavlinkFakes";

/** The firmware's mode table, in order (telemetry/mavlink.c, bfMavModeDescriptors). */
const BETAFLIGHT_MODES = [
    { name: "Acro", standardMode: MAV_STANDARD_MODE.NON_STANDARD, properties: 0 },
    { name: "Angle", standardMode: MAV_STANDARD_MODE.NON_STANDARD, properties: 0 },
    { name: "Horizon", standardMode: MAV_STANDARD_MODE.NON_STANDARD, properties: 0 },
    { name: "Alt Hold", standardMode: MAV_STANDARD_MODE.ALTITUDE_HOLD, properties: 0 },
    { name: "Pos Hold", standardMode: MAV_STANDARD_MODE.POSITION_HOLD, properties: 0 },
    { name: "Autopilot", standardMode: MAV_STANDARD_MODE.MISSION, properties: 0 },
    { name: "RTL", standardMode: MAV_STANDARD_MODE.SAFE_RECOVERY, properties: 0 },
    {
        name: "Failsafe",
        standardMode: MAV_STANDARD_MODE.SAFE_RECOVERY,
        properties: MAV_MODE_PROPERTY.NOT_USER_SELECTABLE,
    },
];

const commandsOf = (vehicle: FakeVehicle) =>
    vehicle.received.filter((f) => f.name === "COMMAND_LONG").map((f) => f.fields as Record<string, number>);

describe("MavlinkCommandClient", () => {
    let vehicle: FakeVehicle;
    let client: MavlinkCommandClient;

    beforeEach(() => {
        vi.useFakeTimers();
        vehicle = new FakeVehicle([]);
        client = new MavlinkCommandClient(vehicle.sender, { sysid: 1, compid: 1 });
        const parser = new MavlinkParser();
        vehicle.deliver = (bytes) => parser.push(bytes).forEach((frame) => client.handleFrame(frame));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("resolves with the vehicle's result and sends the parameters", async () => {
        vehicle.commandResults.set(MAV_CMD.COMPONENT_ARM_DISARM, MAV_RESULT.ACCEPTED);
        expect(await client.send(MAV_CMD.COMPONENT_ARM_DISARM, [0, 0])).toEqual({
            result: MAV_RESULT.ACCEPTED,
            resultParam2: 0,
        });
        expect(commandsOf(vehicle)[0]).toMatchObject({
            target_system: 1,
            target_component: 1,
            command: MAV_CMD.COMPONENT_ARM_DISARM,
            confirmation: 0,
            param1: 0,
            param7: 0,
        });
    });

    it("resends with a rising confirmation until acknowledged", async () => {
        vehicle.commandResults.set(MAV_CMD.NAV_RETURN_TO_LAUNCH, MAV_RESULT.TEMPORARILY_REJECTED);
        vehicle.ignore.COMMAND_LONG = 2;
        const pending = client.send(MAV_CMD.NAV_RETURN_TO_LAUNCH);
        await vi.advanceTimersByTimeAsync(2000);
        expect((await pending).result).toBe(MAV_RESULT.TEMPORARILY_REJECTED);
        expect(commandsOf(vehicle).map((c) => c.confirmation)).toEqual([0, 1, 2]);
    });

    it("reports no answer after the last attempt", async () => {
        vehicle.ignore.COMMAND_LONG = 10;
        const pending = client.send(MAV_CMD.NAV_RETURN_TO_LAUNCH);
        await vi.advanceTimersByTimeAsync(3000);
        expect(await pending).toEqual({ result: null, resultParam2: 0 });
        expect(commandsOf(vehicle)).toHaveLength(3);
    });

    it("waits out IN_PROGRESS for the final result without resending", async () => {
        vehicle.commandResults.set(MAV_CMD.NAV_LAND, [MAV_RESULT.IN_PROGRESS]);
        const pending = client.send(MAV_CMD.NAV_LAND);
        await vi.advanceTimersByTimeAsync(3000);
        vehicle.ack(MAV_CMD.NAV_LAND, MAV_RESULT.ACCEPTED);
        expect((await pending).result).toBe(MAV_RESULT.ACCEPTED);
        expect(commandsOf(vehicle)).toHaveLength(1);
    });

    it("ignores acknowledgements of other commands", async () => {
        const pending = client.send(MAV_CMD.NAV_RETURN_TO_LAUNCH);
        vehicle.ack(MAV_CMD.COMPONENT_ARM_DISARM, MAV_RESULT.ACCEPTED);
        vehicle.commandResults.set(MAV_CMD.NAV_RETURN_TO_LAUNCH, MAV_RESULT.ACCEPTED);
        await vi.advanceTimersByTimeAsync(1000);
        expect((await pending).result).toBe(MAV_RESULT.ACCEPTED);
    });

    it("sends nothing more once disposed, queued commands included", async () => {
        vehicle.ignore.COMMAND_LONG = 10;
        const active = client.send(MAV_CMD.NAV_RETURN_TO_LAUNCH);
        const queued = client.send(MAV_CMD.NAV_RETURN_TO_LAUNCH);
        await vi.advanceTimersByTimeAsync(0);
        client.dispose();
        expect(await active).toEqual({ result: null, resultParam2: 0 });
        expect(await queued).toEqual({ result: null, resultParam2: 0 });
        await vi.advanceTimersByTimeAsync(5000);
        expect(commandsOf(vehicle)).toHaveLength(1);
    });

    it("doesn't let a late acknowledgement of a resent command answer the next call", async () => {
        // The first send is lost, the resend is accepted; the firmware also answers every resend.
        vehicle.ignore.COMMAND_LONG = 1;
        vehicle.commandResults.set(MAV_CMD.DO_SET_MODE, MAV_RESULT.ACCEPTED);
        const first = client.send(MAV_CMD.DO_SET_MODE, [1, 3]);
        await vi.advanceTimersByTimeAsync(1000);
        expect((await first).result).toBe(MAV_RESULT.ACCEPTED);

        vehicle.commandResults.set(MAV_CMD.DO_SET_MODE, MAV_RESULT.DENIED);
        const second = client.send(MAV_CMD.DO_SET_MODE, [1, 4]);
        // A stray ACCEPTED for the earlier call arrives before the second one is sent.
        vehicle.ack(MAV_CMD.DO_SET_MODE, MAV_RESULT.ACCEPTED);
        await vi.advanceTimersByTimeAsync(1000);
        expect((await second).result).toBe(MAV_RESULT.DENIED);
    });

    it("sends calls queued behind a resent one one at a time", async () => {
        vehicle.commandResults.set(MAV_CMD.DO_SET_MODE, MAV_RESULT.ACCEPTED);
        vehicle.ignore.COMMAND_LONG = 1;
        const first = client.send(MAV_CMD.DO_SET_MODE, [1, 3]);
        const second = client.send(MAV_CMD.DO_SET_MODE, [1, 4]);
        const third = client.send(MAV_CMD.DO_SET_MODE, [1, 5]);
        await vi.advanceTimersByTimeAsync(1000);
        expect((await first).result).toBe(MAV_RESULT.ACCEPTED);

        // After the quiet period only the second goes out; its first send is lost too.
        vehicle.ignore.COMMAND_LONG = 1;
        await vi.advanceTimersByTimeAsync(1000);
        expect(commandsOf(vehicle).map((c) => c.param2)).toEqual([3, 3, 4]);

        await vi.advanceTimersByTimeAsync(3000);
        expect((await second).result).toBe(MAV_RESULT.ACCEPTED);
        expect((await third).result).toBe(MAV_RESULT.ACCEPTED);
        expect(commandsOf(vehicle).map((c) => c.param2)).toEqual([3, 3, 4, 4, 5]);
    });

    it("ignores an acknowledgement addressed to another ground station", async () => {
        client = new MavlinkCommandClient(
            vehicle.sender,
            { sysid: 1, compid: 1 },
            { self: { sysid: 255, compid: 190 } },
        );
        const parser = new MavlinkParser();
        vehicle.deliver = (bytes) => parser.push(bytes).forEach((frame) => client.handleFrame(frame));
        const pending = client.send(MAV_CMD.NAV_RETURN_TO_LAUNCH);
        vehicle.reply("COMMAND_ACK", {
            command: MAV_CMD.NAV_RETURN_TO_LAUNCH,
            result: MAV_RESULT.ACCEPTED,
            target_system: 254,
            target_component: 190,
        });
        vehicle.ack(MAV_CMD.NAV_RETURN_TO_LAUNCH, MAV_RESULT.TEMPORARILY_REJECTED);
        expect((await pending).result).toBe(MAV_RESULT.TEMPORARILY_REJECTED);
    });

    it("runs two sends of one command one after the other", async () => {
        vehicle.commandResults.set(MAV_CMD.DO_SET_MODE, MAV_RESULT.ACCEPTED);
        const [a, b] = await Promise.all([
            client.send(MAV_CMD.DO_SET_MODE, [1, 3]),
            client.send(MAV_CMD.DO_SET_MODE, [1, 4]),
        ]);
        expect([a.result, b.result]).toEqual([MAV_RESULT.ACCEPTED, MAV_RESULT.ACCEPTED]);
        expect(commandsOf(vehicle).map((c) => c.param2)).toEqual([3, 4]);
    });
});

describe("useMavlinkControlStore", () => {
    let transport: FakeTransport;
    let vehicle: FakeVehicle;
    let mavlink: ReturnType<typeof useMavlinkStore>;
    let control: ReturnType<typeof useMavlinkControlStore>;

    beforeEach(async () => {
        vi.useFakeTimers();
        setActivePinia(createPinia());
        transport = new FakeTransport();
        vehicle = new FakeVehicle([]);
        vehicle.modes = BETAFLIGHT_MODES;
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
        control = useMavlinkControlStore();
        await mavlink.connect("tcp://127.0.0.1:5762");
    });

    afterEach(async () => {
        await mavlink.disconnect();
        vi.useRealTimers();
    });

    async function heartbeat(customMode: number, armed = false) {
        const baseMode = MAV_MODE_FLAG.CUSTOM_MODE_ENABLED | (armed ? MAV_MODE_FLAG.SAFETY_ARMED : 0);
        transport.receive(
            vehicleFrame("HEARTBEAT", {
                type: 2,
                autopilot: 22,
                base_mode: baseMode,
                custom_mode: customMode,
                system_status: 3,
            }),
        );
        await vi.advanceTimersByTimeAsync(0);
    }

    it("knows a mission is paused from MISSION_CURRENT, and forgets it for another vehicle", async () => {
        await heartbeat(0);
        const current = (missionState: number) =>
            transport.receive(
                vehicleFrame("MISSION_CURRENT", {
                    seq: 1,
                    total: 3,
                    mission_state: missionState,
                    mission_mode: 0,
                    mission_id: 0,
                    fence_id: 0,
                    rally_points_id: 0,
                }),
            );
        expect(control.missionPaused).toBe(false);
        current(MISSION_STATE.ACTIVE);
        expect(control.missionPaused).toBe(false);
        current(MISSION_STATE.PAUSED);
        expect(control.missionPaused).toBe(true);

        transport.receive(vehicleHeartbeat({ seq: 9 }, MAV_AUTOPILOT.ARDUPILOTMEGA));
        expect(control.missionPaused).toBe(false);
    });

    it("reads the vehicle's modes and names the current one", async () => {
        await heartbeat(1);
        expect(control.modesComplete).toBe(true);
        expect(control.modes.map((m) => m.name)).toEqual(BETAFLIGHT_MODES.map((m) => m.name));
        expect(control.currentMode?.name).toBe("Angle");
        expect(control.selectableModes.map((m) => m.name)).not.toContain("Failsafe");
    });

    it("doesn't take a replacement aircraft's acknowledgement, in the same chunk as its heartbeat", async () => {
        await heartbeat(0);
        vehicle.ignore.COMMAND_LONG = 10;
        const pending = control.returnToLaunch();
        await vi.advanceTimersByTimeAsync(0);
        const replacement = vehicleHeartbeat({ seq: 50 }, MAV_AUTOPILOT.ARDUPILOTMEGA);
        const ack = vehicleFrame(
            "COMMAND_ACK",
            {
                command: MAV_CMD.NAV_RETURN_TO_LAUNCH,
                result: MAV_RESULT.ACCEPTED,
                progress: 0,
                result_param2: 0,
                target_system: 255,
                target_component: 190,
            },
            { seq: 51 },
        );
        const chunk = new Uint8Array(replacement.length + ack.length);
        chunk.set(replacement);
        chunk.set(ack, replacement.length);
        transport.receive(chunk);
        await vi.advanceTimersByTimeAsync(10_000);
        expect((await pending).result).not.toBe(MAV_RESULT.ACCEPTED);
    });

    it("asks again by index for a mode the link dropped", async () => {
        vehicle.dropModes = new Set([4]);
        await heartbeat(0);
        expect(control.modes).toHaveLength(7);
        await vi.advanceTimersByTimeAsync(1000);
        expect(control.modesComplete).toBe(true);
        const requests = commandsOf(vehicle).filter((c) => c.command === MAV_CMD.REQUEST_MESSAGE && c.param1 === 435);
        expect(requests.map((c) => c.param2)).toEqual([0, 4]);
    });

    it("rereads the list when the vehicle says its modes changed", async () => {
        await heartbeat(0);
        vehicle.modesSeq = 3;
        vehicle.modes = [...BETAFLIGHT_MODES, { name: "Guided", standardMode: 0, properties: 0 }];
        transport.receive(vehicleFrame("AVAILABLE_MODES_MONITOR", { seq: 3 }));
        await vi.advanceTimersByTimeAsync(0);
        expect(control.modes.map((m) => m.name)).toContain("Guided");
    });

    it("asks for the rest again when the set changes on the last attempt", async () => {
        vehicle.ignore.COMMAND_LONG = 100;
        const mode = (index: number, seq: number) =>
            transport.receive(
                vehicleFrame("AVAILABLE_MODES", {
                    number_modes: 3,
                    mode_index: index,
                    standard_mode: 0,
                    custom_mode: index - 1,
                    properties: 0,
                    mode_name: `Mode ${index}`,
                    seq,
                }),
            );
        await heartbeat(0);
        mode(1, 2);
        mode(2, 2);
        await vi.advanceTimersByTimeAsync(2000); // the second and third (last) attempts ask for index 3
        const requests = () =>
            commandsOf(vehicle).filter((c) => c.command === MAV_CMD.REQUEST_MESSAGE && c.param1 === 435);
        const before = requests().length;

        mode(3, 3); // index 3 arrives from a new set: 1 and 2 are now stale
        await vi.advanceTimersByTimeAsync(0);
        expect(control.modes.map((m) => m.index)).toEqual([3]);
        expect(
            requests()
                .slice(before)
                .map((c) => c.param2),
        ).toEqual([1, 2]);

        mode(1, 3);
        mode(2, 3);
        expect(control.modesComplete).toBe(true);
    });

    it("has no current mode when the heartbeat carries no custom mode", async () => {
        transport.receive(vehicleHeartbeat({}, 22, 0));
        await vi.advanceTimersByTimeAsync(0);
        expect(control.currentMode).toBeNull();
    });

    it("sets a mode with DO_SET_MODE and its custom mode", async () => {
        await heartbeat(0);
        vehicle.commandResults.set(MAV_CMD.DO_SET_MODE, MAV_RESULT.ACCEPTED);
        const althold = control.modes.find((m) => m.name === "Alt Hold")!;
        expect((await control.setMode(althold)).result).toBe(MAV_RESULT.ACCEPTED);
        expect(commandsOf(vehicle).at(-1)).toMatchObject({
            command: MAV_CMD.DO_SET_MODE,
            param1: MAV_MODE_FLAG.CUSTOM_MODE_ENABLED,
            param2: 3,
        });
    });

    it("arms and disarms without forcing, and asks for RTL", async () => {
        await heartbeat(0);
        vehicle.commandResults.set(MAV_CMD.COMPONENT_ARM_DISARM, MAV_RESULT.UNSUPPORTED);
        vehicle.commandResults.set(MAV_CMD.NAV_RETURN_TO_LAUNCH, MAV_RESULT.TEMPORARILY_REJECTED);

        expect((await control.arm()).result).toBe(MAV_RESULT.UNSUPPORTED);
        expect(commandsOf(vehicle).at(-1)).toMatchObject({ param1: 1, param2: 0 });
        await control.disarm();
        expect(commandsOf(vehicle).at(-1)).toMatchObject({
            command: MAV_CMD.COMPONENT_ARM_DISARM,
            param1: 0,
            param2: 0,
        });
        expect((await control.returnToLaunch()).result).toBe(MAV_RESULT.TEMPORARILY_REJECTED);
    });

    it("reports the armed state from the heartbeat", async () => {
        await heartbeat(0, true);
        expect(mavlink.armed).toBe(true);
        await heartbeat(0, false);
        expect(mavlink.armed).toBe(false);
    });

    it("answers no result with no vehicle", async () => {
        expect(await control.disarm()).toEqual({ result: null, resultParam2: 0 });
    });
});

describe("guided commands", () => {
    let vehicle: FakeVehicle;
    let transport: FakeTransport;
    let mavlink: ReturnType<typeof useMavlinkStore>;
    let control: ReturnType<typeof useMavlinkControlStore>;

    const lastInt = () =>
        vehicle.received.filter((f) => f.name === "COMMAND_INT").at(-1)!.fields as Record<string, number>;
    const lastLong = () => commandsOf(vehicle).at(-1)!;

    beforeEach(async () => {
        setActivePinia(createPinia());
        transport = new FakeTransport();
        vehicle = new FakeVehicle([]);
        vehicle.deliver = (bytes) => transport.receive(bytes);
        transport.send.mockImplementation(async (data: Uint8Array) => {
            vehicle.accept(data);
            return { bytesSent: data.length };
        });
        for (const command of [
            MAV_CMD.NAV_TAKEOFF,
            MAV_CMD.NAV_LAND,
            MAV_CMD.DO_REPOSITION,
            MAV_CMD.DO_ORBIT,
            MAV_CMD.DO_PAUSE_CONTINUE,
            MAV_CMD.MISSION_START,
            MAV_CMD.DO_CHANGE_SPEED,
        ]) {
            vehicle.commandResults.set(command, MAV_RESULT.ACCEPTED);
        }
        mavlink = useMavlinkStore();
        mavlink.setLinkOptions({
            heartbeatIntervalMs: 0,
            createTransport: () => transport as unknown as SerialProtocol,
        });
        control = useMavlinkControlStore();
        await mavlink.connect("tcp://127.0.0.1:5762");
        transport.receive(vehicleHeartbeat());
        await Promise.resolve();
    });

    afterEach(async () => {
        await mavlink.disconnect();
    });

    it("takes off to an altitude above home, with no position", async () => {
        expect((await control.takeoff(15)).result).toBe(MAV_RESULT.ACCEPTED);
        const sent = lastInt();
        expect(sent).toMatchObject({
            command: MAV_CMD.NAV_TAKEOFF,
            frame: MAV_FRAME.GLOBAL_RELATIVE_ALT_INT,
            x: 0x7fffffff,
            y: 0x7fffffff,
            z: 15,
            target_system: 1,
            target_component: 1,
        });
        expect(Number.isNaN(sent.param4)).toBe(true);
    });

    it("lands where it is: no position and no altitude, never a zero", async () => {
        await control.land();
        const sent = lastInt();
        expect(sent).toMatchObject({ command: MAV_CMD.NAV_LAND, x: 0x7fffffff, y: 0x7fffffff });
        expect(Number.isNaN(sent.z)).toBe(true);
    });

    it("goes to a point at full precision, switching to guided, with the default speed", async () => {
        await control.goTo({ lat: -33.8523456, lon: 151.2108123, alt: null });
        const sent = lastInt();
        expect(sent).toMatchObject({
            command: MAV_CMD.DO_REPOSITION,
            param1: -1,
            param2: MAV_DO_REPOSITION_FLAGS.CHANGE_MODE,
            x: -338523456,
            y: 1512108123,
        });
        expect(Number.isNaN(sent.z)).toBe(true);

        await control.goTo({ lat: 1, lon: 2, alt: 20 }, 5);
        expect(lastInt()).toMatchObject({ param1: 5, z: 20 });
    });

    it("orbits a point, the vehicle's default radius when none is given", async () => {
        await control.orbit({ lat: 1, lon: 2, alt: 30 }, 25, 3);
        expect(lastInt()).toMatchObject({ command: MAV_CMD.DO_ORBIT, param1: 25, param2: 3, param4: 0, z: 30 });
        // Yaw behaviour: the vehicle's default.
        expect(Number.isNaN(lastInt().param3)).toBe(true);
        await control.orbit({ lat: 1, lon: 2, alt: null }, null);
        expect(Number.isNaN(lastInt().param1)).toBe(true);
    });

    it("pauses, continues, starts the mission and sets or resets the speed", async () => {
        await control.pause();
        expect(lastLong()).toMatchObject({ command: MAV_CMD.DO_PAUSE_CONTINUE, param1: 0 });
        await control.resume();
        expect(lastLong()).toMatchObject({ command: MAV_CMD.DO_PAUSE_CONTINUE, param1: 1 });
        await control.startMission(4);
        expect(lastLong()).toMatchObject({ command: MAV_CMD.MISSION_START, param1: 0, param2: 4 });
        await control.changeSpeed(4.5);
        expect(lastLong()).toMatchObject({
            command: MAV_CMD.DO_CHANGE_SPEED,
            param1: SPEED_TYPE.GROUNDSPEED,
            param2: 4.5,
        });
        await control.changeSpeed(null);
        expect(lastLong()).toMatchObject({ param2: -2 });
    });
});
