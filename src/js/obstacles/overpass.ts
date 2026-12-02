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

/**
 * Ground obstacles near a location, from OpenStreetMap through the Overpass API.
 *
 * Endpoint:  https://overpass-api.de/api/interpreter (public instance, CORS enabled)
 * Policy:    https://wiki.openstreetmap.org/wiki/Overpass_API#Public_Overpass_API_instances
 *            No parallel requests; back off when the server is at capacity (429/502/504).
 * Licence:   OpenStreetMap data is ODbL; the UI must credit "© OpenStreetMap contributors".
 */

export type ObstacleKind = "powerLine" | "windTurbine" | "mast" | "aerialway";

export interface Obstacle {
    /** OSM element, e.g. "way/123" */
    id: string;
    kind: ObstacleKind;
    name: string | null;
    /** Distance from the search location to the nearest point of the obstacle, in metres. */
    distance: number;
    /** Height above ground in metres, when tagged. */
    height: number | null;
    /** Power line voltage in volts, when tagged. */
    voltage: number | null;
}

/** An Overpass JSON element, as returned by `out tags geom`. */
export interface OverpassElement {
    type: "node" | "way" | "relation";
    id: number;
    lat?: number;
    lon?: number;
    tags?: Record<string, string>;
    /** Way geometry. Overpass marks clipped or missing positions as null. */
    geometry?: ({ lat: number; lon: number } | null)[];
}

const BASE_URL = "https://overpass-api.de/api/interpreter";

/** Search radius around the launch point, in metres. */
export const OBSTACLE_RADIUS_M = 500;

const METERS_PER_DEGREE_LAT = 111_320;

// Aerial lifts that run high enough to hit; surface lifts (drag lifts, rope tows, ...) are left out.
const OVERHEAD_AERIALWAYS = "cable_car|gondola|mixed_lift|chair_lift|zip_line|goods";

/**
 * Build the Overpass QL query for obstacles within `radius` metres.
 *
 * Way geometry is not clipped: `around` matches a way by its segments, so a long span can cross the
 * search area with both ends far outside it. Clipping would leave it without a usable segment.
 */
export function buildQuery(lat: number, lon: number, radius: number): string {
    const around = `(around:${radius},${lat.toFixed(5)},${lon.toFixed(5)})`;
    return [
        "[out:json][timeout:25];",
        "(",
        `way["power"~"^(line|minor_line)$"]${around};`,
        `nw["power"="generator"]["generator:source"="wind"]${around};`,
        `nw["man_made"~"^(mast|tower)$"]${around};`,
        `way["aerialway"~"^(${OVERHEAD_AERIALWAYS})$"]${around};`,
        ");",
        "out tags geom;",
    ].join("\n");
}

/** Equirectangular projection to metres around a reference latitude; accurate over a few km. */
function project(lat: number, lon: number, refLat: number, refLon: number): [number, number] {
    const x = (lon - refLon) * METERS_PER_DEGREE_LAT * Math.cos((refLat * Math.PI) / 180);
    const y = (lat - refLat) * METERS_PER_DEGREE_LAT;
    return [x, y];
}

/** Distance from the origin to the segment a-b, in the projected plane. */
function distanceToSegment([ax, ay]: [number, number], [bx, by]: [number, number]): number {
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / lengthSquared));
    return Math.hypot(ax + t * dx, ay + t * dy);
}

/**
 * Distance in metres from (lat, lon) to the nearest point of an element.
 * @returns null when the element has no usable coordinates.
 */
export function distanceTo(element: OverpassElement, lat: number, lon: number): number | null {
    if (element.lat !== undefined && element.lon !== undefined) {
        return Math.hypot(...project(element.lat, element.lon, lat, lon));
    }
    let best: number | null = null;
    let previous: [number, number] | null = null;
    for (const point of element.geometry ?? []) {
        if (!point) {
            // Missing position: don't join the points on either side.
            previous = null;
            continue;
        }
        const current = project(point.lat, point.lon, lat, lon);
        const distance = previous ? distanceToSegment(previous, current) : Math.hypot(...current);
        best = best === null ? distance : Math.min(best, distance);
        previous = current;
    }
    return best;
}

