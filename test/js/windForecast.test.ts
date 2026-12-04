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

import { describe, expect, it } from "vitest";
import { currentHourPosition, markerLabelLayout, timeAxisMajorTicks } from "../../src/js/utils/windForecast";

describe("currentHourPosition", () => {
    const times = ["2026-07-01T13:00", "2026-07-01T14:00", "2026-07-01T15:00"];

    it("finds the current local hour and the fraction elapsed", () => {
        // 12:45 UTC is 14:45 in Berlin (CEST)
        expect(currentHourPosition(times, Date.UTC(2026, 6, 1, 12, 45), "Europe/Berlin")).toEqual({
            index: 1,
            fraction: 0.75,
        });
    });

    it("returns null when now is outside the forecast", () => {
        expect(currentHourPosition(times, Date.UTC(2026, 6, 1, 20), "Europe/Berlin")).toBeNull();
    });

    it("tells the two 02:00 hours apart when daylight saving ends", () => {
        // Berlin falls back from 03:00 CEST to 02:00 CET on 25 October 2026, so 02:00 occurs twice
        const fallBack = ["2026-10-25T01:00", "2026-10-25T02:00", "2026-10-25T02:00", "2026-10-25T03:00"];
        expect(currentHourPosition(fallBack, Date.UTC(2026, 9, 25, 0, 30), "Europe/Berlin")?.index).toBe(1);
        expect(currentHourPosition(fallBack, Date.UTC(2026, 9, 25, 1, 30), "Europe/Berlin")?.index).toBe(2);
    });
});

describe("timeAxisMajorTicks", () => {
    const labelled = (ticks: boolean[]) => ticks.flatMap((major, i) => (major ? [i] : []));

    it.each([13, 14].flatMap((count) => [200, 280, 600, 1200].map((width) => [count, width])))(
        "labels the ends and keeps labels apart for %i hours on a %ipx axis",
        (count, width) => {
            const labelWidth = 30;
            const hourWidth = width / (count - 1);
            const indices = labelled(timeAxisMajorTicks(count, width, labelWidth));

            expect(indices[0]).toBe(0);
            expect(indices.at(-1)).toBe(count - 1);
            for (let i = 1; i < indices.length; i++) {
                expect((indices[i] - indices[i - 1]) * hourWidth).toBeGreaterThanOrEqual(1.5 * labelWidth);
            }
        },
    );
});

describe("markerLabelLayout", () => {
    const time = (px: number) => ({ px, width: 40 });
    const now = (px: number) => ({ px, width: 24 });

    it("centres labels that fit and leaves them in one row when far apart", () => {
        expect(markerLabelLayout(600, time(300), now(100))).toEqual({
            cursor: "center",
            now: "center",
            nowLowered: false,
        });
    });

    it("hangs a label inward at the axis edges", () => {
        expect(markerLabelLayout(600, time(5), now(595))).toEqual({ cursor: "start", now: "end", nowLowered: false });
    });

    it("lowers Now when the labels would touch, even when the markers are well apart as a percentage", () => {
        // 272px axis, cursor on the first hour and Now at 9.5% (26px): 40px of time label runs under Now
        expect(markerLabelLayout(272, time(0), now(26)).nowLowered).toBe(true);
    });

    it("keeps Now in the same row once the labels clear each other", () => {
        expect(markerLabelLayout(272, time(0), now(60)).nowLowered).toBe(false);
    });

    it("accounts for edge alignment when both markers are near the end", () => {
        expect(markerLabelLayout(272, time(272), now(250)).nowLowered).toBe(true);
    });

    it("has nothing to lower without a Now marker", () => {
        expect(markerLabelLayout(272, time(100), null)).toEqual({ cursor: "center", now: null, nowLowered: false });
    });
});
