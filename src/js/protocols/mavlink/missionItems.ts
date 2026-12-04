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

import { MAV_CMD, MAV_FRAME, SPEED_TYPE } from "./definitions";

/** The MISSION_ITEM_INT fields a mission is made of. x and y are degrees * 1e7. */
export interface MissionItem {
    command: number;
    frame: number;
    param1: number;
    param2: number;
    param3: number;
    param4: number;
    x: number;
    y: number;
    /** Metres in `frame`. */
    z: number;
}

/** A Flight Plan tab waypoint, in that tab's units (see useFlightPlan). */
export interface PlanWaypoint {
    latitude: number;
    longitude: number;
    /** Feet AMSL. */
    altitude: number;
    /** Knots; degrees per second for yaw_rate. */
    speed: number;
    type: string;
    /** Minutes. */
    duration: number;
    pattern: string;
}

/** What the firmware's orbit timing depends on, from its settings (WP_HOLD_RADIUS, AP_MAX_VEL). */
export interface OrbitSettings {
    holdRadiusCm: number;
    maxVelocityCmS: number;
}

/** Firmware defaults, used when the settings have not been read. */
export const DEFAULT_ORBIT_SETTINGS: OrbitSettings = { holdRadiusCm: 200, maxVelocityCmS: 500 };

/** Something the conversion could not carry, by the plan's waypoint position (0-based). */
export interface MissionLoss {
    waypoint: number;
    kind: "figure8" | "flyover" | "yaw_rate";
}

// The firmware's units: the Flight Plan tab rounds to these when it writes the CLI.
const FEET_TO_CM = 30.48;
const KNOTS_TO_CMS = 51.4444;
const MINUTES_TO_DECISECONDS = 600;

// flight/flight_plan_nav.c, orbitPeriodAtRadiusDs
const FP_MIN_CRUISE_MPS = 1;
const FP_PATTERN_MAX_RATE_RADS = 0.25;

const MODIFIERS = new Set(["alt_change", "delay"]);

/** The firmware's orbit period in deciseconds, which converts a hold's duration to turns and back. */
export function orbitPeriodDs(speedCmS: number, settings: OrbitSettings): number {
    const radiusM = settings.holdRadiusCm / 100;
    const cruiseMps = Math.max((speedCmS > 0 ? speedCmS : settings.maxVelocityCmS) / 100, FP_MIN_CRUISE_MPS);
    const rateRads = Math.min(cruiseMps, radiusM * FP_PATTERN_MAX_RATE_RADS) / radiusM;
    return Math.min(Math.round((10 * 2 * Math.PI) / rateRads), 0xffff);
}

function item(command: number, fields: Partial<MissionItem> = {}): MissionItem {
    return {
        command,
        frame: MAV_FRAME.GLOBAL_INT,
        param1: 0,
        param2: 0,
        param3: 0,
        // A positional item's param4 is its yaw (or loiter exit track): NaN keeps the vehicle's own, 0 would be north.
        param4: isPositionalItem(command) ? Number.NaN : 0,
        x: 0,
        y: 0,
        z: 0,
        ...fields,
    };
}

/**
 * Converts the Flight Plan tab's waypoints to mission items as the firmware's mission protocol reads
 * them (telemetry/mavlink_mission.c). Altitudes stay AMSL. A positional waypoint whose speed differs
 * from the one before it is preceded by a DO_CHANGE_SPEED item when `speedItems` is set. `waypoints`
 * gives the plan position of each item that is not a speed item.
 */
