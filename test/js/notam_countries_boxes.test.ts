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

import { beforeEach, describe, expect, it, vi } from "vitest";

// Record the boxes queried, so the box geometry can be checked without real border data.
const boxes: number[][] = [];
// A made-up country "XX" at longitude 180°, near the north pole: found only by a box covering 180°.
vi.mock("@rapideditor/country-coder", () => ({
    featuresContaining: (box: number[]) => {
        boxes.push(box);
        const [west, south, east, north] = box;
        const covers = west <= 180 && east >= 180 && south <= 89.98 && north >= 89.98;
        return covers ? [{ properties: { level: "country", iso1A2: "XX" } }] : [];
    },
}));

const { countriesNear } = await import("../../src/js/notam/countries");

describe("countriesNear search boxes", () => {
    beforeEach(() => {
        boxes.length = 0;
    });

    it("uses every longitude when the circle reaches a pole, and keeps what it finds there", async () => {
        expect(await countriesNear(89.95, 0, 50_000)).toEqual(["XX"]);
        expect(boxes).toEqual([[-180, expect.any(Number), 180, 90]]);
    });

    it("is wide enough just short of a pole", async () => {
        // (89.99, 1) is only ~19 m from (89.99, 0), so the box must span far more than ±1°.
        await countriesNear(89.99, 0, 500);
        const [west, , east] = boxes[0];
        expect(west).toBeLessThanOrEqual(-45);
        expect(east).toBeGreaterThanOrEqual(45);
    });

    it("sizes the box at the circle's poleward edge", async () => {
        // At 88° N with 100 km, the circle spans ~47° of longitude at its northern edge (88.9° N).
        await countriesNear(88, 0, 100_000);
        expect(boxes).toHaveLength(1);
        const [west, , east] = boxes[0];
        expect(east).toBeGreaterThan(40);
        expect(west).toBeLessThan(-40);
    });

    it("splits a box that crosses ±180°", async () => {
        await countriesNear(-29.3, 179.9, 195_000);
        expect(boxes).toHaveLength(2);
        expect(boxes[0][2]).toBe(180);
        expect(boxes[1][0]).toBe(-180);
        expect(boxes[1][2]).toBeLessThan(-177);
    });
});
