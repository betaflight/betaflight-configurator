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
import { computed, ref, shallowRef, watch } from "vue";
import { MAV_CMD, MAV_MISSION_RESULT, MISSION_STATE } from "../js/protocols/mavlink/definitions";
import { MavlinkMissionClient, type MissionClientOptions } from "../js/protocols/mavlink/mission";
import {
    compareMissions,
    DEFAULT_ORBIT_SETTINGS,
    planToMissionItems,
    type MissionDifference,
    type MissionItem,
    type MissionLoss,
    type OrbitSettings,
    type PlanWaypoint,
} from "../js/protocols/mavlink/missionItems";
import { useMavlinkStore } from "./mavlink";
import { useMavlinkParamsStore } from "./mavlinkParams";

/** What happened to an uploaded plan. */
export interface MissionUploadReport {
    /** MAV_MISSION_RESULT, or null when nothing was sent (`empty`) or the vehicle stopped answering. */
    result: number | null;
    /** Nothing in the plan could be sent, so nothing was: the vehicle's mission is unchanged. */
    empty?: boolean;
    /** Known before sending: what MAVLink can't express. */
    losses: MissionLoss[];
    /** Found by reading the mission back: what the vehicle did not keep. */
    differences: MissionDifference[];
    /** False when the read-back failed, so `differences` is unknown. */
    verified: boolean;
}

/** MISSION_CURRENT.total when the vehicle has no mission. */
const TOTAL_NO_MISSION = 0xffff;

/**
 * The vehicle's mission item count from MISSION_CURRENT: UINT16_MAX or a NO_MISSION state is no mission,
 * and 0 otherwise means the count is not reported (null).
 */
export function missionTotal(total: number, missionState: number): number | null {
    if (total === TOTAL_NO_MISSION || missionState === MISSION_STATE.NO_MISSION) {
        return 0;
    }
    return total === 0 ? null : total;
}