export function planToMissionItems(
    plan: readonly PlanWaypoint[],
    options: { speedItems: boolean; orbit?: OrbitSettings },
): { items: MissionItem[]; losses: MissionLoss[]; waypoints: number[] } {
    const orbit = options.orbit ?? DEFAULT_ORBIT_SETTINGS;
    const items: MissionItem[] = [];
    const losses: MissionLoss[] = [];
    const waypoints: number[] = [];
    let speedInEffect = 0;

    plan.forEach((wp, index) => {
        if (wp.type === "yaw_rate") {
            // MAVLink has no yaw rate limit: NAV_SET_YAW_SPEED's param2 is a vehicle speed.
            losses.push({ waypoint: index, kind: "yaw_rate" });
            return;
        }
        waypoints.push(index);
        const durationDs = Math.round(wp.duration * MINUTES_TO_DECISECONDS);
        const speedCmS = Math.round(wp.speed * KNOTS_TO_CMS);
        const position = {
            x: Math.round(wp.latitude * 1e7),
            y: Math.round(wp.longitude * 1e7),
            z: Math.round(wp.altitude * FEET_TO_CM) / 100,
        };

        if (!MODIFIERS.has(wp.type) && options.speedItems && speedCmS !== speedInEffect) {
            items.push(
                // -2 returns to the default speed; Betaflight refuses a speed of 0.
                item(MAV_CMD.DO_CHANGE_SPEED, {
                    param1: SPEED_TYPE.GROUNDSPEED,
                    param2: speedCmS === 0 ? -2 : speedCmS / 100,
                    param3: -1,
                }),
            );
            speedInEffect = speedCmS;
        }

        switch (wp.type) {
            case "hold":
                if (wp.pattern === "figure8") {
                    // No MAVLink command flies a figure 8; it becomes a timed hold.
                    losses.push({ waypoint: index, kind: "figure8" });
                    items.push(item(MAV_CMD.NAV_LOITER_TIME, { ...position, param1: durationDs / 10 }));
                } else {
                    items.push(
                        item(MAV_CMD.NAV_LOITER_TURNS, {
                            ...position,
                            // The vehicle converts turns back at the speed it will fly: the default one
                            // when no speed items are sent.
                            param1: durationDs / orbitPeriodDs(options.speedItems ? speedCmS : 0, orbit),
                            param3: orbit.holdRadiusCm / 100,
                        }),
                    );
                }
                break;
            case "land":
                items.push(item(MAV_CMD.NAV_LAND, position));
                break;
            case "takeoff":
                items.push(item(MAV_CMD.NAV_TAKEOFF, position));
                break;
            case "alt_change":
                items.push(item(MAV_CMD.NAV_CONTINUE_AND_CHANGE_ALT, { z: position.z }));
                break;
            case "delay":
                // Hour, minute and second at -1: a delay in seconds, not a time of day.
                items.push(item(MAV_CMD.NAV_DELAY, { param1: durationDs / 10, param2: -1, param3: -1, param4: -1 }));
                break;
            default:
                // NAV_WAYPOINT param3 is the pass radius: 0 passes through (flyover), more passes by.
                items.push(
                    item(MAV_CMD.NAV_WAYPOINT, {
                        ...position,
                        param1: durationDs / 10,
                        param3: wp.type === "flyby" ? 1 : 0,
                    }),
                );
        }
    });
    return { items, losses, waypoints };
}

/** Mission items that have a position on the map. */
export function isPositionalItem(command: number): boolean {
    return (
        command === MAV_CMD.NAV_WAYPOINT ||
        command === MAV_CMD.NAV_LOITER_TIME ||
        command === MAV_CMD.NAV_LOITER_TURNS ||
        command === MAV_CMD.NAV_LOITER_UNLIM ||
        command === MAV_CMD.NAV_LAND ||
        command === MAV_CMD.NAV_TAKEOFF
    );
}

/** What changed between the items sent and the items the vehicle kept, by the plan's waypoint position. */
export interface MissionDifference {
    waypoint: number;
    kind: "speed" | "flyover" | "duration" | "position" | "altitude" | "missing" | "extra";
}

/** Metres: altitudes cross the wire as float32. */
const ALTITUDE_TOLERANCE_M = 0.01;
/** Deciseconds: the firmware stores durations in whole deciseconds. */
const DURATION_TOLERANCE_DS = 1.5;

