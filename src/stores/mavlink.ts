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
import { computed, markRaw, ref, shallowRef } from "vue";
import type { SerialConnectOptions } from "../js/serial";
import type { AnyMavlinkFrame, MavlinkFrame } from "../js/protocols/mavlink/codec";
import {
    MAV_AUTOPILOT,
    MAV_CMD,
    MAV_MODE_FLAG,
    MAVLINK_MESSAGES,
    MAV_PROTOCOL_CAPABILITY,
} from "../js/protocols/mavlink/definitions";
import { MavlinkLink, type MavlinkLinkOptions } from "../js/protocols/mavlink/link";

/** A vehicle counts as lost after this long without a heartbeat (the firmware sends 1 Hz). */
export const HEARTBEAT_TIMEOUT_MS = 3000;
const AUTOPILOT_VERSION_RETRY_MS = 1000;
const AUTOPILOT_VERSION_ATTEMPTS = 3;
/** How long a new connect waits for a released link to close; a close that never settles must not block it. */
export const CLOSE_TIMEOUT_MS = 5000;

export type MavlinkLinkStatus = "disconnected" | "connecting" | "connected";

export interface MavlinkVehicle {
    sysid: number;
    compid: number;
    type: number;
    autopilot: number;
    baseMode: number;
    customMode: number;
    systemStatus: number;
}

export interface MavlinkAutopilotVersion {
    capabilities: bigint;
    flightSwVersion: number;
    boardVersion: number;
    vendorId: number;
    productId: number;
}

/**
 * The MAVLink connection, which runs beside MSP on a port of its own (#5718). Separate from the
 * flight controller store so MAVLink data never overwrites what MSP reports.
 */
