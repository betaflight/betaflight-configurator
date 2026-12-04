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
    buildQuery,
    distanceTo,
    fetchObstacleElements,
    formatVoltage,
    parseMeters,
    parseObstacles,
    type OverpassElement,
} from "../../src/js/obstacles/overpass";

const LAT = 52.5;
const LON = 5.5;
// Metres per degree at this latitude.
const M_PER_DEG_LAT = 111_320;
const M_PER_DEG_LON = 111_320 * Math.cos((LAT * Math.PI) / 180);

/** A point `north` and `east` metres from the search location. */
function offset(north: number, east: number) {
    return { lat: LAT + north / M_PER_DEG_LAT, lon: LON + east / M_PER_DEG_LON };
}

function node(id: number, north: number, east: number, tags: Record<string, string>): OverpassElement {
    return { type: "node", id, ...offset(north, east), tags };
}

function way(id: number, points: ([number, number] | null)[], tags: Record<string, string>): OverpassElement {
    return { type: "way", id, geometry: points.map((p) => (p ? offset(p[0], p[1]) : null)), tags };
}

describe("buildQuery", () => {
    const query = buildQuery(LAT, LON, 500);

    it("searches around the location", () => {
        expect(query).toContain("(around:500,52.50000,5.50000)");
        expect(query).toMatch(/^\[out:json\]\[timeout:25\];/);
    });

    it("asks for every obstacle kind", () => {
        expect(query).toContain('way["power"~"^(line|minor_line)$"]');
        expect(query).toContain('nw["power"="generator"]["generator:source"="wind"]');
        expect(query).toContain('nw["man_made"~"^(mast|tower)$"]');
        expect(query).toMatch(/way\["aerialway"~"\^\(cable_car\|gondola/);
    });

    it("returns whole ways, without clipping their geometry", () => {
        expect(query).toMatch(/\nout tags geom;$/);
    });
});

describe("distanceTo", () => {
    it("measures to a node", () => {
        expect(distanceTo(node(1, 300, 400, {}), LAT, LON)).toBeCloseTo(500, 0);
    });

    it("measures to the nearest point of a line, not its nearest vertex", () => {
        // A line running east-west 100 m north, with vertices 1 km either side.
        const line = way(
            1,
            [
                [100, -1000],
                [100, 1000],
            ],
            {},
        );
        expect(distanceTo(line, LAT, LON)).toBeCloseTo(100, 0);
    });

    it("measures a long span whose ends are both far outside the search radius", () => {
        // One span from 5 km south-west to 5 km north-east, passing 200 m from the location.
        const line = way(
            1,
            [
                [-5000 + 141.42, -5000 - 141.42],
                [5000 + 141.42, 5000 - 141.42],
            ],
            { power: "minor_line" },
        );
        expect(distanceTo(line, LAT, LON)).toBeCloseTo(200, 0);
        expect(parseObstacles([line], LAT, LON, 500).map((o) => o.id)).toEqual(["way/1"]);
    });

    it("does not join points on either side of a missing position", () => {
        const line = way(1, [[100, -1000], null, [100, 1000]], {});
        expect(distanceTo(line, LAT, LON)).toBeCloseTo(Math.hypot(100, 1000), 0);
    });

    it("returns null without coordinates", () => {
        expect(distanceTo({ type: "way", id: 1 }, LAT, LON)).toBeNull();
        expect(distanceTo({ type: "relation", id: 1 }, LAT, LON)).toBeNull();
    });
});

describe("distanceTo across the ±180° meridian", () => {
    // Taveuni, Fiji, straddles 180°. Launch just west of it.
    const lat = -16.8;
    const lon = 179.999;
    const mPerDegLon = 111_320 * Math.cos((lat * Math.PI) / 180);

    it("measures an ordinary nearby node on the same side (control)", () => {
        const mast: OverpassElement = { type: "node", id: 1, lat, lon: 179.997, tags: { man_made: "mast" } };
        expect(distanceTo(mast, lat, lon)).toBeCloseTo(0.002 * mPerDegLon, 0);
    });

    it("measures a node just across the seam as nearby", () => {
        const mast: OverpassElement = { type: "node", id: 1, lat, lon: -179.999, tags: { man_made: "mast" } };
        expect(distanceTo(mast, lat, lon)).toBeCloseTo(0.002 * mPerDegLon, 0);
        expect(parseObstacles([mast], lat, lon, 500).map((o) => o.id)).toEqual(["node/1"]);
    });

    it("measures a long way crossing the seam to its nearest point", () => {
        // A power line 100 m north, with vertices about 5 km either side of the seam.
        const north = lat + 100 / 111_320;
        const line: OverpassElement = {
            type: "way",
            id: 2,
            geometry: [
                { lat: north, lon: 179.95 },
                { lat: north, lon: -179.95 },
            ],
            tags: { power: "line" },
        };
        expect(distanceTo(line, lat, lon)).toBeCloseTo(100, 0);
        expect(parseObstacles([line], lat, lon, 500).map((o) => o.id)).toEqual(["way/2"]);
    });
});

describe("parseMeters", () => {
    it.each([
        ["120", 120],
        ["120 m", 120],
        ["45.5m", 45.5],
        ["100 ft", 30.48],
        ["100'", 30.48],
        [" 120 m ", 120],
    ])("parses %s", (value, meters) => {
        expect(parseMeters(value)).toBeCloseTo(meters, 5);
    });

    it("rejects missing or unparseable values", () => {
        expect(parseMeters(undefined)).toBeNull();
        expect(parseMeters("tall")).toBeNull();
        expect(parseMeters("10;20")).toBeNull();
    });

    it("rejects a long run of spaces quickly", () => {
        const start = performance.now();
        expect(parseMeters(`1${" ".repeat(50_000)}x`)).toBeNull();
        expect(performance.now() - start).toBeLessThan(100);
    });
});

describe("parseObstacles", () => {
    const elements = [
        way(
            1,
            [
                [300, -1000],
                [300, 1000],
            ],
            { power: "line", voltage: "110000;380000", name: "Lelystad-Diemen" },
        ),
        node(2, 50, 0, { power: "generator", "generator:source": "wind", height: "120" }),
        node(3, 0, 200, { man_made: "mast", height: "80 m" }),
        way(
            4,
            [
                [-150, -50],
                [-150, 50],
            ],
            { aerialway: "chair_lift" },
        ),
        node(5, 0, 900, { man_made: "tower" }),
        node(6, 10, 10, { man_made: "water_well" }),
    ];
    const obstacles = parseObstacles(elements, LAT, LON, 500);

    it("classifies, keeps those within the radius, nearest first", () => {
        expect(obstacles.map((o) => [o.id, o.kind])).toEqual([
            ["node/2", "windTurbine"],
            ["way/4", "aerialway"],
            ["node/3", "mast"],
            ["way/1", "powerLine"],
        ]);
    });

    it("reads distance, height, name and the highest voltage", () => {
        const line = obstacles.find((o) => o.id === "way/1")!;
        expect(line.distance).toBeCloseTo(300, 0);
        expect(line.voltage).toBe(380000);
        expect(line.name).toBe("Lelystad-Diemen");
        expect(obstacles.find((o) => o.id === "node/2")!.height).toBe(120);
        expect(obstacles.find((o) => o.id === "node/3")!.height).toBe(80);
        expect(obstacles.find((o) => o.id === "node/3")!.voltage).toBeNull();
    });
});

describe("fetchObstacleElements", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("posts the query as a form and returns the elements", async () => {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({ elements: [node(1, 50, 0, { man_made: "mast" })] }),
        });
        vi.stubGlobal("fetch", fetchMock);

        const elements = await fetchObstacleElements(LAT, LON);

        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe("https://overpass-api.de/api/interpreter");
        expect(init.method).toBe("POST");
        expect(init.body).toBeInstanceOf(URLSearchParams);
        expect(init.body.get("data")).toBe(buildQuery(LAT, LON, 500));
        expect(elements.map((e) => `${e.type}/${e.id}`)).toEqual(["node/1"]);
    });

    it.each([429, 502, 504])("reports a busy server on HTTP %i", async (status) => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status }));
        await expect(fetchObstacleElements(LAT, LON)).rejects.toThrow(/busy/);
    });

    it("reports other HTTP errors with the status", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 400 }));
        await expect(fetchObstacleElements(LAT, LON)).rejects.toThrow("400");
    });

    function stubJson(body: unknown) {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body }));
    }

    it("rejects a runtime error reported with HTTP 200", async () => {
        stubJson({
            elements: [],
            remark: 'runtime error: Query timed out in "query" at line 3 after 26 seconds.',
        });
        await expect(fetchObstacleElements(LAT, LON)).rejects.toThrow(/did not complete/);
    });

    it("rejects an out-of-memory remark even with partial elements", async () => {
        stubJson({ elements: [node(1, 50, 0, { man_made: "mast" })], remark: "runtime error: out of memory" });
        await expect(fetchObstacleElements(LAT, LON)).rejects.toThrow(/did not complete/);
    });

    it("rejects a response without an elements array", async () => {
        stubJson({ version: 0.6 });
        await expect(fetchObstacleElements(LAT, LON)).rejects.toThrow(/Unexpected response/);
    });

    it("accepts a genuine empty result", async () => {
        stubJson({ elements: [] });
        await expect(fetchObstacleElements(LAT, LON)).resolves.toEqual([]);
    });

    it("times out when the response body stalls", async () => {
        vi.useFakeTimers();
        try {
            vi.stubGlobal(
                "fetch",
                vi.fn((_url: string, init: RequestInit) =>
                    Promise.resolve({
                        ok: true,
                        status: 200,
                        json: () =>
                            new Promise((_resolve, reject) => {
                                init.signal?.addEventListener("abort", () =>
                                    reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
                                );
                            }),
                    }),
                ),
            );
            const result = expect(fetchObstacleElements(LAT, LON)).rejects.toThrow("timed out");
            await vi.advanceTimersByTimeAsync(30_000);
            await result;
        } finally {
            vi.useRealTimers();
        }
    });
});

describe("formatVoltage", () => {
    it.each([
        [400, "400 V"],
        [999, "999 V"],
        [1500, "1.5 kV"],
        [10000, "10 kV"],
        [380000, "380 kV"],
    ])("formats %i V as %s", (volts, text) => {
        expect(formatVoltage(volts)).toBe(text);
    });
});
