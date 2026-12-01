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
import { computed, ref, watch } from "vue";
import { getSetting, getSettingInfo, setSetting } from "../composables/useMspSetting";
import MSP from "../js/msp";
import MSPCodes from "../js/msp/MSPCodes";
import { MavlinkParamClient, type ParamClientOptions } from "../js/protocols/mavlink/params";
import { MAVLINK_PARAM_CLI_NAMES } from "../js/protocols/mavlink/paramNames";
import { useConnectionStore } from "./connection";
import { useMavlinkStore } from "./mavlink";

/**
 * Where the MAVLink settings are read and written: the parameter protocol on the MAVLink link, or,
 * on firmware without it, the same settings by their CLI names over the MSP connection.
 */
export type MavlinkParamsBackend = "mavlink" | "cli";

export interface MavlinkParamEntry {
    /** The MAVLink parameter id, used by both backends. */
    id: string;
    value: number;
    /** MAV_PARAM_TYPE over MAVLink; null from the CLI. */
    type: number | null;
    /** The CLI setting behind it, when the firmware's table names one. */
    cliName: string | null;
    /** The names of a lookup setting's values, indexed by value. Known from the CLI only. */
    options: string[] | null;
    min: number | null;
    max: number | null;
}

export type ParamWriteResult =
    { ok: true } | { ok: false; reason: "rejected" | "mismatch" | "timeout" | "unavailable"; error?: number };

const CLI_NAME_BY_ID: Record<string, string> = MAVLINK_PARAM_CLI_NAMES;

/** The MAVLink settings as one list, whichever backend serves them. */
export const useMavlinkParamsStore = defineStore("mavlinkParams", () => {
    const mavlink = useMavlinkStore();
    const connection = useConnectionStore();

    const params = ref<MavlinkParamEntry[]>([]);
    const loading = ref(false);
    /** False when a MAVLink list came back with gaps. */
    const complete = ref(true);
    /** Changes made since the last load or save, which a reboot would lose. */
    const unsaved = ref(false);
    const loadedFrom = ref<MavlinkParamsBackend | null>(null);

    let client: MavlinkParamClient | null = null;
    let clientOptions: ParamClientOptions = {};

    const backend = computed<MavlinkParamsBackend | null>(() => {
        if (mavlink.supportsParams && mavlink.vehicleAlive) {
            return "mavlink";
        }
        return connection.connectionValid ? "cli" : null;
    });

    // One client per vehicle; it caches values and answers by target.
    watch(
        () => (mavlink.vehicle ? `${mavlink.vehicle.sysid}:${mavlink.vehicle.compid}` : null),
        () => {
            client?.dispose();
            client = null;
            const vehicle = mavlink.vehicle;
            const link = mavlink.getLink();
            if (vehicle && link) {
                client = new MavlinkParamClient(link, { sysid: vehicle.sysid, compid: vehicle.compid }, clientOptions);
            }
        },
        { immediate: true },
    );
    mavlink.subscribe((frame) => {
        client?.handleFrame(frame);
        // Another ground station, or the firmware itself, changed a value we list.
        if (frame.name === "PARAM_VALUE" && loadedFrom.value === "mavlink" && client) {
            const cached = client.params.get(frame.fields.param_id);
            const entry = params.value.find((p) => p.id === frame.fields.param_id);
            if (cached && entry) {
                entry.value = cached.value;
            }
        }
    });

    function entry(id: string, value: number, type: number | null): MavlinkParamEntry {
        return { id, value, type, cliName: CLI_NAME_BY_ID[id] ?? null, options: null, min: null, max: null };
    }

    async function loadFromMavlink(): Promise<void> {
        if (!client) {
            params.value = [];
            complete.value = false;
            return;
        }
        const result = await client.fetchAll();
        params.value = result.params.map((p) => entry(p.id, p.value, p.type));
        complete.value = result.complete;
        if (connection.connectionValid) {
            await describeFromCli(params.value);
        }
    }

    /**
     * Fills in value names and limits from the CLI over MSP. MAVLink carries neither, so without an MSP
     * connection a lookup setting shows as its index.
     */
    async function describeFromCli(entries: MavlinkParamEntry[]): Promise<void> {
        for (const item of entries) {
            const info = item.cliName ? await getSettingInfo(item.cliName) : null;
            if (info) {
                item.options = info.values;
                item.min = info.min;
                item.max = info.max;
            }
        }
    }

    async function loadFromCli(): Promise<void> {
        const loaded: MavlinkParamEntry[] = [];
        for (const [id, cliName] of Object.entries(MAVLINK_PARAM_CLI_NAMES)) {
            // A setting this build lacks answers null, and is left out as the firmware's own list does.
            const info = await getSettingInfo(cliName);
            const text = info ? await getSetting(cliName) : null;
            if (!info || text === null) {
                continue;
            }
            const value = info.values ? info.values.indexOf(text) : Number(text);
            if (!Number.isFinite(value) || value < 0) {
                continue;
            }
            loaded.push({ ...entry(id, value, null), options: info.values, min: info.min, max: info.max });
        }
        params.value = loaded;
        complete.value = true;
    }

    async function load(): Promise<void> {
        const source = backend.value;
        loading.value = true;
        try {
            if (source === "mavlink") {
                await loadFromMavlink();
            } else if (source === "cli") {
                await loadFromCli();
            } else {
                params.value = [];
            }
            loadedFrom.value = source;
            unsaved.value = false;
        } finally {
            loading.value = false;
        }
    }

    /** Sets a value live. It is lost on reboot until save(). */
    async function set(id: string, value: number): Promise<ParamWriteResult> {
        const target = params.value.find((p) => p.id === id);
        if (!target || loadedFrom.value !== backend.value) {
            return { ok: false, reason: "unavailable" };
        }

        if (loadedFrom.value === "mavlink") {
            if (!client) {
                return { ok: false, reason: "unavailable" };
            }
            const result = await client.set(id, value);
            if ("param" in result && result.param) {
                target.value = result.param.value;
            }
            if (!result.ok) {
                return { ok: false, reason: result.reason, error: "error" in result ? result.error : undefined };
            }
        } else {
            const text = target.options ? target.options[value] : String(value);
            if (text === undefined || !target.cliName) {
                return { ok: false, reason: "rejected" };
            }
            try {
                await setSetting(target.cliName, text);
            } catch {
                return { ok: false, reason: "rejected" };
            }
            target.value = value;
        }
        unsaved.value = true;
        return { ok: true };
    }

    /** Writes the settings to flash. The firmware refuses while armed. */
    async function save(): Promise<ParamWriteResult> {
        if (loadedFrom.value === "mavlink") {
            if (!client) {
                return { ok: false, reason: "unavailable" };
            }
            const result = await client.save();
            if (!result.ok) {
                return {
                    ok: false,
                    reason: result.result === null ? "timeout" : "rejected",
                    error: result.result ?? undefined,
                };
            }
        } else if (loadedFrom.value === "cli") {
            const response = (await MSP.promise(MSPCodes.MSP_EEPROM_WRITE)) as { unsupported?: number } | undefined;
            if (!response || response.unsupported === 1) {
                return { ok: false, reason: "rejected" };
            }
        } else {
            return { ok: false, reason: "unavailable" };
        }
        unsaved.value = false;
        return { ok: true };
    }

    function setClientOptions(options: ParamClientOptions): void {
        clientOptions = options;
    }

    return { params, loading, complete, unsaved, backend, loadedFrom, load, set, save, setClientOptions };
});
