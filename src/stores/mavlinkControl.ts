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
import type { MavlinkFrame } from "../js/protocols/mavlink/codec";
import { MavlinkCommandClient, type CommandClientOptions, type CommandResult } from "../js/protocols/mavlink/commands";
import { MAV_CMD, MAV_MODE_FLAG, MAV_MODE_PROPERTY, MAVLINK_MESSAGES } from "../js/protocols/mavlink/definitions";
import { useMavlinkStore } from "./mavlink";

/** One entry of the vehicle's AVAILABLE_MODES list. */
export interface MavlinkMode {
    /** 1-based position in the vehicle's list. */
    index: number;
    name: string;
    /** MAV_STANDARD_MODE */
    standardMode: number;
    /** The value HEARTBEAT.custom_mode carries while the vehicle is in this mode. */
    customMode: number;
    /** MAV_MODE_PROPERTY bits */
    properties: number;
}

const MODES_RETRY_MS = 1000;
const MODES_ATTEMPTS = 3;
/** COMPONENT_ARM_DISARM param2: force, which bypasses the arming checks. Never sent. */
const ARM_NO_FORCE = 0;

/** Flight modes and vehicle commands over the MAVLink link. */
export const useMavlinkControlStore = defineStore("mavlinkControl", () => {
    const mavlink = useMavlinkStore();

    const modes = ref<MavlinkMode[]>([]);
    /** The number of modes the vehicle reports; null before the first AVAILABLE_MODES. */
    const modeCount = ref<number | null>(null);
    const modesSeq = ref<number | null>(null);

    let client: MavlinkCommandClient | null = null;
    let clientOptions: CommandClientOptions = {};
    let modesTimer: ReturnType<typeof setTimeout> | null = null;

    /** The vehicle's mode, when its heartbeat carries a custom mode. */
    const currentMode = computed<MavlinkMode | null>(() => {
        const vehicle = mavlink.vehicle;
        if (!vehicle || !(vehicle.baseMode & MAV_MODE_FLAG.CUSTOM_MODE_ENABLED)) {
            return null;
        }
        return modes.value.find((m) => m.customMode === vehicle.customMode) ?? null;
    });
    /** Modes the vehicle lets a ground station select. */
    const selectableModes = computed(() =>
        modes.value.filter((m) => !(m.properties & MAV_MODE_PROPERTY.NOT_USER_SELECTABLE)),
    );
    const modesComplete = computed(() => modeCount.value !== null && modes.value.length === modeCount.value);

    function clearModesTimer(): void {
        if (modesTimer) {
            clearTimeout(modesTimer);
            modesTimer = null;
        }
    }

    function resetModes(): void {
        clearModesTimer();
        modes.value = [];
        modeCount.value = null;
        modesSeq.value = null;
    }

    function requestModes(modeIndex: number): void {
        const vehicle = mavlink.vehicle;
        void mavlink.getLink()?.send("COMMAND_LONG", {
            target_system: vehicle?.sysid ?? 0,
            target_component: vehicle?.compid ?? 0,
            command: MAV_CMD.REQUEST_MESSAGE,
            confirmation: 0,
            param1: MAVLINK_MESSAGES.AVAILABLE_MODES.id,
            // 0 asks for every mode; an index asks for that one.
            param2: modeIndex,
            param3: 0,
            param4: 0,
            param5: 0,
            param6: 0,
            param7: 0,
        });
    }

    /** Fetches the mode list, then asks again by index for any a lossy link dropped. */
    function fetchModes(attempt = 1): void {
        clearModesTimer();
        if (modeCount.value === null) {
            requestModes(0);
        } else {
            for (let index = 1; index <= modeCount.value; index++) {
                if (!modes.value.some((m) => m.index === index)) {
                    requestModes(index);
                }
            }
        }
        if (attempt < MODES_ATTEMPTS) {
            modesTimer = setTimeout(() => !modesComplete.value && fetchModes(attempt + 1), MODES_RETRY_MS);
        }
    }

    function onAvailableMode({ fields }: MavlinkFrame<"AVAILABLE_MODES">): void {
        const setChanged = modesSeq.value !== null && fields.seq !== modesSeq.value;
        if (setChanged) {
            // The set changed while it was being read; start over from this one.
            modes.value = [];
        }
        modesSeq.value = fields.seq;
        modeCount.value = fields.number_modes;
        const mode: MavlinkMode = {
            index: fields.mode_index,
            name: fields.mode_name,
            standardMode: fields.standard_mode,
            customMode: fields.custom_mode,
            properties: fields.properties,
        };
        modes.value = [...modes.value.filter((m) => m.index !== mode.index), mode].sort((a, b) => a.index - b.index);
        if (modesComplete.value) {
            clearModesTimer();
        } else if (setChanged) {
            // A fresh round of asking for the rest, however many tries the old set had used.
            fetchModes();
        }
    }

    mavlink.subscribe((frame) => {
        const vehicle = mavlink.vehicle;
        if (!vehicle || frame.sysid !== vehicle.sysid || frame.compid !== vehicle.compid) {
            return;
        }
        client?.handleFrame(frame);
        if (frame.name === "AVAILABLE_MODES") {
            onAvailableMode(frame);
        } else if (
            frame.name === "AVAILABLE_MODES_MONITOR" &&
            modesSeq.value !== null &&
            frame.fields.seq !== modesSeq.value
        ) {
            resetModes();
            fetchModes();
        }
    });

    // vehicleId also changes when another aircraft reuses the old one's ids. Synchronous, so frames after
    // the new vehicle's heartbeat, in the same chunk, can't answer a command sent to the old one.
    watch(
        () => (mavlink.vehicle ? mavlink.vehicleId : null),
        () => {
            client?.dispose();
            client = null;
            resetModes();
            const vehicle = mavlink.vehicle;
            const link = mavlink.getLink();
            if (vehicle && link) {
                client = new MavlinkCommandClient(
                    link,
                    { sysid: vehicle.sysid, compid: vehicle.compid },
                    { ...clientOptions, self: { sysid: link.sysid, compid: link.compid } },
                );
                fetchModes();
            }
        },
        { immediate: true, flush: "sync" },
    );

    function command(id: number, params: Parameters<MavlinkCommandClient["send"]>[1] = []): Promise<CommandResult> {
        return client ? client.send(id, params) : Promise.resolve({ result: null, resultParam2: 0 });
    }

    /** Switches to a mode from the vehicle's list. */
    function setMode(mode: MavlinkMode): Promise<CommandResult> {
        return command(MAV_CMD.DO_SET_MODE, [MAV_MODE_FLAG.CUSTOM_MODE_ENABLED, mode.customMode]);
    }

    /** Arms through the vehicle's normal arming checks. Betaflight builds without remote arming refuse it. */
    function arm(): Promise<CommandResult> {
        return command(MAV_CMD.COMPONENT_ARM_DISARM, [1, ARM_NO_FORCE]);
    }

    /** Disarms. In the air this stops the motors. */
    function disarm(): Promise<CommandResult> {
        return command(MAV_CMD.COMPONENT_ARM_DISARM, [0, ARM_NO_FORCE]);
    }

    function returnToLaunch(): Promise<CommandResult> {
        return command(MAV_CMD.NAV_RETURN_TO_LAUNCH);
    }

    function setClientOptions(options: CommandClientOptions): void {
        clientOptions = options;
    }

    return {
        modes,
        modeCount,
        modesComplete,
        selectableModes,
        currentMode,
        fetchModes,
        setMode,
        arm,
        disarm,
        returnToLaunch,
        setClientOptions,
    };
});
