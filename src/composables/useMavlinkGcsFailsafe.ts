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

import { computed } from "vue";
import { MAV_MODE_FLAG } from "../js/protocols/mavlink/definitions";
import { useMavlinkStore } from "../stores/mavlink";
import { useMavlinkParamsStore } from "../stores/mavlinkParams";

/** GCS_FS_ACTION 0 is off (mavlinkGcsFailsafeAction_e in the firmware's pg/mavlink_gcs.h). */
const GCS_FS_ACTION_OFF = 0;

export type GcsFailsafeState = "on" | "off" | "unknown";

/**
 * Whether closing the link matters to the vehicle. The firmware tracks this link's heartbeat as its
 * ground station, and with a GCS-loss failsafe action set it acts when that heartbeat stops.
 */
export function useMavlinkGcsFailsafe() {
    const mavlink = useMavlinkStore();
    const params = useMavlinkParamsStore();

    /**
     * Decided only by the MAVLink vehicle's own settings, read over this link: CLI settings come from the
     * MSP board, which need not be this aircraft. "off" also when a complete Betaflight list has no GCS
     * failsafe, which this build then lacks; a list with gaps can't tell, nor can another autopilot's list,
     * which names its failsafe settings otherwise.
     */
    const failsafeState = computed<GcsFailsafeState>(() => {
        if (params.loadedFrom !== "mavlink") {
            return "unknown";
        }
        const action = params.params.find((p) => p.id === "GCS_FS_ACTION");
        if (!action) {
            return params.complete && mavlink.isBetaflight ? "off" : "unknown";
        }
        return action.value === GCS_FS_ACTION_OFF ? "off" : "on";
    });
    const vehicleArmed = computed(
        () => mavlink.vehicle !== null && (mavlink.vehicle.baseMode & MAV_MODE_FLAG.SAFETY_ARMED) !== 0,
    );
    /** Disconnecting now could start the failsafe, or might: confirm first. */
    const disconnectNeedsConfirm = computed(() => vehicleArmed.value && failsafeState.value !== "off");

    return { failsafeState, vehicleArmed, disconnectNeedsConfirm };
}
