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
import { geometryContains, geometryDistance } from "../../src/js/notam/geometry";

// A 1x1 degree square around (lat 52.5, lon 5.5) with a 0.2 degree hole in the middle.
const outer = [
    [5, 52],
    [6, 52],
    [6, 53],
    [5, 53],
    [5, 52],
];
const hole = [
    [5.4, 52.4],
    [5.6, 52.4],
    [5.6, 52.6],
    [5.4, 52.6],
    [5.4, 52.4],
];

describe("geometryContains", () => {
    it("finds a point inside a polygon", () => {
        expect(geometryContains({ type: "Polygon", coordinates: [outer] }, 52.2, 5.2)).toBe(true);
    });

    it("rejects a point outside a polygon", () => {
        expect(geometryContains({ type: "Polygon", coordinates: [outer] }, 51.9, 5.5)).toBe(false);
        expect(geometryContains({ type: "Polygon", coordinates: [outer] }, 52.5, 6.1)).toBe(false);
    });

    it("gives the same answer for an unclosed ring, which it joins last to first", () => {
        const unclosed = { type: "Polygon", coordinates: [outer.slice(0, -1)] };
        const closed = { type: "Polygon", coordinates: [outer] };
        for (const [lat, lon] of [
            [52.2, 5.2],
            [51.9, 5.5],
            [52.5, 6.1],
            [52.99, 5.01],
        ]) {
            expect(geometryContains(unclosed, lat, lon)).toBe(geometryContains(closed, lat, lon));
        }
        expect(geometryContains(unclosed, 52.2, 5.2)).toBe(true);
    });

    it("uses GeoJSON longitude, latitude order", () => {
        const tall = [
            [5, 50],
            [5.1, 50],
            [5.1, 60],
            [5, 60],
            [5, 50],
        ];
        expect(geometryContains({ type: "Polygon", coordinates: [tall] }, 55, 5.05)).toBe(true);
        expect(geometryContains({ type: "Polygon", coordinates: [tall] }, 5.05, 55)).toBe(false);
    });

    it("excludes holes", () => {
        const geometry = { type: "Polygon", coordinates: [outer, hole] };
        expect(geometryContains(geometry, 52.5, 5.5)).toBe(false);
        expect(geometryContains(geometry, 52.2, 5.2)).toBe(true);
    });

    it("checks every polygon of a MultiPolygon", () => {
        const shifted = outer.map(([lon, lat]) => [lon + 10, lat]);
        const geometry = { type: "MultiPolygon", coordinates: [[outer], [shifted]] };
        expect(geometryContains(geometry, 52.5, 15.5)).toBe(true);
        expect(geometryContains(geometry, 52.5, 10)).toBe(false);
    });

    it("returns null when there is no area geometry", () => {
        expect(geometryContains(undefined, 52.5, 5.5)).toBeNull();
        expect(geometryContains({ type: "Point", coordinates: [5.5, 52.5] }, 52.5, 5.5)).toBeNull();
        expect(geometryContains({ type: "Polygon" }, 52.5, 5.5)).toBeNull();
    });

    it.each([
        ["a null ring", { type: "Polygon", coordinates: [null] }],
        ["an empty polygon", { type: "Polygon", coordinates: [] }],
        ["a ring with too few points", { type: "Polygon", coordinates: [outer.slice(0, 3)] }],
        ["a non-numeric position", { type: "Polygon", coordinates: [[...outer.slice(0, 4), ["5", 52]]] }],
        ["a NaN coordinate", { type: "Polygon", coordinates: [[[Number.NaN, 52], ...outer.slice(1)]] }],
        ["a malformed polygon in a MultiPolygon", { type: "MultiPolygon", coordinates: [[outer], [null]] }],
        ["an empty MultiPolygon", { type: "MultiPolygon", coordinates: [] }],
    ])("returns null for %s instead of throwing", (_name, geometry) => {
        expect(geometryContains(geometry, 52.5, 5.5)).toBeNull();
    });
});

describe("geometryDistance", () => {
    const square = { type: "Polygon", coordinates: [outer] };
    // Metres per degree of longitude at 52.5 N.
    const mPerDegLon = 111_320 * Math.cos((52.5 * Math.PI) / 180);

    it("is 0 inside the area", () => {
        expect(geometryDistance(square, 52.2, 5.2)).toBe(0);
    });

    it("measures to the nearest edge from outside, including from inside a hole", () => {
        expect(geometryDistance(square, 52.5, 6.1)).toBeCloseTo(0.1 * mPerDegLon, -1);
        expect(geometryDistance(square, 51.9, 5.5)).toBeCloseTo(0.1 * 111_320, -1);
        const withHole = { type: "Polygon", coordinates: [outer, hole] };
        // The hole is 0.2 degrees wide, so its nearest edge is 0.1 degree of longitude away.
        expect(geometryDistance(withHole, 52.5, 5.5)).toBeCloseTo(0.1 * mPerDegLon, -1);
    });

    it("measures the closing edge of an unclosed ring", () => {
        // Without the closing edge (5,53)-(5,52), the nearest edge would be 1 degree further away.
        const unclosed = { type: "Polygon", coordinates: [outer.slice(0, -1)] };
        expect(geometryDistance(unclosed, 52.5, 4.9)).toBeCloseTo(0.1 * mPerDegLon, -1);
    });

    it("returns null without area geometry", () => {
        expect(geometryDistance(undefined, 52.5, 5.5)).toBeNull();
        expect(geometryDistance({ type: "Point", coordinates: [5, 52] }, 52.5, 5.5)).toBeNull();
    });
});

describe("antimeridian", () => {
    // A box just east of 180° (at negative longitudes), and one that crosses it.
    const eastOf180 = {
        type: "Polygon",
        coordinates: [
            [
                [-179.95, -16.1],
                [-179.85, -16.1],
                [-179.85, -15.9],
                [-179.95, -15.9],
                [-179.95, -16.1],
            ],
        ],
    };
    const across180 = {
        type: "Polygon",
        coordinates: [
            [
                [179.9, -16.1],
                [-179.9, -16.1],
                [-179.9, -15.9],
                [179.9, -15.9],
                [179.9, -16.1],
            ],
        ],
    };

    it("measures to a polygon on the other side", () => {
        // 0.06 degree of longitude at 16 S is about 6.4 km.
        expect(geometryDistance(eastOf180, -16, 179.99)).toBeCloseTo(6_420, -2);
    });

    it("doesn't join far-apart vertices through the point", () => {
        // From longitude 0.1, eastOf180 is half the world away.
        expect(geometryContains(eastOf180, -16, 0.1)).toBe(false);
        expect(geometryDistance(eastOf180, -16, 0.1)).toBeGreaterThan(10_000_000);
        // A square around longitude 0, seen from 180°.
        const square = {
            type: "Polygon",
            coordinates: [
                [
                    [-1, -1],
                    [1, -1],
                    [1, 1],
                    [-1, 1],
                    [-1, -1],
                ],
            ],
        };
        expect(geometryContains(square, 0, 180)).toBe(false);
        expect(geometryDistance(square, 1.01, 180)).toBeGreaterThan(10_000_000);
        expect(geometryContains(square, 0, 0)).toBe(true);
    });

    it("finds a point inside a polygon that crosses it, from either side", () => {
        expect(geometryContains(across180, -16, 179.95)).toBe(true);
        expect(geometryContains(across180, -16, -179.95)).toBe(true);
        expect(geometryContains(across180, -16, 179.8)).toBe(false);
        expect(geometryDistance(across180, -16, 179.95)).toBe(0);
    });
});
