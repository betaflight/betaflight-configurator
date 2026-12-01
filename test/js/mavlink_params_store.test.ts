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

const msp = vi.hoisted(() => ({
    settings: new Map<string, { text: string; values: string[] | null; min: number | null; max: number | null }>(),
    setSetting: vi.fn(),
    promise: vi.fn(),
    /** Runs while the store waits on a setting's description. */
    duringSettingInfo: null as null | (() => void),
}));

vi.mock("../../src/composables/useMspSetting", () => ({
    getSetting: vi.fn(async (name: string) => msp.settings.get(name)?.text ?? null),
    getSettingInfo: vi.fn(async (name: string) => {
        msp.duringSettingInfo?.();
        const s = msp.settings.get(name);
        return s ? { type: "uint8", values: s.values, min: s.min, max: s.max } : null;
    }),
    setSetting: msp.setSetting,
}));
vi.mock("../../src/js/msp", () => ({ default: { promise: msp.promise } }));
vi.mock("../../src/js/msp/MSPCodes", () => ({ default: { MSP_EEPROM_WRITE: 250 } }));
vi.mock("../../src/js/device_handler", () => ({ default: { devicePicker: { selectedDevice: null } } }));

import type { SerialProtocol } from "../../src/js/serial";
import { encodeFrame } from "../../src/js/protocols/mavlink/codec";
import {
    MAV_AUTOPILOT,
    MAV_MODE_FLAG,
    MAV_PARAM_ERROR,
    MAV_PARAM_TYPE,
    MAV_PROTOCOL_CAPABILITY,
    MAV_RESULT,
} from "../../src/js/protocols/mavlink/definitions";
import { encodeParamValue } from "../../src/js/protocols/mavlink/params";
import { useConnectionStore } from "../../src/stores/connection";
import { useMavlinkStore } from "../../src/stores/mavlink";
import { useMavlinkParamsStore } from "../../src/stores/mavlinkParams";
import { useMavlinkGcsFailsafe } from "../../src/composables/useMavlinkGcsFailsafe";
import { FakeTransport, FakeVehicle, vehicleFrame, vehicleHeartbeat } from "./mavlinkFakes";

const VEHICLE_PARAMS = [
    { id: "AP_MAX_VEL", type: MAV_PARAM_TYPE.UINT16, value: 500, min: 1, max: 3000 },
    { id: "AP_LAND_RATE", type: MAV_PARAM_TYPE.INT16, value: -300, min: -1000, max: 0 },
    { id: "SR_EXT_STAT", type: MAV_PARAM_TYPE.UINT8, value: 1, min: 0, max: 50 },
];

function autopilotVersion(capabilities: number): Uint8Array {
    return vehicleFrame("AUTOPILOT_VERSION", {
        capabilities: BigInt(capabilities),
        uid: 0n,
        flight_sw_version: 0,
        middleware_sw_version: 0,
        os_sw_version: 0,
        board_version: 0,
        vendor_id: 0,
        product_id: 0,
        flight_custom_version: [],
        middleware_custom_version: [],
        os_custom_version: [],
    });
}