/** Parse an OSM length such as "120", "120 m" or "394'". */
export function parseMeters(value: string | undefined): number | null {
    if (!value) {
        return null;
    }
    // Trimmed first, so the pattern has a single run of spaces and can't backtrack heavily.
    const match = /^(\d+(?:\.\d+)?)\s*(m|ft|')?$/.exec(value.trim());
    if (!match) {
        return null;
    }
    const number = Number(match[1]);
    return match[2] === "ft" || match[2] === "'" ? number * 0.3048 : number;
}

/** The highest voltage of a power line; OSM separates multiple circuits with ";". */
function parseVoltage(value: string | undefined): number | null {
    const voltages = (value ?? "")
        .split(";")
        .map(Number)
        .filter((v) => Number.isFinite(v) && v > 0);
    return voltages.length > 0 ? Math.max(...voltages) : null;
}

function classify(tags: Record<string, string>): ObstacleKind | null {
    if (tags.power === "line" || tags.power === "minor_line") {
        return "powerLine";
    }
    if (tags.power === "generator" && tags["generator:source"] === "wind") {
        return "windTurbine";
    }
    if (tags.man_made === "mast" || tags.man_made === "tower") {
        return "mast";
    }
    if (tags.aerialway) {
        return "aerialway";
    }
    return null;
}

/**
 * Turn Overpass elements into obstacles within `radius` metres, nearest first.
 */
export function parseObstacles(elements: OverpassElement[], lat: number, lon: number, radius: number): Obstacle[] {
    const obstacles: Obstacle[] = [];
    for (const element of elements) {
        const tags = element.tags ?? {};
        const kind = classify(tags);
        const distance = distanceTo(element, lat, lon);
        if (!kind || distance === null || distance > radius) {
            continue;
        }
        obstacles.push({
            id: `${element.type}/${element.id}`,
            kind,
            name: tags.name ?? tags.ref ?? null,
            distance,
            height: parseMeters(tags.height),
            voltage: kind === "powerLine" ? parseVoltage(tags.voltage) : null,
        });
    }
    return obstacles.sort((a, b) => a.distance - b.distance);
}

/** Format a voltage: volts below 1 kV, otherwise kilovolts with at most one decimal. */
export function formatVoltage(volts: number): string {
    return volts < 1000 ? `${Math.round(volts)} V` : `${Number((volts / 1000).toFixed(1))} kV`;
}

/**
 * Overpass reports query failures (timeouts, memory limits) in `remark` with HTTP 200 and an
 * empty or partial result, which must not be read as "no obstacles".
 */
const RUNTIME_ERROR = /runtime error|timed out|out of memory/i;

/**
 * Fetch the OpenStreetMap elements for obstacles within `radius` metres of a location. They are
 * returned raw, so distances can be measured from a slightly different point later; see
 * `parseObstacles`.
 */
export async function fetchObstacleElements(
    lat: number,
    lon: number,
    radius = OBSTACLE_RADIUS_M,
): Promise<OverpassElement[]> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30_000);
    let data;
    // The timeout also covers reading the body, which can stall after the headers arrive.
    try {
        // A form-encoded POST is a simple CORS request, so no preflight is sent.
        const response = await fetch(BASE_URL, {
            method: "POST",
            body: new URLSearchParams({ data: buildQuery(lat, lon, radius) }),
            signal: controller.signal,
        });
        if (response.status === 429 || response.status === 502 || response.status === 504) {
            throw new Error("The OpenStreetMap obstacle server is busy, try again in a minute");
        }
        if (!response.ok) {
            throw new Error(`OpenStreetMap obstacle request failed: ${response.status}`);
        }
        data = await response.json();
    } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
            throw new Error("OpenStreetMap obstacle request timed out");
        }
        throw err;
    } finally {
        clearTimeout(timeoutId);
    }
    if (typeof data?.remark === "string" && RUNTIME_ERROR.test(data.remark)) {
        throw new Error("The OpenStreetMap obstacle query did not complete, try again in a minute");
    }
    if (!Array.isArray(data?.elements)) {
        throw new TypeError("Unexpected response from the OpenStreetMap obstacle server");
    }
    return data.elements;
}
