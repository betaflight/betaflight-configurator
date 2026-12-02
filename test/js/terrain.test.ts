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

import { afterEach, describe, expect, it, vi } from "vitest";
import {
    EYE_HEIGHT_M,
    TERRAIN_BEARINGS,
    TERRAIN_RADIUS_M,
    TERRAIN_RINGS,
    analyseTerrain,
    destination,
    fetchTerrain,
    sampleDistances,
    samplePoints,
    type TerrainProfile,
} from "../../src/js/terrain/terrain";

const LAUNCH = 100;

/** A profile with every ray flat at the launch elevation, except the given overrides. */
function profile(overrides: Record<number, number[]> = {}): TerrainProfile {
    const rays = Array.from(
        { length: TERRAIN_BEARINGS },
        (_, i) => overrides[i] ?? Array.from({ length: TERRAIN_RINGS }, () => LAUNCH),
    );
    return { launch: LAUNCH, distances: sampleDistances(), rays };
}

/** A ray at the launch elevation with one sample raised by `rise` metres. */
function rayWith(index: number, rise: number): number[] {
    return Array.from({ length: TERRAIN_RINGS }, (_, i) => (i === index ? LAUNCH + rise : LAUNCH));
}

describe("sampling", () => {
    it("spaces the samples evenly out to the radius", () => {
        const distances = sampleDistances();
        expect(distances).toHaveLength(TERRAIN_RINGS);
        expect(distances.at(-1)).toBe(TERRAIN_RADIUS_M);
        expect(distances[1] - distances[0]).toBeCloseTo(TERRAIN_RADIUS_M / TERRAIN_RINGS);
    });

    it("finds the point at a distance and bearing", () => {
        const [lat, lon] = destination(52, 5, 0, 1_000);
        expect(lat).toBeCloseTo(52 + 1_000 / 111_195, 5);
        expect(lon).toBeCloseTo(5, 8);
        const [, east] = destination(52, 5, 90, 1_000);
        expect((east - 5) * 111_195 * Math.cos((52 * Math.PI) / 180)).toBeCloseTo(1_000, 0);
    });

    it("wraps longitudes across the antimeridian", () => {
        const [, lon] = destination(0, 179.999, 90, 1_000);
        expect(lon).toBeLessThan(-179);
    });

    it("starts with the launch point, then each ray in turn", () => {
        const points = samplePoints(52, 5);
        expect(points).toHaveLength(1 + TERRAIN_BEARINGS * TERRAIN_RINGS);
        expect(points[0]).toEqual([52, 5]);
        // The first ray runs north, so its last sample is the farthest north.
        expect(points[TERRAIN_RINGS][0]).toBeGreaterThan(points[1][0]);
    });
});

describe("fetchTerrain", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    /** Elevation API stub: each point's elevation is its index in the whole request series. */
    function stubElevation() {
        let next = 0;
        const fetchMock = vi.fn(async (url: string) => {
            const count = new URL(url).searchParams.get("latitude")!.split(",").length;
            const elevation = Array.from({ length: count }, () => next++);
            return { ok: true, status: 200, json: async () => ({ elevation }) };
        });
        vi.stubGlobal("fetch", fetchMock);
        return fetchMock;
    }

    it("sends at most 100 points per request, one request at a time", async () => {
        const fetchMock = stubElevation();
        // Hold the first response back: the second request must not start until it arrives.
        let releaseFirst: () => void = () => {};
        const firstHeld = new Promise<void>((resolve) => (releaseFirst = resolve));
        const respond = fetchMock.getMockImplementation()!;
        fetchMock.mockImplementationOnce(async (url: string) => {
            await firstHeld;
            return respond(url);
        });

        const pending = fetchTerrain(52, 5);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(fetchMock).toHaveBeenCalledTimes(1);
        releaseFirst();
        const result = await pending;
        expect(fetchMock).toHaveBeenCalledTimes(2);

        const counts = fetchMock.mock.calls.map(
            ([url]) => new URL(url).searchParams.get("latitude")!.split(",").length,
        );
        expect(counts.every((count) => count <= 100)).toBe(true);
        expect(counts.reduce((a, b) => a + b, 0)).toBe(1 + TERRAIN_BEARINGS * TERRAIN_RINGS);

        expect(result.launch).toBe(0);
        expect(result.rays).toHaveLength(TERRAIN_BEARINGS);
        expect(result.rays[0]).toEqual(Array.from({ length: TERRAIN_RINGS }, (_, i) => 1 + i));
        expect(result.rays.at(-1)!.at(-1)).toBe(TERRAIN_BEARINGS * TERRAIN_RINGS);
    });

    it("rejects a response with missing or invalid elevations", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ elevation: [1, 2] }) }),
        );
        await expect(fetchTerrain(52, 5)).rejects.toThrow("Unexpected response");
    });

    it("reports an HTTP error", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 429 }));
        await expect(fetchTerrain(52, 5)).rejects.toThrow("Terrain request failed: 429");
    });
});

describe("analyseTerrain", () => {
    const distances = sampleDistances();

    it("sees every direction over flat ground", () => {
        const analysis = analyseTerrain(profile(), 120);
        expect(analysis.rays.every((ray) => !ray.blocked)).toBe(true);
        expect(analysis.rays[0].visibleRange).toBe(TERRAIN_RADIUS_M);
        expect(analysis.highest.highestRise).toBe(0);
        expect(analysis.minReturnAltitude).toBe(30);
    });

    it("loses sight behind a ridge, not in front of it", () => {
        // A 60 m ridge at the 3rd sample (500 m) on the east ray, flight height 120 m.
        const analysis = analyseTerrain(profile({ 4: rayWith(2, 60) }), 120);
        const east = analysis.rays[4];
        expect(east.bearing).toBe(90);
        expect(east.blocked).toBe(true);
        // The sight line to an aircraft at sample i passes the ridge at height
        // EYE + (120 - EYE) * 500 / d_i, which drops below 60 m once d_i > ~1000 m.
        const limit = (500 * (120 - EYE_HEIGHT_M)) / (60 - EYE_HEIGHT_M);
        const expected = distances.filter((d) => d <= limit).at(-1);
        expect(east.visibleRange).toBe(expected);
        expect(analysis.rays.filter((ray) => ray.blocked)).toHaveLength(1);
    });

    it("stops the range at terrain higher than the flight height", () => {
        const analysis = analyseTerrain(profile({ 8: rayWith(0, 150) }), 120);
        expect(analysis.rays[8].visibleRange).toBe(0);
        expect(analysis.highest).toMatchObject({ bearing: 180, highestRise: 150, highestDistance: distances[0] });
        expect(analysis.minReturnAltitude).toBe(180);
    });

    it("rounds the return altitude up to 10 m above the highest terrain plus margin", () => {
        expect(analyseTerrain(profile({ 2: rayWith(5, 41) }), 120).minReturnAltitude).toBe(80);
    });

    it("ignores terrain below the launch point for the return altitude", () => {
        const analysis = analyseTerrain(profile({ 0: rayWith(3, -50) }), 120);
        expect(analysis.minReturnAltitude).toBe(30);
    });
});