export const useMavlinkStore = defineStore("mavlink", () => {
    const status = ref<MavlinkLinkStatus>("disconnected");
    const path = ref<string | null>(null);
    const vehicle = ref<MavlinkVehicle | null>(null);
    /**
     * Counts the vehicles adopted on this store. It changes whenever the vehicle may be another aircraft,
     * even one reusing the same ids, so state read from the old one can be dropped.
     */
    const vehicleId = ref(0);
    const lastHeartbeatAt = ref(0);
    const autopilotVersion = shallowRef<MavlinkAutopilotVersion | null>(null);
    // Ticks while connected so heartbeat freshness is reactive.
    const now = ref(Date.now());

    let link: MavlinkLink | null = null;
    /** Identifies the newest connect; a connect that finishes after being superseded gives up its link. */
    let attemptId = 0;
    /** Settles once every link this store has let go of has finished closing. */
    let closing: Promise<void> = Promise.resolve();
    /** Opens in progress by target, each settling once its attempt has opened and, if superseded, closed. */
    const openings = new Map<string, Promise<void>>();
    let clock: ReturnType<typeof setInterval> | null = null;
    let versionTimer: ReturnType<typeof setTimeout> | null = null;
    // Lets tests and later slices swap the link's transport factory or timing.
    let linkOptions: MavlinkLinkOptions = {};
    const listeners = new Set<(frame: AnyMavlinkFrame) => void>();

    const vehicleAlive = computed(
        () => vehicle.value !== null && now.value - lastHeartbeatAt.value < HEARTBEAT_TIMEOUT_MS,
    );
    const isBetaflight = computed(() => vehicle.value?.autopilot === MAV_AUTOPILOT.BETAFLIGHT);
    /** The vehicle's heartbeat says it is armed. */
    const armed = computed(() => vehicle.value !== null && (vehicle.value.baseMode & MAV_MODE_FLAG.SAFETY_ARMED) !== 0);
    /** The firmware offers the parameter protocol, with integers packed bytewise into param_value. */
    const supportsParams = computed(
        () =>
            autopilotVersion.value !== null &&
            (autopilotVersion.value.capabilities & BigInt(MAV_PROTOCOL_CAPABILITY.PARAM_ENCODE_BYTEWISE)) !== 0n,
    );

    function clearTimers(): void {
        if (clock) {
            clearInterval(clock);
            clock = null;
        }
        if (versionTimer) {
            clearTimeout(versionTimer);
            versionTimer = null;
        }
    }

    function resetVehicle(): void {
        // The old vehicle's version requests stop; a new one starts its own.
        if (versionTimer) {
            clearTimeout(versionTimer);
            versionTimer = null;
        }
        vehicle.value = null;
        lastHeartbeatAt.value = 0;
        autopilotVersion.value = null;
    }

    function requestAutopilotVersion(attempt = 1): void {
        const target = vehicle.value;
        if (!link || !target || autopilotVersion.value) {
            return;
        }
        void link.send("COMMAND_LONG", {
            target_system: target.sysid,
            target_component: target.compid,
            command: MAV_CMD.REQUEST_MESSAGE,
            confirmation: attempt - 1,
            param1: MAVLINK_MESSAGES.AUTOPILOT_VERSION.id,
            param2: 0,
            param3: 0,
            param4: 0,
            param5: 0,
            param6: 0,
            param7: 0,
        });
        if (attempt < AUTOPILOT_VERSION_ATTEMPTS) {
            versionTimer = setTimeout(() => requestAutopilotVersion(attempt + 1), AUTOPILOT_VERSION_RETRY_MS);
        }
    }

    function onHeartbeat(frame: MavlinkFrame<"HEARTBEAT">): void {
        const { fields } = frame;
        // Other ground stations and radios send heartbeats too; only a flight controller names an autopilot.
        if (fields.autopilot === MAV_AUTOPILOT.INVALID) {
            return;
        }
        let current = vehicle.value;
        if (current) {
            const alive = Date.now() - lastHeartbeatAt.value < HEARTBEAT_TIMEOUT_MS;
            const sameIds = current.sysid === frame.sysid && current.compid === frame.compid;
            // Stay with the vehicle we have while it is alive; adopt the newcomer once it has gone quiet.
            if (!sameIds && alive) {
                return;
            }
            // After a silence, or with another autopilot, the same ids may be another aircraft: start afresh.
            if (!sameIds || !alive || current.autopilot !== fields.autopilot) {
                resetVehicle();
                current = null;
            }
        }
        if (!current) {
            vehicleId.value++;
        }
        vehicle.value = {
            sysid: frame.sysid,
            compid: frame.compid,
            type: fields.type,
            autopilot: fields.autopilot,
            baseMode: fields.base_mode,
            customMode: fields.custom_mode,
            systemStatus: fields.system_status,
        };
        lastHeartbeatAt.value = Date.now();
        now.value = lastHeartbeatAt.value;
        if (!current) {
            requestAutopilotVersion();
        }
    }

    function onAutopilotVersion(frame: MavlinkFrame<"AUTOPILOT_VERSION">): void {
        // Another component of the vehicle (a companion computer, a gimbal) may answer or broadcast its own.
        if (!vehicle.value || frame.sysid !== vehicle.value.sysid || frame.compid !== vehicle.value.compid) {
            return;
        }
        const { fields } = frame;
        autopilotVersion.value = {
            capabilities: fields.capabilities,
            flightSwVersion: fields.flight_sw_version,
            boardVersion: fields.board_version,
            vendorId: fields.vendor_id,
            productId: fields.product_id,
        };
        if (versionTimer) {
            clearTimeout(versionTimer);
            versionTimer = null;
        }
    }

    function onMessage(event: Event): void {
        const frame = (event as CustomEvent<AnyMavlinkFrame>).detail;
        if (frame.name === "HEARTBEAT") {
            onHeartbeat(frame);
        } else if (frame.name === "AUTOPILOT_VERSION") {
            onAutopilotVersion(frame);
        }
        for (const listener of listeners) {
            listener(frame);
        }
    }

    function onClose(): void {
        clearTimers();
        link = null;
        status.value = "disconnected";
        path.value = null;
        resetVehicle();
    }

    /**
     * Opens the MAVLink link. Resolves false when it could not open.
     * @param target - a serial port path, tcp://host:port, or ws(s)://host:port
     */
    async function connect(target: string, options?: SerialConnectOptions): Promise<boolean> {
        // Taken first: a disconnect, or a newer connect, from here on supersedes this attempt.
        const attempt = ++attemptId;
        await closeLink();
        // A link let go of earlier (an unawaited disconnect, a superseded attempt) may still hold the port,
        // and so may a superseded open of the same target that is still in progress. Other targets don't
        // share a port, so they don't wait for it.
        await closing;
        await openings.get(target);
        if (attempt !== attemptId) {
            return false;
        }
        status.value = "connecting";
        path.value = target;
        const next = markRaw(new MavlinkLink(linkOptions));
        const run = (async () => {
            const opened = await next.connect(target, options);
            if (opened && attempt !== attemptId) {
                await trackClose(next);
            }
            return opened;
        })();
        const settled = run.then(
            () => undefined,
            () => undefined,
        );
        openings.set(target, settled);
        void settled.then(() => openings.get(target) === settled && openings.delete(target));
        const opened = await run;
        if (attempt !== attemptId) {
            return false;
        }
        if (!opened) {
            status.value = "disconnected";
            path.value = null;
            return false;
        }
        link = next;
        next.addEventListener("message", onMessage);
        next.addEventListener("close", onClose);
        status.value = "connected";
        clock = setInterval(() => (now.value = Date.now()), 500);
        return true;
    }

    async function disconnect(): Promise<void> {
        attemptId++;
        if (!link && status.value === "connecting") {
            status.value = "disconnected";
            path.value = null;
        }
        await closeLink();
    }

    /** Closes the open link, if any. Leaves pending attempts to their callers. */
    async function closeLink(): Promise<void> {
        const current = link;
        if (!current) {
            return;
        }
        current.removeEventListener("message", onMessage);
        current.removeEventListener("close", onClose);
        onClose();
        await trackClose(current);
    }

    /**
     * Disconnects a link the store has let go of; connect() waits for it before opening another, up to
     * CLOSE_TIMEOUT_MS.
     */
    function trackClose(released: MavlinkLink): Promise<void> {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const deadline = new Promise<void>((resolve) => {
            timer = setTimeout(() => {
                console.warn("[MAVLINK] A link did not close in time; opening the next one anyway.");
                resolve();
            }, CLOSE_TIMEOUT_MS);
        });
        const closed = Promise.race([
            released.disconnect().then(
                () => undefined,
                () => undefined,
            ),
            deadline,
        ]).finally(() => clearTimeout(timer));
        closing = Promise.all([closing, closed]).then(() => undefined);
        return closed;
    }

    /** Subscribes to every decoded frame; returns the unsubscribe function. */
    function subscribe(listener: (frame: AnyMavlinkFrame) => void): () => void {
        listeners.add(listener);
        return () => listeners.delete(listener);
    }

    /** The open link, for slices that send their own messages; null while disconnected. */
    function getLink(): MavlinkLink | null {
        return link;
    }

    function setLinkOptions(options: MavlinkLinkOptions): void {
        linkOptions = options;
    }

    return {
        status,
        path,
        vehicle,
        vehicleId,
        lastHeartbeatAt,
        autopilotVersion,
        vehicleAlive,
        isBetaflight,
        armed,
        supportsParams,
        connect,
        disconnect,
        subscribe,
        getLink,
        setLinkOptions,
    };
});
