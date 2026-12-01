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
import { ref, shallowRef, watch } from "vue";
import type { AnyMavlinkFrame, MavlinkFrame } from "../js/protocols/mavlink/codec";
import { useMavlinkStore } from "./mavlink";

/** How often the per-message rates are recomputed. */
export const RATE_WINDOW_MS = 1000;
const STATUS_TEXT_LIMIT = 20;

export interface MavlinkAttitude {
    /** Degrees. */
    roll: number;
    pitch: number;
    yaw: number;
}

/** SYS_STATUS battery fields; null where the vehicle reports its "unknown" value. */
export interface MavlinkBattery {
    voltage: number | null;
    current: number | null;
    remaining: number | null;
}

export interface MavlinkGps {
    fixType: number;
    satellites: number | null;
    /** Degrees. */
    lat: number;
    lon: number;
    /** Metres above mean sea level. */
    alt: number;
}

/** GLOBAL_POSITION_INT: the vehicle's fused position. */
export interface MavlinkPosition {
    /** Degrees. */
    lat: number;
    lon: number;
    /** Metres above mean sea level, and above home. */
    altAmsl: number;
    altRelative: number;
    /** Degrees, or null when unknown. */
    heading: number | null;
}

/** HOME_POSITION, which the firmware sends once it has a home fix. */
export interface MavlinkHome {
    lat: number;
    lon: number;
    /** Metres above mean sea level. */
    alt: number;
}

export interface MavlinkHud {
    groundspeed: number;
    alt: number;
    climb: number;
    heading: number;
    throttle: number;
}

export interface MavlinkStatusText {
    severity: number;
    text: string;
    at: number;
}

const RAD_TO_DEG = 180 / Math.PI;

/**
 * The vehicle's telemetry over MAVLink, kept apart from what MSP reports in the flight controller store.
 */
export const useMavlinkTelemetryStore = defineStore("mavlinkTelemetry", () => {
    const mavlink = useMavlinkStore();

    const attitude = shallowRef<MavlinkAttitude | null>(null);
    const battery = shallowRef<MavlinkBattery | null>(null);
    const gps = shallowRef<MavlinkGps | null>(null);
    const hud = shallowRef<MavlinkHud | null>(null);
    const position = shallowRef<MavlinkPosition | null>(null);
    const home = shallowRef<MavlinkHome | null>(null);
    const statusTexts = ref<MavlinkStatusText[]>([]);
    /** Messages per second from the vehicle, by message name, over the last window. */
    const rates = ref<Record<string, number>>({});

    let counts: Record<string, number> = {};
    let windowStart = Date.now();
    let rateTimer: ReturnType<typeof setInterval> | null = null;

    function fromVehicle(frame: AnyMavlinkFrame): boolean {
        const vehicle = mavlink.vehicle;
        return vehicle !== null && frame.sysid === vehicle.sysid && frame.compid === vehicle.compid;
    }

    function onSysStatus({ fields }: MavlinkFrame<"SYS_STATUS">): void {
        battery.value = {
            voltage: fields.voltage_battery === 0xffff ? null : fields.voltage_battery / 1000,
            current: fields.current_battery === -1 ? null : fields.current_battery / 100,
            remaining: fields.battery_remaining === -1 ? null : fields.battery_remaining,
        };
    }

    function onFrame(frame: AnyMavlinkFrame): void {
        if (!fromVehicle(frame)) {
            return;
        }
        counts[frame.name] = (counts[frame.name] ?? 0) + 1;
        switch (frame.name) {
            case "ATTITUDE":
                attitude.value = {
                    roll: frame.fields.roll * RAD_TO_DEG,
                    pitch: frame.fields.pitch * RAD_TO_DEG,
                    yaw: frame.fields.yaw * RAD_TO_DEG,
                };
                break;
            case "SYS_STATUS":
                onSysStatus(frame);
                break;
            case "GPS_RAW_INT":
                gps.value = {
                    fixType: frame.fields.fix_type,
                    satellites: frame.fields.satellites_visible === 255 ? null : frame.fields.satellites_visible,
                    lat: frame.fields.lat / 1e7,
                    lon: frame.fields.lon / 1e7,
                    alt: frame.fields.alt / 1000,
                };
                break;
            case "VFR_HUD":
                hud.value = {
                    groundspeed: frame.fields.groundspeed,
                    alt: frame.fields.alt,
                    climb: frame.fields.climb,
                    heading: frame.fields.heading,
                    throttle: frame.fields.throttle,
                };
                break;
            case "GLOBAL_POSITION_INT":
                position.value = {
                    lat: frame.fields.lat / 1e7,
                    lon: frame.fields.lon / 1e7,
                    altAmsl: frame.fields.alt / 1000,
                    altRelative: frame.fields.relative_alt / 1000,
                    heading: frame.fields.hdg === 0xffff ? null : frame.fields.hdg / 100,
                };
                break;
            case "HOME_POSITION":
                home.value = {
                    lat: frame.fields.latitude / 1e7,
                    lon: frame.fields.longitude / 1e7,
                    alt: frame.fields.altitude / 1000,
                };
                break;
            case "STATUSTEXT":
                statusTexts.value = [
                    { severity: frame.fields.severity, text: frame.fields.text, at: Date.now() },
                    ...statusTexts.value,
                ].slice(0, STATUS_TEXT_LIMIT);
                break;
            default:
        }
    }

    function updateRates(): void {
        const now = Date.now();
        const seconds = (now - windowStart) / 1000;
        const next: Record<string, number> = {};
        for (const [name, count] of Object.entries(counts)) {
            next[name] = seconds > 0 ? count / seconds : 0;
        }
        rates.value = next;
        counts = {};
        windowStart = now;
    }

    function reset(): void {
        attitude.value = null;
        battery.value = null;
        gps.value = null;
        hud.value = null;
        position.value = null;
        home.value = null;
        statusTexts.value = [];
        rates.value = {};
        counts = {};
    }

    mavlink.subscribe(onFrame);

    // Another vehicle's telemetry starts afresh; what the last one reported says nothing about it. Adopting
    // a vehicle passes through null, so compare with the last vehicle there was. vehicleId also changes when
    // another aircraft reuses the old one's ids.
    let lastVehicle: number | null = null;
    watch(
        () => (mavlink.vehicle ? mavlink.vehicleId : null),
        (vehicle) => {
            if (vehicle === null) {
                return;
            }
            if (lastVehicle !== null && vehicle !== lastVehicle) {
                reset();
            }
            lastVehicle = vehicle;
        },
        { flush: "sync" },
    );

    watch(
        () => mavlink.status,
        (status) => {
            if (status === "connected" && !rateTimer) {
                counts = {};
                windowStart = Date.now();
                rateTimer = setInterval(updateRates, RATE_WINDOW_MS);
            } else if (status === "disconnected") {
                lastVehicle = null;
                if (rateTimer) {
                    clearInterval(rateTimer);
                    rateTimer = null;
                }
                reset();
            }
        },
        { immediate: true },
    );

    return { attitude, battery, gps, hud, position, home, statusTexts, rates };
});
