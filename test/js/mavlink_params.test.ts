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

import { encodeFrame, Float32Bits, MavlinkParser } from "../../src/js/protocols/mavlink/codec";
import {
    MAV_CMD,
    MAV_PARAM_ERROR,
    MAV_PARAM_TYPE,
    MAV_RESULT,
    MAVLINK_MESSAGES,
} from "../../src/js/protocols/mavlink/definitions";
import { FakeVehicle, type VehicleParam } from "./mavlinkFakes";
import {
    decodeParamValue,
    encodeParamValue,
    MavlinkParamClient,
    type MavlinkParam,
} from "../../src/js/protocols/mavlink/params";

describe("bytewise parameter values", () => {
    // Bit patterns the C library's mavlink_param_union_t produced (see mavlink_codec.test.ts).
    it.each([
        [MAV_PARAM_TYPE.UINT8, 2, 0x00000002],
        [MAV_PARAM_TYPE.INT16, -300, 0x0000fed4],
        [MAV_PARAM_TYPE.INT32, -1, 0xffffffff],
        [MAV_PARAM_TYPE.INT8, -128, 0x00000080],
        [MAV_PARAM_TYPE.UINT16, 65535, 0x0000ffff],
        [MAV_PARAM_TYPE.UINT32, 0xffffffff, 0xffffffff],
        [MAV_PARAM_TYPE.INT32, -2147483648, 0x80000000],
    ])("type %i: %i <-> 0x%s", (type, value, bits) => {
        expect(encodeParamValue(type, value).bits).toBe(bits);
        expect(decodeParamValue(type, bits)).toBe(value);
    });

    it("ignores the unused upper bytes on decode", () => {
        expect(decodeParamValue(MAV_PARAM_TYPE.UINT8, 0xabcdef02)).toBe(2);
        expect(decodeParamValue(MAV_PARAM_TYPE.INT16, 0x1234fed4)).toBe(-300);
    });

    it("carries REAL32 as a float", () => {
        expect(decodeParamValue(MAV_PARAM_TYPE.REAL32, encodeParamValue(MAV_PARAM_TYPE.REAL32, 2.5).bits)).toBe(2.5);
    });

    it.each([
        [MAV_PARAM_TYPE.UINT8, 256],
        [MAV_PARAM_TYPE.UINT8, -1],
        [MAV_PARAM_TYPE.INT8, 128],
        [MAV_PARAM_TYPE.INT16, -32769],
        [MAV_PARAM_TYPE.UINT32, 2 ** 32],
        [MAV_PARAM_TYPE.UINT16, 1.5],
        [MAV_PARAM_TYPE.UINT64, 1],
    ])("refuses type %i value %d", (type, value) => {
        expect(() => encodeParamValue(type, value)).toThrow(RangeError);
    });
});

const PARAMS: VehicleParam[] = [
    { id: "GCS_SYSID", type: MAV_PARAM_TYPE.UINT8, value: 0, min: 0, max: 255 },
    { id: "AP_MAX_VEL", type: MAV_PARAM_TYPE.UINT16, value: 500, min: 1, max: 3000 },
    { id: "AP_LAND_RATE", type: MAV_PARAM_TYPE.INT16, value: -300, min: -1000, max: 0 },
    { id: "AP_MAX_DIST", type: MAV_PARAM_TYPE.INT32, value: -1, min: -1, max: 100000 },
    { id: "SR_EXT_STAT", type: MAV_PARAM_TYPE.UINT8, value: 1, min: 0, max: 50 },
];

