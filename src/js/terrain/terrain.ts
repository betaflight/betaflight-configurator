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
 * Terrain around the launch point: how high it rises, and where it blocks line of sight.
 *
 * Endpoint:  https://api.open-meteo.com/v1/elevation (already used for the launch elevation)
 * Data:      Copernicus GLO-90 (90 m resolution). It is a surface model, so it partly includes
 *            forest canopy and buildings, but not masts or wires.
 * Limits:    at most 100 coordinates per request.
 *
 * The terrain is sampled along rays from the launch point. Earth curvature is ignored: it lowers
 * the terrain by about 0.3 m at 2 km.
 */

/** Number of rays, evenly spaced from north. */
export const TERRAIN_BEARINGS = 16;
/** Length of each ray, in metres. */
export const TERRAIN_RADIUS_M = 2_000;
/** Samples along each ray, evenly spaced out to the radius. */
export const TERRAIN_RINGS = 12;
/** Height of the pilot's eyes (or ground station antenna) above the launch point, in metres. */
export const EYE_HEIGHT_M = 1.7;
/**
 * Margin above the highest terrain for the GPS Rescue return altitude, in metres. The terrain
 * model misses masts and wires and averages peaks over a 90 m cell.
 */
export const TERRAIN_CLEARANCE_M = 30;

const BASE_URL = "https://api.open-meteo.com/v1/elevation";
const MAX_POINTS_PER_REQUEST = 100;
const EARTH_RADIUS_M = 6_371_000;

export interface TerrainProfile {
    /** Terrain elevation at the launch point, in metres above mean sea level. */
    launch: number;
    /** Distance of each sample along a ray, in metres. */
    distances: number[];
    /** Terrain elevation in metres AMSL, per ray (clockwise from north), per distance. */
    rays: number[][];
}

export interface TerrainRay {
    /** Degrees clockwise from north. */
    bearing: number;
    /** Highest terrain along the ray, in metres above the launch point. */
    highestRise: number;
    /** Distance of the highest terrain, in metres. */
    highestDistance: number;
    /**
     * How far the aircraft stays in line of sight along this ray, in metres; equal to the ray
     * length when it is never blocked.
     */
    visibleRange: number;
    /** Whether terrain blocks line of sight anywhere along the ray. */
    blocked: boolean;
}

export interface TerrainAnalysis {
    rays: TerrainRay[];
    /** The ray with the highest terrain. */
    highest: TerrainRay;
    /** Lowest GPS Rescue return altitude that clears the terrain, in metres above launch. */
    minReturnAltitude: number;
}

/** Bearing of each ray, in degrees clockwise from north. */
export function rayBearings(): number[] {
    return Array.from({ length: TERRAIN_BEARINGS }, (_, i) => (i * 360) / TERRAIN_BEARINGS);
}

/** Distance of each sample along a ray, in metres. */
export function sampleDistances(): number[] {
    return Array.from({ length: TERRAIN_RINGS }, (_, i) => ((i + 1) * TERRAIN_RADIUS_M) / TERRAIN_RINGS);
}

/** The point `distance` metres from (lat, lon) on the given bearing, on a sphere. */
export function destination(lat: number, lon: number, bearing: number, distance: number): [number, number] {
    const toRad = Math.PI / 180;
    const φ1 = lat * toRad;
    const λ1 = lon * toRad;
    const θ = bearing * toRad;
    const δ = distance / EARTH_RADIUS_M;
    const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
    const λ2 = λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
    return [φ2 / toRad, ((λ2 / toRad + 540) % 360) - 180];
}

/** The launch point followed by every sample, ray by ray. */
export function samplePoints(lat: number, lon: number): [number, number][] {
    const points: [number, number][] = [[lat, lon]];
    for (const bearing of rayBearings()) {
        for (const distance of sampleDistances()) {
            points.push(destination(lat, lon, bearing, distance));
        }
    }
    return points;
}

