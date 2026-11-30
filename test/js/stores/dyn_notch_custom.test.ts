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

import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";

// A fake FC behind MSP2_CLI_SETTING, holding the settings as the firmware CLI would. The real
// useMspSetting encoding and decoding run on top of it.
const fake: { settings: Record<string, string> | null; requests: string[] } = { settings: null, requests: [] };

vi.mock("../../../src/js/msp", () => ({
    default: {
        promise: vi.fn(async (_code: number, data: number[]) => {
            const text = new TextDecoder().decode(new Uint8Array(data)).replace(/\0+$/, "");
            fake.requests.push(text);
            const refused = {
                command: 0,
                length: 0,
                crcError: false,
                unsupported: 1,
                data: new DataView(new ArrayBuffer(0)),
            };
            if (!fake.settings) {
                return refused; // firmware without these settings
            }
            const eq = text.indexOf("=");
            const name = (eq < 0 ? text : text.slice(0, eq)).trim();
            if (!(name in fake.settings)) {
                return refused;
            }
            if (eq >= 0) {
                const value = text.slice(eq + 1).trim();
                if (name.endsWith("_count") && Number(value) > 7) {
                    return refused; // CLI range check
                }
                fake.settings[name] = value;
            }
            const body = new TextEncoder().encode(`${name} = ${fake.settings[name]}`);
            return {
                command: 0,
                length: body.length,
                crcError: false,
                unsupported: 0,
                data: new DataView(body.buffer),
            };
        }),
    },
}));

import { useFlightControllerStore } from "../../../src/stores/fc";
import { useDynNotchCustomStore } from "../../../src/stores/dynNotchCustom";
import { usePidTuningStore } from "../../../src/stores/pidTuning";

const firmwareDefaults = (): Record<string, string> => ({
    dyn_notch_mode: "STANDARD",
    dyn_notch_g1_count: "3",
    dyn_notch_g1_min_hz: "100",
    dyn_notch_g1_max_hz: "600",
    dyn_notch_g1_q: "300",
    dyn_notch_g2_count: "0",
    dyn_notch_g2_min_hz: "201",
    dyn_notch_g2_max_hz: "500",
    dyn_notch_g2_q: "500",
});

describe("dynNotchCustom store", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        const fcStore = useFlightControllerStore();
        fcStore.resetState();
        fcStore.config.sampleRateHz = 3200;
        fcStore.pidAdvancedConfig.pid_process_denom = 1;
        fake.settings = firmwareDefaults();
        fake.requests = [];
    });

    it("stays unsupported on a stock firmware", async () => {
        fake.settings = null;
        const store = useDynNotchCustomStore();
        expect(await store.load()).toBe(false);
        expect(store.supported).toBe(false);
        expect(store.serialize()).toBe("");
        expect(store.blocksSave).toBe(false);
        expect(fake.requests).toEqual(["dyn_notch_mode"]); // one read, nothing written
    });

    it("reads the nine settings", async () => {
        const store = useDynNotchCustomStore();
        expect(await store.load()).toBe(true);
        expect(store.supported).toBe(true);
        expect(store.mode).toBe("STANDARD");
        expect(store.groups[0]).toEqual({ count: 3, min_hz: 100, max_hz: 600, q: 300 });
        expect(store.groups[1]).toEqual({ count: 0, min_hz: 201, max_hz: 500, q: 500 });
        expect(fake.requests).toHaveLength(9);
    });

    it("writes only what changed, and nothing when nothing changed", async () => {
        const store = useDynNotchCustomStore();
        await store.load();
        fake.requests = [];

        await store.save();
        expect(fake.requests).toEqual([]);

        store.mode = "CUSTOM";
        Object.assign(store.groups[0], { count: 2, max_hz: 200, q: 400 });
        Object.assign(store.groups[1], { count: 2 });
        await store.save();
        expect(fake.requests).toEqual([
            "dyn_notch_mode = CUSTOM",
            "dyn_notch_g1_count = 2",
            "dyn_notch_g1_max_hz = 200",
            "dyn_notch_g1_q = 400",
            "dyn_notch_g2_count = 2",
        ]);
        expect(fake.settings?.dyn_notch_mode).toBe("CUSTOM");

        fake.requests = [];
        await store.save();
        expect(fake.requests).toEqual([]);
    });

    it("throws when the FC rejects a value, and retries it on the next save", async () => {
        const store = useDynNotchCustomStore();
        await store.load();
        store.groups[0].count = 9;
        await expect(store.save()).rejects.toThrow(/dyn_notch_g1_count = 9/);
        fake.requests = [];
        store.groups[0].count = 2;
        await store.save();
        expect(fake.requests).toEqual(["dyn_notch_g1_count = 2"]);
    });

    it("blocks saving only in CUSTOM and only for settings the firmware would change", async () => {
        const store = useDynNotchCustomStore();
        await store.load();
        store.groups[1].count = 4; // 3 + 4 = 7, but G2 201-500 overlaps G1 100-600
        expect(store.blocksSave).toBe(false); // STANDARD: groups not in use
        store.mode = "CUSTOM";
        expect(store.blocksSave).toBe(true);
        store.groups[0].max_hz = 200;
        expect(store.blocksSave).toBe(false);
        store.groups[1].count = 5; // 8 notches
        expect(store.blocksSave).toBe(true);
    });

    it("bench layout at 3.2 kHz (dyn_notch_info)", async () => {
        const store = useDynNotchCustomStore();
        await store.load();
        store.mode = "CUSTOM";
        Object.assign(store.groups[0], { count: 3, min_hz: 100, max_hz: 200, q: 400 });
        Object.assign(store.groups[1], { count: 4, min_hz: 201, max_hz: 500, q: 500 });
        const l = store.layout;
        expect([l.looprateHz, l.count, l.groups[0].firstBin, l.groups[1].lastBin]).toEqual([3205, 7, 7, 34]);
    });

    it("makes the PID Tuning tab dirty when a group changes", async () => {
        const store = useDynNotchCustomStore();
        await store.load();
        const tab = usePidTuningStore();
        tab.markEditsClean();
        tab.markProfileClean();
        expect(tab.hasEdits).toBe(false);
        store.groups[1].q = 450;
        expect(tab.hasEdits).toBe(true);
    });
});
