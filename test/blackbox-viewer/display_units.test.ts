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

import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { reactive } from "vue";
import {
    chartUnitsFor,
    currentChartUnits,
    isChartUnits,
    rescaleGraphBounds,
    type ChartUnits,
} from "../../src/blackbox-viewer/display_units";
import type { GraphPanelConfig } from "../../src/blackbox-viewer/graph_config";
import { useSettingsStore } from "../../src/blackbox-viewer/stores/settings";
import { useDisplayUnits } from "../../src/composables/useDisplayUnits";

const MS_M: ChartUnits = { speedUnits: 1, altitudeUnits: 1 };
const KMH_M: ChartUnits = { speedUnits: 2, altitudeUnits: 1 };
const MPH_FT: ChartUnits = { speedUnits: 3, altitudeUnits: 2 };

function config(): GraphPanelConfig[] {
    return [
        {
            label: "GPS",
            fields: [
                { name: "GPS_speed", curve: { MinMax: { min: 0, max: 10 } }, default: { MinMax: { min: 0, max: 20 } } },
                { name: "baroAlt", curve: { MinMax: { min: -10, max: 100 } } },
                { name: "GPS_altitude", curve: {} },
                { name: "gyroADC[0]", curve: { MinMax: { min: -500, max: 500 } } },
            ],
        },
    ];
}

describe("chart units", () => {
    beforeEach(() => {
        localStorage.clear();
        setActivePinia(createPinia());
    });

    it("follow the app-wide display units, with the viewer's m/s switch over speed", () => {
        expect(chartUnitsFor("metric", false)).toEqual(KMH_M);
        expect(chartUnitsFor("british", false)).toEqual({ speedUnits: 3, altitudeUnits: 1 });
        expect(chartUnitsFor("imperial", false)).toEqual(MPH_FT);
        expect(chartUnitsFor("imperial", true)).toEqual({ speedUnits: 1, altitudeUnits: 2 });

        useDisplayUnits().setUnitSystem("metric");
        useSettingsStore().userSettings.speedInMetersPerSecond = true;
        expect(currentChartUnits()).toEqual(MS_M);
    });

    it("only trusts a well-formed stored value", () => {
        expect(isChartUnits(KMH_M)).toBe(true);
        expect(isChartUnits(null)).toBe(false);
        expect(isChartUnits({ speedUnits: 4, altitudeUnits: 1 })).toBe(false);
        expect(isChartUnits({ speedUnits: 1 })).toBe(false);
    });
});

describe("rescaleGraphBounds", () => {
    it("keeps the raw range of the speed and altitude bounds when the units change", () => {
        const graphs = config();

        rescaleGraphBounds([graphs], MS_M, MPH_FT);

        const [speed, baro, gpsAlt, gyro] = graphs[0].fields;
        expect(speed.curve!.MinMax!.max).toBeCloseTo(22.369, 9);
        expect(speed.default!.MinMax!.max).toBeCloseTo(44.738, 9);
        expect(baro.curve!.MinMax).toEqual({ min: -32.8, max: 328 });
        expect(gpsAlt.curve!.MinMax).toBeUndefined();
        expect(gyro.curve!.MinMax).toEqual({ min: -500, max: 500 });

        rescaleGraphBounds([graphs], MPH_FT, MS_M);
        expect(speed.curve!.MinMax!.max).toBeCloseTo(10, 9);
        expect(baro.curve!.MinMax!.max).toBeCloseTo(100, 9);
    });

    it("converts a range shared between configs once, also through a reactive proxy", () => {
        const saved = config();
        const active = reactive(saved);
        const copy = [
            { ...saved[0], fields: saved[0].fields.map((field) => ({ ...field, curve: { ...field.curve } })) },
        ];

        rescaleGraphBounds([saved, active, copy, null, undefined], MS_M, KMH_M);

        expect(saved[0].fields[0].curve!.MinMax!.max).toBeCloseTo(36, 9);
    });
});