/**
 * Compares a sent mission with the one read back after the upload, waypoint by waypoint, ignoring the
 * rounding the wire and the firmware's units allow. Speed items the vehicle dropped show as a speed
 * difference on the waypoints they applied to. Set `passRadiusKept` only for firmware that stores
 * NAV_WAYPOINT's pass radius: older Betaflight reads every waypoint back with a pass radius of 0 whatever
 * it stored, so the read-back says nothing about flyover or fly-by. `waypoints` numbers the differences
 * as in the plan (from planToMissionItems), since waypoints MAVLink can't carry are not sent.
 */
export function compareMissions(
    sent: readonly MissionItem[],
    kept: readonly MissionItem[],
    options: { passRadiusKept: boolean; orbit?: OrbitSettings; waypoints?: readonly number[] },
): MissionDifference[] {
    const orbit = options.orbit ?? DEFAULT_ORBIT_SETTINGS;
    const differences: MissionDifference[] = [];
    const sentWaypoints = withSpeeds(sent);
    const keptWaypoints = withSpeeds(kept);
    sentWaypoints.forEach((wanted, index) => {
        const got = keptWaypoints[index];
        const waypoint = options.waypoints?.[index] ?? index;
        if (got?.item.command !== wanted.item.command) {
            differences.push({ waypoint, kind: "missing" });
            return;
        }
        const positional = isPositionalItem(wanted.item.command);
        if (positional && (got.item.x !== wanted.item.x || got.item.y !== wanted.item.y)) {
            differences.push({ waypoint, kind: "position" });
        }
        const hasAltitude = positional || wanted.item.command === MAV_CMD.NAV_CONTINUE_AND_CHANGE_ALT;
        if (hasAltitude && Math.abs(got.item.z - wanted.item.z) > ALTITUDE_TOLERANCE_M) {
            differences.push({ waypoint, kind: "altitude" });
        }
        if (positional && Math.abs(got.speed - wanted.speed) > 0.01) {
            differences.push({ waypoint, kind: "speed" });
        }
        if (
            options.passRadiusKept &&
            wanted.item.command === MAV_CMD.NAV_WAYPOINT &&
            wanted.item.param3 > 0 !== got.item.param3 > 0
        ) {
            differences.push({ waypoint, kind: "flyover" });
        }
        const wantedDuration = durationDs(wanted, orbit);
        const keptDuration = durationDs(got, orbit);
        if (
            wantedDuration !== null &&
            keptDuration !== null &&
            Math.abs(keptDuration - wantedDuration) > DURATION_TOLERANCE_DS
        ) {
            differences.push({ waypoint, kind: "duration" });
        }
    });
    for (let index = sentWaypoints.length; index < keptWaypoints.length; index++) {
        differences.push({ waypoint: index, kind: "extra" });
    }
    return differences;
}

/**
 * How long an item holds, in deciseconds, or null for an item without a duration. An orbit's turns
 * convert at the speed in effect for it, as the firmware converts them.
 */
function durationDs(entry: { item: MissionItem; speed: number }, orbit: OrbitSettings): number | null {
    switch (entry.item.command) {
        case MAV_CMD.NAV_LOITER_TURNS:
            return entry.item.param1 * orbitPeriodDs(Math.round(entry.speed * 100), orbit);
        case MAV_CMD.NAV_WAYPOINT:
        case MAV_CMD.NAV_LOITER_TIME:
        case MAV_CMD.NAV_DELAY:
            return entry.item.param1 * 10;
        default:
            return null;
    }
}

/** The speed in effect after a DO_CHANGE_SPEED: -2 returns to the default (0), -1 and other negatives keep it. */
function speedAfterChange(param2: number, speed: number): number {
    if (param2 === -2) {
        return 0;
    }
    return param2 >= 0 ? param2 : speed;
}

/** The waypoint items of a mission, each with the ground speed in effect for it (0 for the default). */
function withSpeeds(items: readonly MissionItem[]): { item: MissionItem; speed: number }[] {
    let speed = 0;
    const result: { item: MissionItem; speed: number }[] = [];
    for (const it of items) {
        if (it.command === MAV_CMD.DO_CHANGE_SPEED) {
            speed = speedAfterChange(it.param2, speed);
            continue;
        }
        result.push({ item: it, speed });
    }
    return result;
}
