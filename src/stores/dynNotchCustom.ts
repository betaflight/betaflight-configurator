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

import { defineStore } from "pinia";
import { computed, reactive, ref } from "vue";
import { useFlightControllerStore } from "@/stores/fc";
import { getSetting, setSetting } from "@/composables/useMspSetting";
import { DYN_NOTCH_MODES, computeDynNotchLayout, dynNotchLayoutBlocksSave } from "@/js/dynNotchCustom";

/**
 * Dynamic notch CUSTOM mode settings (`dyn_notch_mode`, `dyn_notch_g1_*`, `dyn_notch_g2_*`), read and
 * written by name over MSP2_CLI_SETTING.
 *
 * A firmware without CUSTOM mode has no `dyn_notch_mode`: `supported` stays false and the PID Tuning
 * tab shows the STANDARD dynamic notch section only.
 *
 * The values are written before MSP_SET_FILTER_CONFIG in the tab's save, because that command
 * re-initialises the filters (gyroInitFilters() -> dynNotchInit()): the new groups are then active
 * straight away, as the STANDARD fields are.
 */

export type DynNotchMode = "STANDARD" | "CUSTOM";

export interface DynNotchGroupSettings {
    count: number;
    min_hz: number;
    max_hz: number;
    q: number;
}

interface DynNotchCustomState {
    mode: DynNotchMode;
    groups: DynNotchGroupSettings[];
}

const GROUP_KEYS: (keyof DynNotchGroupSettings)[] = ["count", "min_hz", "max_hz", "q"];

function emptyGroup(): DynNotchGroupSettings {
    return { count: 0, min_hz: 0, max_hz: 0, q: 0 };
}

function isMode(value: string): value is DynNotchMode {
    return (DYN_NOTCH_MODES as readonly string[]).includes(value);
}

function settingsOf(state: DynNotchCustomState): [string, string | number][] {
    const list: [string, string | number][] = [["dyn_notch_mode", state.mode]];
    state.groups.forEach((g, i) => {
        for (const key of GROUP_KEYS) {
            list.push([`dyn_notch_g${i + 1}_${key}`, g[key]]);
        }
    });
    return list;
}

export const useDynNotchCustomStore = defineStore("dynNotchCustom", () => {
    const fcStore = useFlightControllerStore();

    const supported = ref(false);
    const mode = ref<DynNotchMode>("STANDARD");
    const groups = reactive<DynNotchGroupSettings[]>([emptyGroup(), emptyGroup()]);

    // what the FC holds: only changed settings are written
    let synced: DynNotchCustomState | null = null;

    function current(): DynNotchCustomState {
        return { mode: mode.value, groups: groups.map((g) => ({ ...g })) };
    }

    /** Reads the settings; leaves `supported` false when the firmware has no CUSTOM mode or a read fails. */
    async function load(): Promise<boolean> {
        supported.value = false;
        synced = null;

        const modeValue = (await getSetting("dyn_notch_mode"))?.toUpperCase() ?? null;
        if (modeValue === null || !isMode(modeValue)) {
            return false;
        }

        const read = [emptyGroup(), emptyGroup()];
        for (let i = 0; i < read.length; i++) {
            for (const key of GROUP_KEYS) {
                const value = await getSetting(`dyn_notch_g${i + 1}_${key}`);
                const n = value === null ? Number.NaN : Number.parseInt(value, 10);
                if (!Number.isFinite(n)) {
                    return false;
                }
                read[i][key] = n;
            }
        }

        mode.value = modeValue;
        read.forEach((g, i) => Object.assign(groups[i], g));
        synced = current();
        supported.value = true;
        return true;
    }

    /** Writes the changed settings to the FC (RAM). The tab then writes EEPROM. */
    async function save(): Promise<void> {
        if (!supported.value || !synced) {
            return;
        }
        const before = new Map(settingsOf(synced));
        const target = current();
        for (const [name, value] of settingsOf(target)) {
            if (before.get(name) !== value) {
                await setSetting(name, value);
            }
        }
        synced = target;
    }

    const layout = computed(() =>
        computeDynNotchLayout({
            sampleRateHz: fcStore.config.sampleRateHz,
            pidDenom: fcStore.pidAdvancedConfig.pid_process_denom,
            groups: groups.map((g) => ({ count: g.count, minHz: g.min_hz, maxHz: g.max_hz, q: g.q })),
        }),
    );

    /** CUSTOM settings that the firmware would change at start-up: the tab does not save them. */
    const blocksSave = computed(
        () => supported.value && mode.value === "CUSTOM" && dynNotchLayoutBlocksSave(layout.value),
    );

    /** For the tab's change tracking ("" without CUSTOM mode). */
    function serialize(): string {
        return supported.value ? JSON.stringify(current()) : "";
    }

    return { supported, mode, groups, layout, blocksSave, load, save, serialize };
});