/** The vehicle's mission over the MAVLink mission protocol, and its progress. */
export const useMavlinkMissionStore = defineStore("mavlinkMission", () => {
    const mavlink = useMavlinkStore();
    const params = useMavlinkParamsStore();

    /** The mission as last read; null before a read. */
    const items = shallowRef<MissionItem[] | null>(null);
    /** The vehicle's id for the mission read; 0 when the firmware has none. */
    const loadedMissionId = ref(0);
    const busy = ref(false);
    const lastUpload = shallowRef<MissionUploadReport | null>(null);
    /** MISSION_CURRENT: the item being flown or next, and the vehicle's count and id. */
    const currentSeq = ref<number | null>(null);
    const vehicleTotal = ref<number | null>(null);
    const vehicleMissionId = ref(0);

    let client: MavlinkMissionClient | null = null;
    let clientOptions: MissionClientOptions = {};

    /**
     * The mission changed on the vehicle since it was read: its id differs, or, for firmware without
     * mission ids, its item count does.
     */
    const stale = computed(() => {
        if (items.value === null) {
            return false;
        }
        if (vehicleMissionId.value !== 0 || loadedMissionId.value !== 0) {
            return vehicleMissionId.value !== loadedMissionId.value;
        }
        return vehicleTotal.value !== null && vehicleTotal.value !== items.value.length;
    });

    mavlink.subscribe((frame) => {
        client?.handleFrame(frame);
        const vehicle = mavlink.vehicle;
        if (frame.name === "MISSION_CURRENT" && vehicle && frame.sysid === vehicle.sysid) {
            currentSeq.value = frame.fields.seq;
            vehicleTotal.value = missionTotal(frame.fields.total, frame.fields.mission_state);
            vehicleMissionId.value = frame.fields.mission_id;
        }
    });

    // One client per vehicle. vehicleId also changes when another aircraft reuses the old one's ids.
    // Synchronous, so frames after the new vehicle's heartbeat, in the same chunk, reach the new client.
    watch(
        () => (mavlink.vehicle ? mavlink.vehicleId : null),
        () => {
            client?.dispose();
            client = null;
            items.value = null;
            loadedMissionId.value = 0;
            lastUpload.value = null;
            currentSeq.value = null;
            vehicleTotal.value = null;
            vehicleMissionId.value = 0;
            const vehicle = mavlink.vehicle;
            const link = mavlink.getLink();
            if (vehicle && link) {
                client = new MavlinkMissionClient(
                    link,
                    { sysid: vehicle.sysid, compid: vehicle.compid },
                    clientOptions,
                );
            }
        },
        { immediate: true, flush: "sync" },
    );

    /** The firmware's orbit timing, from its settings when they have been read. */
    function orbitSettings(): OrbitSettings {
        const value = (id: string) => params.params.find((p) => p.id === id)?.value;
        return {
            holdRadiusCm: value("WP_HOLD_RADIUS") ?? DEFAULT_ORBIT_SETTINGS.holdRadiusCm,
            maxVelocityCmS: value("AP_MAX_VEL") ?? DEFAULT_ORBIT_SETTINGS.maxVelocityCmS,
        };
    }

    /**
     * Runs a transfer on the current vehicle's client. Resolves null when there is none, or when the vehicle
     * changed while it ran: its result belongs to the old vehicle, and the new one's state was reset.
     */
    async function run<T>(task: (c: MavlinkMissionClient) => Promise<T>): Promise<T | null> {
        const used = client;
        if (!used) {
            return null;
        }
        busy.value = true;
        try {
            const result = await task(used);
            return used === client ? result : null;
        } finally {
            busy.value = false;
        }
    }

    /** Reads the stored mission. Resolves false when the vehicle stopped answering. */
    async function download(): Promise<boolean> {
        const result = await run((c) => c.download());
        if (!result?.items) {
            return false;
        }
        items.value = result.items;
        loadedMissionId.value = result.missionId;
        return true;
    }

    /**
     * Uploads the Flight Plan tab's plan, then reads it back to report what the vehicle kept. Speed items
     * go first; firmware that refuses them as unsupported gets the plan without them.
     */
    async function uploadPlan(plan: readonly PlanWaypoint[]): Promise<MissionUploadReport | null> {
        const intended = planToMissionItems(plan, { speedItems: true, orbit: orbitSettings() });
        // A count of 0 clears the vehicle's mission: a plan MAVLink can carry none of is not sent.
        if (client && intended.items.length === 0) {
            lastUpload.value = { result: null, empty: true, losses: intended.losses, differences: [], verified: false };
            return lastUpload.value;
        }
        const report = await run(async (c) => {
            let upload = await c.upload(intended.items);
            if (
                upload.result === MAV_MISSION_RESULT.MAV_MISSION_UNSUPPORTED &&
                intended.items.some((it) => it.command === MAV_CMD.DO_CHANGE_SPEED)
            ) {
                upload = await c.upload(planToMissionItems(plan, { speedItems: false, orbit: orbitSettings() }).items);
            }
            if (upload.result !== MAV_MISSION_RESULT.MAV_MISSION_ACCEPTED) {
                return { result: upload.result, losses: intended.losses, differences: [], verified: false };
            }

            const kept = await c.download();
            if (kept.items && c === client) {
                items.value = kept.items;
                loadedMissionId.value = kept.missionId;
            }
            // Firmware without mission ids predates storing NAV_WAYPOINT's pass radius: it flies every
            // waypoint as fly-by and reads every one back as flyover, so the read-back can't show it.
            const passRadiusKept = upload.missionId !== 0;
            const losses = passRadiusKept
                ? intended.losses
                : [
                      ...intended.losses,
                      ...plan.flatMap((wp, waypoint) =>
                          wp.type === "flyover" ? [{ waypoint, kind: "flyover" as const }] : [],
                      ),
                  ];
            return {
                result: upload.result,
                losses,
                differences: kept.items
                    ? compareMissions(intended.items, kept.items, {
                          passRadiusKept,
                          orbit: orbitSettings(),
                          waypoints: intended.waypoints,
                      })
                    : [],
                verified: kept.items !== null,
            };
        });
        lastUpload.value = report;
        return report;
    }

    /** Clears the stored mission. Resolves with the MAV_MISSION_RESULT, or null with no answer. */
    async function clear(): Promise<number | null> {
        const result = await run((c) => c.clear());
        if (result === MAV_MISSION_RESULT.MAV_MISSION_ACCEPTED) {
            items.value = [];
            loadedMissionId.value = 0;
        }
        return result;
    }

    function setClientOptions(options: MissionClientOptions): void {
        clientOptions = options;
    }

    return {
        items,
        loadedMissionId,
        busy,
        lastUpload,
        currentSeq,
        vehicleTotal,
        vehicleMissionId,
        stale,
        download,
        uploadPlan,
        clear,
        setClientOptions,
    };
});
