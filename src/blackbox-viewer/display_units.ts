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

import { useDisplayUnits, type DisplayUnitSystem } from "../composables/useDisplayUnits";
import { useSettingsStore } from "./stores/settings";
import type { GraphPanelConfig } from "./graph_config";
import { toRaw } from "vue";

/** How the viewer shows GPS speed: 1 m/s, 2 km/h, 3 mph. */
export type SpeedUnits = 1 | 2 | 3;
/** How the viewer shows altitude, and distance: 1 metres, 2 feet. */
export type AltitudeUnits = 1 | 2;

/** The units speed, altitude and distance are charted and shown in; graph bounds are stored in them. */
export interface ChartUnits {
    speedUnits: SpeedUnits;
    altitudeUnits: AltitudeUnits;
    /**
     * GPS distances (Home distance, Cartesian coordinates). Shown in the altitude's unit, but recorded
     * apart: older versions always charted them in metres, whatever altitude unit was chosen.
     */
    distanceUnits: AltitudeUnits;
}

/** The units every version before the app-wide display units charted in, unless the user chose others. */
export const LEGACY_CHART_UNITS: ChartUnits = { speedUnits: 1, altitudeUnits: 1, distanceUnits: 1 };

/** m/s times this: 3.6 for km/h, 2.2369 for mph, 1 for m/s. */
export function speedFactor(speedUnits: number): number {
    switch (speedUnits) {
        case 2:
            return 3.6;
        case 3:
            return 2.2369;
        default:
            return 1;
    }
}

/** Metres times this: 3.28 for feet, 1 for metres. */
export function altitudeFactor(altitudeUnits: number): number {
    return altitudeUnits === 2 ? 3.28 : 1;
}

/**
 * Speed in the app-wide display units: km/h for metric, mph for imperial and british; altitude in feet
 * for imperial, else metres. The viewer's own "Speed in m/s" switch overrides the speed unit.
 */
export function chartUnitsFor(system: DisplayUnitSystem, speedInMetersPerSecond: boolean): ChartUnits {
    let speedUnits: SpeedUnits = 3;
    if (speedInMetersPerSecond) {
        speedUnits = 1;
    } else if (system === "metric") {
        speedUnits = 2;
    }
    const lengthUnits = system === "imperial" ? 2 : 1;
    return { speedUnits, altitudeUnits: lengthUnits, distanceUnits: lengthUnits };
}

export function currentChartUnits(): ChartUnits {
    return chartUnitsFor(
        useDisplayUnits().unitSystem.value,
        Boolean(useSettingsStore().userSettings.speedInMetersPerSecond),
    );
}

export function viewerSpeedUnits(): SpeedUnits {
    return currentChartUnits().speedUnits;
}

export function viewerAltitudeUnits(): AltitudeUnits {
    return currentChartUnits().altitudeUnits;
}

export function viewerDistanceUnits(): AltitudeUnits {
    return currentChartUnits().distanceUnits;
}

export function sameChartUnits(a: ChartUnits, b: ChartUnits): boolean {
    return a.speedUnits === b.speedUnits && a.altitudeUnits === b.altitudeUnits && a.distanceUnits === b.distanceUnits;
}

/**
 * A stored record as ChartUnits, or null if it is malformed and so not to be trusted. A record without
 * distanceUnits predates them, from when distances were always charted in metres.
 */
export function parseChartUnits(value: unknown): ChartUnits | null {
    const units = value as Partial<ChartUnits> | null;
    if (
        units == null ||
        ![1, 2, 3].includes(units.speedUnits as number) ||
        ![1, 2].includes(units.altitudeUnits as number) ||
        ![undefined, 1, 2].includes(units.distanceUnits)
    ) {
        return null;
    }
    return {
        speedUnits: units.speedUnits as SpeedUnits,
        altitudeUnits: units.altitudeUnits as AltitudeUnits,
        distanceUnits: units.distanceUnits ?? 1,
    };
}

/** What a field's chart value is multiplied by in the given units, for the fields whose unit is a preference. */
// A Map, not an object: a field named "constructor" must not find Object's.
const speed = (units: ChartUnits) => speedFactor(units.speedUnits);
const altitude = (units: ChartUnits) => altitudeFactor(units.altitudeUnits);
const distance = (units: ChartUnits) => altitudeFactor(units.distanceUnits);
const UNIT_FACTORS = new Map<string, (units: ChartUnits) => number>([
    ["GPS_speed", speed],
    ["baroAlt", altitude],
    ["GPS_altitude", altitude],
    ["gpsDistance", distance],
    ["gpsCartesianCoords[0]", distance],
    ["gpsCartesianCoords[1]", distance],
    ["gpsCartesianCoords[2]", distance],
]);

/**
 * Graph bounds are stored in chart units, and the grapher turns them back into raw values with the current
 * units. When those change, convert the stored bounds so they keep the raw range they stood for. Configs
 * share field objects (a saved workspace is the active config), so each range is converted only once.
 */
export function rescaleGraphBounds(
    configs: ReadonlyArray<GraphPanelConfig[] | null | undefined>,
    from: ChartUnits,
    to: ChartUnits,
): void {
    const seen = new WeakSet<object>();
    const rescale = (range: { min?: number; max?: number } | undefined, ratio: number) => {
        // The stores hold reactive proxies of the same objects; compare what is behind them.
        if (!range || seen.has(toRaw(range))) {
            return;
        }
        seen.add(toRaw(range));
        if (typeof range.min === "number") {
            range.min *= ratio;
        }
        if (typeof range.max === "number") {
            range.max *= ratio;
        }
    };
    for (const graphs of configs) {
        for (const graph of graphs ?? []) {
            for (const field of graph.fields ?? []) {
                const factor = UNIT_FACTORS.get(field.name);
                if (!factor) {
                    continue;
                }
                const ratio = factor(to) / factor(from);
                rescale(field.curve?.MinMax, ratio);
                rescale(field.default?.MinMax, ratio);
            }
        }
    }
}