describe("useMavlinkParamsStore", () => {
    let transport: FakeTransport;
    let vehicle: FakeVehicle;
    let store: ReturnType<typeof useMavlinkParamsStore>;
    let mavlink: ReturnType<typeof useMavlinkStore>;

    beforeEach(() => {
        vi.useFakeTimers();
        setActivePinia(createPinia());
        msp.settings.clear();
        msp.duringSettingInfo = null;
        msp.setSetting.mockReset().mockImplementation(async (_n: string, v: string) => v);
        msp.promise.mockReset().mockResolvedValue({ unsupported: 0 });

        transport = new FakeTransport();
        vehicle = new FakeVehicle(VEHICLE_PARAMS.map((p) => ({ ...p })));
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
        store = useMavlinkParamsStore();
    });

    afterEach(async () => {
        await mavlink.disconnect();
        vi.useRealTimers();
    });

    async function connectVehicle(capabilities: number = MAV_PROTOCOL_CAPABILITY.PARAM_ENCODE_BYTEWISE) {
        await mavlink.connect("tcp://127.0.0.1:5762");
        transport.receive(vehicleHeartbeat());
        transport.receive(autopilotVersion(capabilities));
        await vi.advanceTimersByTimeAsync(0);
    }

    describe("over MAVLink", () => {
        beforeEach(() => connectVehicle());

        it("lists the vehicle's parameters with the CLI names behind them", async () => {
            expect(store.backend).toBe("mavlink");
            await store.load();
            expect(store.loadedFrom).toBe("mavlink");
            expect(store.complete).toBe(true);
            expect(store.params.map((p) => [p.id, p.value, p.type, p.cliName])).toEqual([
                ["AP_MAX_VEL", 500, MAV_PARAM_TYPE.UINT16, "ap_max_velocity"],
                ["AP_LAND_RATE", -300, MAV_PARAM_TYPE.INT16, "ap_landing_descent_rate"],
                ["SR_EXT_STAT", 1, MAV_PARAM_TYPE.UINT8, "mavlink_ext_status_rate"],
            ]);
        });

        it("sets a value, marks it unsaved, and saves it", async () => {
            await store.load();
            expect(await store.set("AP_LAND_RATE", -500)).toEqual({ ok: true });
            expect(store.params.find((p) => p.id === "AP_LAND_RATE")?.value).toBe(-500);
            expect(vehicle.params[1].value).toBe(-500);
            expect(store.unsaved).toBe(true);

            expect(await store.save()).toEqual({ ok: true });
            expect(vehicle.saved).toBe(1);
            expect(store.unsaved).toBe(false);
        });

        it("answers a value the parameter's type can't hold as rejected", async () => {
            await store.load();
            expect(await store.set("SR_EXT_STAT", 300)).toEqual({ ok: false, reason: "rejected" });
        });

        it("reloads after a write in flight, so the list keeps the written value", async () => {
            await store.load();
            vehicle.ignore.PARAM_SET = 1;
            const write = store.set("AP_MAX_VEL", 600);
            const reload = store.load();
            await vi.advanceTimersByTimeAsync(1000);
            expect(await write).toEqual({ ok: true });
            await reload;
            expect(store.params.find((p) => p.id === "AP_MAX_VEL")?.value).toBe(600);
        });

        it("refuses a write while the list reloads", async () => {
            await store.load();
            const loading = store.load();
            expect(await store.set("AP_MAX_VEL", 600)).toEqual({ ok: false, reason: "unavailable" });
            await loading;
        });

        it("keeps the vehicle's value when it refuses one", async () => {
            await store.load();
            expect(await store.set("AP_MAX_VEL", 9000)).toEqual({
                ok: false,
                reason: "rejected",
                error: MAV_PARAM_ERROR.VALUE_OUT_OF_RANGE,
            });
            expect(store.params.find((p) => p.id === "AP_MAX_VEL")?.value).toBe(500);
            expect(store.unsaved).toBe(false);
        });

        it("reports a save refused while armed and stays unsaved", async () => {
            await store.load();
            await store.set("SR_EXT_STAT", 4);
            vehicle.armed = true;
            expect(await store.save()).toEqual({
                ok: false,
                reason: "rejected",
                error: MAV_RESULT.TEMPORARILY_REJECTED,
            });
            expect(store.unsaved).toBe(true);
        });

        it("follows a value another ground station changes", async () => {
            await store.load();
            transport.receive(
                encodeFrame(
                    "PARAM_VALUE",
                    {
                        param_id: "SR_EXT_STAT",
                        param_value: encodeParamValue(MAV_PARAM_TYPE.UINT8, 7),
                        param_type: MAV_PARAM_TYPE.UINT8,
                        param_count: 3,
                        param_index: 2,
                    },
                    { sysid: 1, compid: 1, seq: 99 },
                ),
            );
            expect(store.params.find((p) => p.id === "SR_EXT_STAT")?.value).toBe(7);
        });

        it("keeps a value that changed while the CLI described the list", async () => {
            useConnectionStore().connectionValid = true;
            msp.duringSettingInfo = () => {
                msp.duringSettingInfo = null;
                // Another ground station sets AP_MAX_VEL.
                vehicle.params[0].value = 700;
                vehicle.reply("PARAM_VALUE", {
                    param_id: "AP_MAX_VEL",
                    param_value: encodeParamValue(MAV_PARAM_TYPE.UINT16, 700),
                    param_type: MAV_PARAM_TYPE.UINT16,
                    param_count: 3,
                    param_index: 0,
                });
            };
            await store.load();
            expect(store.params.find((p) => p.id === "AP_MAX_VEL")?.value).toBe(700);
        });

        it("leaves the GCS failsafe unknown for another autopilot's list", async () => {
            transport.receive(vehicleHeartbeat({ seq: 2 }, MAV_AUTOPILOT.ARDUPILOTMEGA, MAV_MODE_FLAG.SAFETY_ARMED));
            expect(mavlink.isBetaflight).toBe(false);
            const failsafe = useMavlinkGcsFailsafe();
            await store.load();
            expect(store.complete).toBe(true);
            expect(failsafe.failsafeState.value).toBe("unknown");
            expect(failsafe.disconnectNeedsConfirm.value).toBe(true);
        });

        it("takes value names and limits from the CLI when MSP is connected too", async () => {
            useConnectionStore().connectionValid = true;
            msp.settings.set("ap_max_velocity", { text: "500", values: null, min: 1, max: 3000 });
            await store.load();
            expect(store.loadedFrom).toBe("mavlink");
            expect(store.params[0]).toMatchObject({ id: "AP_MAX_VEL", value: 500, min: 1, max: 3000, options: null });
            expect(store.params[1]).toMatchObject({ id: "AP_LAND_RATE", min: null, max: null });
        });

        it("reports the GCS failsafe as on, off or unknown, and asks before disconnecting armed", async () => {
            const failsafe = useMavlinkGcsFailsafe();
            expect(failsafe.failsafeState.value).toBe("unknown");

            // Armed, failsafe state not yet known: confirm.
            transport.receive(vehicleHeartbeat({ seq: 2 }, MAV_AUTOPILOT.BETAFLIGHT, MAV_MODE_FLAG.SAFETY_ARMED));
            expect(failsafe.vehicleArmed.value).toBe(true);
            expect(failsafe.disconnectNeedsConfirm.value).toBe(true);

            // This build has no GCS_FS_ACTION: off.
            await store.load();
            expect(failsafe.failsafeState.value).toBe("off");
            expect(failsafe.disconnectNeedsConfirm.value).toBe(false);

            vehicle.params.push({ id: "GCS_FS_ACTION", type: MAV_PARAM_TYPE.UINT8, value: 1, min: 0, max: 2 });
            await store.load();
            expect(failsafe.failsafeState.value).toBe("on");
            expect(failsafe.disconnectNeedsConfirm.value).toBe(true);

            transport.receive(vehicleHeartbeat({ seq: 3 }));
            expect(failsafe.disconnectNeedsConfirm.value).toBe(false);
        });

        it("leaves the GCS failsafe unknown when a list with gaps lacks its setting", async () => {
            vehicle.params.push({ id: "GCS_FS_ACTION", type: MAV_PARAM_TYPE.UINT8, value: 1, min: 0, max: 2 });
            vehicle.dropOnList = new Set([3]);
            vehicle.ignore.PARAM_REQUEST_READ = 10;
            const failsafe = useMavlinkGcsFailsafe();
            const pending = store.load();
            await vi.advanceTimersByTimeAsync(5000);
            await pending;
            expect(store.complete).toBe(false);
            expect(failsafe.failsafeState.value).toBe("unknown");
        });

        it("doesn't take a replacement aircraft's reply, in the same chunk as its heartbeat, for the old one", async () => {
            await store.load();
            vehicle.ignore.PARAM_SET = 10;
            const pending = store.set("SR_EXT_STAT", 4);
            await vi.advanceTimersByTimeAsync(0);
            const heartbeat = vehicleHeartbeat({ seq: 50 }, MAV_AUTOPILOT.ARDUPILOTMEGA);
            const reply = encodeFrame(
                "PARAM_VALUE",
                {
                    param_id: "SR_EXT_STAT",
                    param_value: encodeParamValue(MAV_PARAM_TYPE.UINT8, 4),
                    param_type: MAV_PARAM_TYPE.UINT8,
                    param_count: 3,
                    param_index: 2,
                },
                { sysid: 1, compid: 1, seq: 51 },
            );
            const chunk = new Uint8Array(heartbeat.length + reply.length);
            chunk.set(heartbeat);
            chunk.set(reply, heartbeat.length);
            transport.receive(chunk);
            await vi.advanceTimersByTimeAsync(10_000);
            expect((await pending).ok).toBe(false);
        });

        it("clears the list when another vehicle takes over, and refuses to save into it", async () => {
            await store.load();
            await store.set("SR_EXT_STAT", 4);
            expect(store.unsaved).toBe(true);
            await vi.advanceTimersByTimeAsync(3000);
            transport.receive(vehicleHeartbeat({ sysid: 2 }));
            await vi.advanceTimersByTimeAsync(0);
            expect(store.loadedFrom).toBeNull();
            expect(store.params).toEqual([]);
            expect(store.unsaved).toBe(false);
            expect(await store.save()).toEqual({ ok: false, reason: "unavailable" });
            expect(vehicle.saved).toBe(0);
        });

        it("clears the list when another aircraft returns on the same ids", async () => {
            await store.load();
            expect(store.loadedFrom).toBe("mavlink");
            await vi.advanceTimersByTimeAsync(3000);
            transport.receive(vehicleHeartbeat({ seq: 1 }));
            await vi.advanceTimersByTimeAsync(0);
            expect(store.loadedFrom).toBeNull();
            expect(store.params).toEqual([]);
        });

        it("drops a load that finishes after its vehicle has gone", async () => {
            vehicle.ignore.PARAM_REQUEST_LIST = 1;
            const pending = store.load();
            await vi.advanceTimersByTimeAsync(0);
            await mavlink.disconnect();
            await vi.advanceTimersByTimeAsync(5000);
            await pending;
            expect(store.loadedFrom).toBeNull();
            expect(store.params).toEqual([]);
        });

        it("keeps unsaved changes marked across a reload", async () => {
            await store.load();
            await store.set("SR_EXT_STAT", 4);
            await store.load();
            expect(store.unsaved).toBe(true);
            expect(store.params.find((p) => p.id === "SR_EXT_STAT")?.value).toBe(4);
        });

        it("refuses writes once the backend has changed under the loaded list", async () => {
            await store.load();
            useConnectionStore().connectionValid = true;
            await vi.advanceTimersByTimeAsync(3000);
            expect(store.backend).toBe("cli");
            expect(await store.set("SR_EXT_STAT", 2)).toEqual({ ok: false, reason: "unavailable" });
        });
    });

    it("uses the CLI when the firmware does not offer the parameter protocol", async () => {
        await connectVehicle(MAV_PROTOCOL_CAPABILITY.MAVLINK2);
        expect(store.backend).toBeNull();
        useConnectionStore().connectionValid = true;
        expect(store.backend).toBe("cli");
    });

    describe("over the CLI", () => {
        beforeEach(() => {
            useConnectionStore().connectionValid = true;
            msp.settings.set("mavlink_ext_status_rate", { text: "2", values: null, min: 0, max: 50 });
            msp.settings.set("ap_yaw_mode", {
                text: "FIXED",
                values: ["CUSTOM", "FIXED", "HEADING"],
                min: null,
                max: null,
            });
        });

        it("lists only the settings this build has, lookups as indices", async () => {
            await store.load();
            expect(store.loadedFrom).toBe("cli");
            expect(store.params).toEqual([
                {
                    id: "AP_YAW_MODE",
                    value: 1,
                    type: null,
                    cliName: "ap_yaw_mode",
                    options: ["CUSTOM", "FIXED", "HEADING"],
                    min: null,
                    max: null,
                },
                {
                    id: "SR_EXT_STAT",
                    value: 2,
                    type: null,
                    cliName: "mavlink_ext_status_rate",
                    options: null,
                    min: 0,
                    max: 50,
                },
            ]);
        });

        it("reloads after a write in flight, so the list keeps the written value", async () => {
            await store.load();
            let finishWrite!: () => void;
            msp.setSetting.mockImplementationOnce(
                (name: string, value: string) =>
                    new Promise((resolve) => {
                        finishWrite = () => {
                            msp.settings.get(name)!.text = value;
                            resolve(value);
                        };
                    }),
            );
            const write = store.set("SR_EXT_STAT", 7);
            const reload = store.load();
            await vi.advanceTimersByTimeAsync(0);
            finishWrite();
            expect(await write).toEqual({ ok: true });
            await reload;
            expect(store.params.find((p) => p.id === "SR_EXT_STAT")?.value).toBe(7);
        });

        it("writes lookups by name and numbers as text, then saves to EEPROM", async () => {
            await store.load();
            expect(await store.set("AP_YAW_MODE", 2)).toEqual({ ok: true });
            expect(msp.setSetting).toHaveBeenLastCalledWith("ap_yaw_mode", "HEADING");
            expect(await store.set("SR_EXT_STAT", 5)).toEqual({ ok: true });
            expect(msp.setSetting).toHaveBeenLastCalledWith("mavlink_ext_status_rate", "5");
            expect(store.unsaved).toBe(true);

            expect(await store.save()).toEqual({ ok: true });
            expect(msp.promise).toHaveBeenCalledWith(250);
            expect(store.unsaved).toBe(false);
        });

        it("doesn't take the GCS failsafe state from the MSP board's settings", async () => {
            msp.settings.set("mavlink_gcs_fs_action", {
                text: "OFF",
                values: ["OFF", "AUTO_LAND", "GPS_RESCUE"],
                min: null,
                max: null,
            });
            await store.load();
            expect(store.params.find((p) => p.id === "GCS_FS_ACTION")?.value).toBe(0);
            expect(useMavlinkGcsFailsafe().failsafeState.value).toBe("unknown");
        });

        it("keeps a negative numeric setting", async () => {
            msp.settings.set("ap_landing_descent_rate", { text: "-300", values: null, min: -1000, max: 0 });
            await store.load();
            expect(store.params.find((p) => p.id === "AP_LAND_RATE")?.value).toBe(-300);
        });

        it("refuses to save to EEPROM after the MSP connection has gone", async () => {
            await store.load();
            await store.set("SR_EXT_STAT", 5);
            useConnectionStore().connectionValid = false;
            await vi.advanceTimersByTimeAsync(0);
            expect(await store.save()).toEqual({ ok: false, reason: "unavailable" });
            expect(msp.promise).not.toHaveBeenCalled();
        });

        it("reports a value the firmware refuses, and a lookup index with no name", async () => {
            await store.load();
            msp.setSetting.mockRejectedValueOnce(new Error("refused"));
            expect(await store.set("SR_EXT_STAT", 99)).toEqual({ ok: false, reason: "rejected" });
            expect(store.params.find((p) => p.id === "SR_EXT_STAT")?.value).toBe(2);
            expect(await store.set("AP_YAW_MODE", 7)).toEqual({ ok: false, reason: "rejected" });
            expect(store.unsaved).toBe(false);
        });
    });

    it("has nothing to list with no connection", async () => {
        await store.load();
        expect(store.backend).toBeNull();
        expect(store.params).toEqual([]);
        expect(await store.save()).toEqual({ ok: false, reason: "unavailable" });
    });
});
