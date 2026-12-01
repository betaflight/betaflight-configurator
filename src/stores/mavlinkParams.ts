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
/**
 * Runs a task on each item in turn. CLI settings are read one at a time: MSP matches a reply to its request
 * by code, and every setting read uses the same one.
 */
function oneAtATime<T>(items: readonly T[], task: (item: T) => Promise<void>): Promise<void> {
    return items.reduce<Promise<void>>((previous, item) => previous.then(() => task(item)), Promise.resolve());
}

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
    /**
     * The loaded list belongs to one session: one MAVLink vehicle, or one MSP connection. Ending it
     * clears the list, so nothing can be written or saved to a vehicle it wasn't read from.
     */
    let session = 0;
    /** The newest load; an older one that finishes later publishes nothing. */
    let loadToken = 0;
    /** The backend of the load in flight, whose session ends with that backend's connection too. */
    let loadingFrom: MavlinkParamsBackend | null = null;
    /** Writes not yet answered. A load waits for them, so it never reads a value a write is about to change. */
    const writing = new Set<Promise<unknown>>();

    const backend = computed<MavlinkParamsBackend | null>(() => {
        if (mavlink.supportsParams && mavlink.vehicleAlive) {
            return "mavlink";
        }
        return connection.connectionValid ? "cli" : null;
    });

    function endSession(): void {
        session++;
        params.value = [];
        complete.value = true;
        unsaved.value = false;
        loadedFrom.value = null;
        loading.value = false;
    }

    // One client per vehicle; it caches values and answers by target. vehicleId also changes when another
    // aircraft reuses the old one's ids. Synchronous, so frames after the new vehicle's heartbeat, in the
    // same chunk, reach the new client and can't answer a request made of the old vehicle.
    watch(
        () => (mavlink.vehicle ? mavlink.vehicleId : null),
        () => {
            if (loadedFrom.value === "mavlink" || loadingFrom === "mavlink") {
                endSession();
            }
            client?.dispose();
            client = null;
            const vehicle = mavlink.vehicle;
            const link = mavlink.getLink();
            if (vehicle && link) {
                client = new MavlinkParamClient(link, { sysid: vehicle.sysid, compid: vehicle.compid }, clientOptions);
            }
        },
        { immediate: true, flush: "sync" },
    );
    watch(
        () => connection.connectionValid,
        () => {
            if (loadedFrom.value === "cli" || loadingFrom === "cli") {
                endSession();
            }
        },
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

    async function loadFromMavlink(): Promise<{ params: MavlinkParamEntry[]; complete: boolean }> {
        if (!client) {
            return { params: [], complete: false };
        }
        const result = await client.fetchAll();
        const loaded = result.params.map((p) => entry(p.id, p.value, p.type));
        if (connection.connectionValid) {
            await describeFromCli(loaded);
        }
        return { params: loaded, complete: result.complete };
    }

    /**
     * Fills in value names and limits from the CLI over MSP. MAVLink carries neither, so without an MSP
     * connection a lookup setting shows as its index.
     */
    function describeFromCli(entries: MavlinkParamEntry[]): Promise<void> {
        return oneAtATime(entries, async (item) => {
            const info = item.cliName ? await getSettingInfo(item.cliName) : null;
            if (info) {
                item.options = info.values;
                item.min = info.min;
                item.max = info.max;
            }
        });
    }

    /** One setting read over the CLI, or null when this build lacks it or its value is unusable. */
    async function readCliEntry(id: string, cliName: string): Promise<MavlinkParamEntry | null> {
        // A setting this build lacks answers null, and is left out as the firmware's own list does.
        const info = await getSettingInfo(cliName);
        const text = info ? await getSetting(cliName) : null;
        if (!info || text === null) {
            return null;
        }
        const value = info.values ? info.values.indexOf(text) : Number(text);
        // A lookup must name one of its values; a number may be negative.
        if (!Number.isFinite(value) || (info.values && value < 0)) {
            return null;
        }
        return { ...entry(id, value, null), options: info.values, min: info.min, max: info.max };
    }

    async function loadFromCli(): Promise<{ params: MavlinkParamEntry[]; complete: boolean }> {
        const loaded: MavlinkParamEntry[] = [];
        await oneAtATime(Object.entries(MAVLINK_PARAM_CLI_NAMES), async ([id, cliName]) => {
            const read = await readCliEntry(id, cliName);
            if (read) {
                loaded.push(read);
            }
        });
        return { params: loaded, complete: true };
    }

    async function load(): Promise<void> {
        const source = backend.value;
        const started = session;
        const token = ++loadToken;
        loadingFrom = source;
        loading.value = true;
        try {
            await Promise.allSettled(writing);
            let result: { params: MavlinkParamEntry[]; complete: boolean } = { params: [], complete: true };
            if (source === "mavlink") {
                result = await loadFromMavlink();
            } else if (source === "cli") {
                result = await loadFromCli();
            }
            if (token !== loadToken || started !== session) {
                return;
            }
            // A value that changed after it was read (another ground station, the firmware) is in the
            // client's cache, which every PARAM_VALUE updates.
            if (source === "mavlink" && client) {
                for (const item of result.params) {
                    item.value = client.params.get(item.id)?.value ?? item.value;
                }
            }
            // Reloading the same session reads live values, which are still unsaved if they were.
            if (loadedFrom.value !== source) {
                unsaved.value = false;
            }
            params.value = result.params;
            complete.value = result.complete;
            loadedFrom.value = source;
        } finally {
            if (token === loadToken) {
                loading.value = false;
                loadingFrom = null;
            }
        }
    }

    /** Sets a value live. It is lost on reboot until save(). Refused while a load runs. */
    function set(id: string, value: number): Promise<ParamWriteResult> {
        // A write during a load could be overwritten by the list the load publishes.
        if (loading.value) {
            return Promise.resolve({ ok: false, reason: "unavailable" });
        }
        const write = writeValue(id, value);
        writing.add(write);
        const done = () => writing.delete(write);
        write.then(done, done);
        return write;
    }

    async function writeValue(id: string, value: number): Promise<ParamWriteResult> {
        const target = params.value.find((p) => p.id === id);
        if (!target || loadedFrom.value !== backend.value) {
            return { ok: false, reason: "unavailable" };
        }
        const started = session;
        const result =
            loadedFrom.value === "mavlink" ? await writeOverMavlink(target, value) : await writeOverCli(target, value);
        if (result.ok && started === session) {
            unsaved.value = true;
        }
        return result;
    }

    async function writeOverMavlink(target: MavlinkParamEntry, value: number): Promise<ParamWriteResult> {
        if (!client) {
            return { ok: false, reason: "unavailable" };
        }
        let result: Awaited<ReturnType<MavlinkParamClient["set"]>>;
        try {
            result = await client.set(target.id, value);
        } catch (error) {
            // A value the parameter's type can't hold.
            if (error instanceof RangeError) {
                return { ok: false, reason: "rejected" };
            }
            throw error;
        }
        if ("param" in result && result.param) {
            target.value = result.param.value;
        }
        if (!result.ok) {
            return { ok: false, reason: result.reason, error: "error" in result ? result.error : undefined };
        }
        return { ok: true };
    }

    async function writeOverCli(target: MavlinkParamEntry, value: number): Promise<ParamWriteResult> {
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
        return { ok: true };
    }

    /**
     * Writes the settings to flash, through the backend that changed them: the session that made the edits
     * must still be the current one, so a save never lands on another vehicle or board.
     * The firmware refuses while armed.
     */
    async function save(): Promise<ParamWriteResult> {
        const started = session;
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
            if (!connection.connectionValid) {
                return { ok: false, reason: "unavailable" };
            }
            const response = (await MSP.promise(MSPCodes.MSP_EEPROM_WRITE)) as { unsupported?: number } | undefined;
            if (!response || response.unsupported === 1) {
                return { ok: false, reason: "rejected" };
            }
        } else {
            return { ok: false, reason: "unavailable" };
        }
        if (started === session) {
            unsaved.value = false;
        }
        return { ok: true };
    }

    function setClientOptions(options: ParamClientOptions): void {
        clientOptions = options;
    }

    return { params, loading, complete, unsaved, backend, loadedFrom, load, set, save, setClientOptions };
});
