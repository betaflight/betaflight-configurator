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
 * Point-in-polygon tests for GeoJSON airspace geometry.
 *
 * Coordinates are GeoJSON order: [longitude, latitude]. Rings are treated as planar in
 * degrees, which is accurate enough for airspace-sized polygons away from the poles.
 * Polygons crossing the antimeridian are not handled.
 */

export type Position = number[];
export type Ring = Position[];

export interface PolygonGeometry {
    type: "Polygon";
    coordinates: Ring[];
}

export interface MultiPolygonGeometry {
    type: "MultiPolygon";
    coordinates: Ring[][];
}

export type AreaGeometry = PolygonGeometry | MultiPolygonGeometry;

/** Even-odd ray casting test of one ring. */
function ringContains(ring: Ring, lon: number, lat: number): boolean {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
            inside = !inside;
        }
    }
    return inside;
}

/** The first ring is the outer boundary, the rest are holes. */
function polygonContains(rings: Ring[], lon: number, lat: number): boolean {
    if (!ringContains(rings[0], lon, lat)) {
        return false;
    }
    return !rings.slice(1).some((hole) => ringContains(hole, lon, lat));
}

/**
 * Whether the point lies inside the geometry.
 * @returns null when the geometry is missing, malformed or not an area, so callers can tell "outside" from "unknown".
 */
export function geometryContains(geometry: unknown, lat: number, lon: number): boolean | null {
    if (!isAreaGeometry(geometry)) {
        return null;
    }
    if (geometry.type === "Polygon") {
        return polygonContains(geometry.coordinates, lon, lat);
    }
    return geometry.coordinates.some((polygon) => polygonContains(polygon, lon, lat));
}

function isPosition(value: unknown): value is Position {
    return Array.isArray(value) && value.length >= 2 && Number.isFinite(value[0]) && Number.isFinite(value[1]);
}

/**
 * A ring needs at least 4 positions, as GeoJSON requires. An unclosed ring (last position not
 * repeating the first) is accepted: `ringContains` always joins the last position to the first.
 */
function isRing(value: unknown): value is Ring {
    return Array.isArray(value) && value.length >= 4 && value.every(isPosition);
}

function isPolygon(value: unknown): value is Ring[] {
    return Array.isArray(value) && value.length > 0 && value.every(isRing);
}

/** Checks the whole structure, since it comes from an external API. */
function isAreaGeometry(geometry: unknown): geometry is AreaGeometry {
    if (!geometry || typeof geometry !== "object") {
        return false;
    }
    const { type, coordinates } = geometry as { type?: unknown; coordinates?: unknown };
    if (type === "Polygon") {
        return isPolygon(coordinates);
    }
    if (type === "MultiPolygon") {
        return Array.isArray(coordinates) && coordinates.length > 0 && coordinates.every(isPolygon);
    }
    return false;
}