describe("MavlinkParamClient", () => {
    let vehicle: FakeVehicle;
    let client: MavlinkParamClient;

    beforeEach(() => {
        vi.useFakeTimers();
        vehicle = new FakeVehicle(PARAMS.map((p) => ({ ...p })));
        client = new MavlinkParamClient(vehicle.sender, { sysid: 1, compid: 1 });
        const parser = new MavlinkParser();
        vehicle.deliver = (bytes) => parser.push(bytes).forEach((frame) => client.handleFrame(frame));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    const values = (params: MavlinkParam[]) => params.map((p) => [p.index, p.id, p.value]);

    it("lists more parameters than one sequence number cycle", async () => {
        const many = Array.from({ length: 300 }, (_, i) => ({
            id: `P${i}`,
            type: MAV_PARAM_TYPE.UINT16,
            value: i,
            min: 0,
            max: 1000,
        }));
        vehicle = new FakeVehicle(many);
        client = new MavlinkParamClient(vehicle.sender, { sysid: 1, compid: 1 });
        const parser = new MavlinkParser();
        vehicle.deliver = (bytes) => parser.push(bytes).forEach((frame) => client.handleFrame(frame));
        const result = await client.fetchAll();
        expect(result.complete).toBe(true);
        expect(result.params).toHaveLength(300);
    });

    it("lists every parameter with its decoded value", async () => {
        const result = await client.fetchAll();
        expect(result.complete).toBe(true);
        expect(result.count).toBe(5);
        expect(values(result.params)).toEqual([
            [0, "GCS_SYSID", 0],
            [1, "AP_MAX_VEL", 500],
            [2, "AP_LAND_RATE", -300],
            [3, "AP_MAX_DIST", -1],
            [4, "SR_EXT_STAT", 1],
        ]);
        expect(vehicle.received[0].fields).toEqual({ target_system: 1, target_component: 1 });
    });

    it("asks again by index for values the link dropped", async () => {
        vehicle.dropOnList = new Set([1, 3]);
        const pending = client.fetchAll();
        await vi.advanceTimersByTimeAsync(1000);
        const result = await pending;
        expect(result.complete).toBe(true);
        expect(result.params).toHaveLength(5);
        const reads = vehicle.received.filter((f) => f.name === "PARAM_REQUEST_READ");
        expect(reads.map((f) => (f.fields as { param_index: number }).param_index)).toEqual([1, 3]);
    });

    it("resends the list request when nothing answers", async () => {
        vehicle.ignore.PARAM_REQUEST_LIST = 1;
        const pending = client.fetchAll();
        await vi.advanceTimersByTimeAsync(1000);
        expect((await pending).complete).toBe(true);
        expect(vehicle.received.filter((f) => f.name === "PARAM_REQUEST_LIST")).toHaveLength(2);
    });

    it("reports an incomplete list after the last attempt", async () => {
        vehicle.dropOnList = new Set([2]);
        vehicle.ignore.PARAM_REQUEST_READ = 10;
        const pending = client.fetchAll();
        await vi.advanceTimersByTimeAsync(5000);
        const result = await pending;
        expect(result.complete).toBe(false);
        expect(result.params.map((p) => p.index)).toEqual([0, 1, 3, 4]);
        expect(vehicle.received.filter((f) => f.name === "PARAM_REQUEST_READ")).toHaveLength(2);
    });

    it("reports no parameters from a vehicle that never answers", async () => {
        vehicle.ignore.PARAM_REQUEST_LIST = 10;
        const pending = client.fetchAll();
        await vi.advanceTimersByTimeAsync(5000);
        expect(await pending).toEqual({ params: [], complete: false, count: null });
    });

    it("sets a value bytewise and confirms it from the echo", async () => {
        await client.fetchAll();
        const result = await client.set("AP_MAX_DIST", -1);
        expect(result).toMatchObject({ ok: true, param: { id: "AP_MAX_DIST", value: -1 } });

        const set = vehicle.received.find((f) => f.name === "PARAM_SET")!;
        expect(set.fields).toMatchObject({ target_system: 1, target_component: 1, param_type: MAV_PARAM_TYPE.INT32 });
        const offset = MAVLINK_MESSAGES.PARAM_SET.fields.find((f) => f.name === "param_value")!.offset;
        expect(new DataView(set.payload.buffer).getUint32(offset, true)).toBe(0xffffffff);
    });

    it("updates the cache from the echo", async () => {
        await client.fetchAll();
        await client.set("SR_EXT_STAT", 5);
        expect(client.params.get("SR_EXT_STAT")?.value).toBe(5);
    });

    it("reports a refusal with the value the vehicle kept", async () => {
        await client.fetchAll();
        const result = await client.set("AP_MAX_VEL", 5000);
        expect(result).toEqual({
            ok: false,
            reason: "rejected",
            error: MAV_PARAM_ERROR.VALUE_OUT_OF_RANGE,
            param: { id: "AP_MAX_VEL", index: 1, type: MAV_PARAM_TYPE.UINT16, value: 500 },
        });
    });

    it("refuses a value its type can't carry, without sending", async () => {
        await client.fetchAll();
        await expect(client.set("GCS_SYSID", 300)).rejects.toThrow(RangeError);
        expect(vehicle.received.some((f) => f.name === "PARAM_SET")).toBe(false);
    });

    it("reads an unlisted parameter's type before setting it", async () => {
        const result = await client.set("AP_LAND_RATE", -500);
        expect(result.ok).toBe(true);
        expect(vehicle.received.map((f) => f.name)).toEqual(["PARAM_REQUEST_READ", "PARAM_SET"]);
    });

    it("reports a parameter the vehicle does not have", async () => {
        expect(await client.set("NOT_A_PARAM", 1)).toEqual({
            ok: false,
            reason: "rejected",
            error: MAV_PARAM_ERROR.DOES_NOT_EXIST,
        });
    });

    it("resends a set that got no answer, then times out", async () => {
        await client.fetchAll();
        vehicle.ignore.PARAM_SET = 1;
        const retried = client.set("SR_EXT_STAT", 2);
        await vi.advanceTimersByTimeAsync(1000);
        expect((await retried).ok).toBe(true);

        vehicle.ignore.PARAM_SET = 10;
        const lost = client.set("SR_EXT_STAT", 3);
        await vi.advanceTimersByTimeAsync(3000);
        expect(await lost).toEqual({ ok: false, reason: "timeout" });
        expect(vehicle.received.filter((f) => f.name === "PARAM_SET")).toHaveLength(5);
    });

    it("saves with PREFLIGHT_STORAGE", async () => {
        expect(await client.save()).toEqual({ ok: true });
        expect(vehicle.saved).toBe(1);
        const command = vehicle.received.find((f) => f.name === "COMMAND_LONG")!;
        expect(command.fields).toMatchObject({ command: MAV_CMD.PREFLIGHT_STORAGE, param1: 1, param2: 0, param3: 0 });
    });

    it("reports a save refused while armed", async () => {
        vehicle.armed = true;
        expect(await client.save()).toEqual({ ok: false, result: MAV_RESULT.TEMPORARILY_REJECTED });
        expect(vehicle.saved).toBe(0);
    });

    it("does not let repeated updates of a received value hold the list open", async () => {
        vehicle.dropOnList = new Set([1]);
        vehicle.ignore.PARAM_REQUEST_READ = 10;
        const pending = client.fetchAll();
        // Another ground station keeps index 0 changing every half second.
        const chatter = setInterval(
            () =>
                vehicle.reply("PARAM_VALUE", {
                    param_id: "GCS_SYSID",
                    param_value: encodeParamValue(MAV_PARAM_TYPE.UINT8, 0),
                    param_type: MAV_PARAM_TYPE.UINT8,
                    param_count: 5,
                    param_index: 0,
                }),
            500,
        );
        await vi.advanceTimersByTimeAsync(4000);
        clearInterval(chatter);
        const result = await pending;
        expect(result.complete).toBe(false);
        expect(result.params.map((p) => p.index)).toEqual([0, 2, 3, 4]);
    });

    it("sends nothing more once disposed, and ends pending requests as unanswered", async () => {
        await client.fetchAll();
        vehicle.ignore.PARAM_SET = 10;
        const pending = client.set("SR_EXT_STAT", 3);
        await vi.advanceTimersByTimeAsync(0);
        client.dispose();
        expect(await pending).toEqual({ ok: false, reason: "timeout" });
        await vi.advanceTimersByTimeAsync(5000);
        expect(vehicle.received.filter((f) => f.name === "PARAM_SET")).toHaveLength(1);
    });

    it("runs two writes of one parameter one after the other", async () => {
        await client.fetchAll();
        const [first, second] = await Promise.all([client.set("SR_EXT_STAT", 2), client.set("SR_EXT_STAT", 3)]);
        expect(first).toMatchObject({ ok: true, param: { value: 2 } });
        expect(second).toMatchObject({ ok: true, param: { value: 3 } });
    });

    it("does not write again after a refusal whose echo was lost", async () => {
        await client.fetchAll();
        vehicle.loseEchoAfterError = true;
        const pending = client.set("AP_MAX_VEL", 9000);
        await vi.advanceTimersByTimeAsync(3000);
        expect(await pending).toEqual({ ok: false, reason: "rejected", error: MAV_PARAM_ERROR.VALUE_OUT_OF_RANGE });
        expect(vehicle.received.filter((f) => f.name === "PARAM_SET")).toHaveLength(1);
    });

    it("leaves a value without a list position out of the list", async () => {
        vehicle.dropOnList = new Set([2]);
        vehicle.ignore.PARAM_REQUEST_READ = 10;
        const pending = client.fetchAll();
        // A write's echo carries index 65535.
        vehicle.reply("PARAM_VALUE", {
            param_id: "AP_MAX_VEL",
            param_value: encodeParamValue(MAV_PARAM_TYPE.UINT16, 600),
            param_type: MAV_PARAM_TYPE.UINT16,
            param_count: 5,
            param_index: 65535,
        });
        await vi.advanceTimersByTimeAsync(5000);
        const result = await pending;
        expect(result.complete).toBe(false);
        expect(result.params.map((p) => p.index)).toEqual([0, 1, 3, 4]);
    });

    it("reports a write as unanswered when the vehicle never says what the parameter is", async () => {
        vehicle.ignore.PARAM_REQUEST_READ = 10;
        const pending = client.set("AP_LAND_RATE", -500);
        await vi.advanceTimersByTimeAsync(3000);
        expect(await pending).toEqual({ ok: false, reason: "timeout" });
        expect(vehicle.received.some((f) => f.name === "PARAM_SET")).toBe(false);
    });

    it("ends a write queued behind one that dispose() ended, without starting it", async () => {
        await client.fetchAll();
        vehicle.ignore.PARAM_SET = 10;
        const first = client.set("SR_EXT_STAT", 2);
        const second = client.set("SR_EXT_STAT", 3);
        await vi.advanceTimersByTimeAsync(0);
        client.dispose();
        expect(await first).toEqual({ ok: false, reason: "timeout" });
        // Settled at once, not after its own resends.
        await vi.advanceTimersByTimeAsync(0);
        let settled = false;
        void second.then(() => (settled = true));
        await vi.advanceTimersByTimeAsync(0);
        expect(settled).toBe(true);
        expect(await second).toEqual({ ok: false, reason: "timeout" });
        expect(vehicle.received.filter((f) => f.name === "PARAM_SET")).toHaveLength(1);
    });

    it("ignores parameter frames from other systems", () => {
        const [frame] = new MavlinkParser().push(
            encodeFrame(
                "PARAM_VALUE",
                {
                    param_id: "SR_EXT_STAT",
                    param_value: new Float32Bits(9),
                    param_type: MAV_PARAM_TYPE.UINT8,
                    param_count: 1,
                    param_index: 0,
                },
                { sysid: 2, compid: 1, seq: 0 },
            ),
        );
        client.handleFrame(frame);
        expect(client.params.size).toBe(0);
    });
});