/** Fetch the elevation of up to 100 points. */
async function fetchElevations(points: [number, number][]): Promise<number[]> {
    const params = new URLSearchParams({
        latitude: points.map(([lat]) => lat.toFixed(5)).join(","),
        longitude: points.map(([, lon]) => lon.toFixed(5)).join(","),
    });
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15_000);
    let data;
    // The timeout also covers reading the body, which can stall after the headers arrive.
    try {
        const response = await fetch(`${BASE_URL}?${params}`, { signal: controller.signal });
        if (!response.ok) {
            throw new Error(`Terrain request failed: ${response.status}`);
        }
        data = await response.json();
    } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
            throw new Error("Terrain request timed out");
        }
        throw err;
    } finally {
        clearTimeout(timeoutId);
    }
    const elevations = data?.elevation;
    if (
        !Array.isArray(elevations) ||
        elevations.length !== points.length ||
        !elevations.every((value) => Number.isFinite(value))
    ) {
        throw new TypeError("Unexpected response from the terrain server");
    }
    return elevations;
}

/**
 * Fetch the terrain around a location. The requests are sent one after another, to stay well
 * within the free API's per-minute limit.
 */
export async function fetchTerrain(lat: number, lon: number): Promise<TerrainProfile> {
    const points = samplePoints(lat, lon);
    const elevations: number[] = [];
    for (let start = 0; start < points.length; start += MAX_POINTS_PER_REQUEST) {
        const chunk = points.slice(start, start + MAX_POINTS_PER_REQUEST);
        elevations.push(...(await fetchElevations(chunk))); // NOSONAR: sequential, for the per-minute limit
    }
    const rays = Array.from({ length: TERRAIN_BEARINGS }, (_, i) =>
        elevations.slice(1 + i * TERRAIN_RINGS, 1 + (i + 1) * TERRAIN_RINGS),
    );
    return { launch: elevations[0], distances: sampleDistances(), rays };
}

/**
 * How far along a ray an aircraft at `flightHeight` metres above launch stays in line of sight
 * from the pilot. The sight line to the aircraft at each sample must pass above every sample
 * before it, and the aircraft must be above the terrain under it. Once blocked, the sight line
 * to any farther point at the same height is flatter, so it stays blocked.
 */
function visibleRange(rises: number[], distances: number[], flightHeight: number): number {
    for (let i = 0; i < rises.length; i++) {
        if (rises[i] >= flightHeight) {
            return i === 0 ? 0 : distances[i - 1];
        }
        const slope = (flightHeight - EYE_HEIGHT_M) / distances[i];
        for (let j = 0; j < i; j++) {
            if (rises[j] >= EYE_HEIGHT_M + slope * distances[j]) {
                return i === 0 ? 0 : distances[i - 1];
            }
        }
    }
    return distances.at(-1) ?? 0;
}

/**
 * Analyse the terrain for an aircraft flying `flightHeight` metres above the launch point.
 */
export function analyseTerrain(profile: TerrainProfile, flightHeight: number): TerrainAnalysis {
    const bearings = rayBearings();
    const rays = profile.rays.map((elevations, i): TerrainRay => {
        const rises = elevations.map((elevation) => elevation - profile.launch);
        let highestIndex = 0;
        rises.forEach((rise, j) => {
            if (rise > rises[highestIndex]) {
                highestIndex = j;
            }
        });
        const range = visibleRange(rises, profile.distances, flightHeight);
        return {
            bearing: bearings[i],
            highestRise: rises[highestIndex],
            highestDistance: profile.distances[highestIndex],
            visibleRange: range,
            blocked: range < (profile.distances.at(-1) ?? 0),
        };
    });
    const highest = rays.reduce((best, ray) => (ray.highestRise > best.highestRise ? ray : best), rays[0]);
    // Round up to 10 m, a setting a pilot would actually enter.
    const minReturnAltitude = Math.ceil((Math.max(0, highest.highestRise) + TERRAIN_CLEARANCE_M) / 10) * 10;
    return { rays, highest, minReturnAltitude };
}
