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
 * Longitudes are taken relative to the point and wrapped to ±180°, so polygons on the other
 * side of the antimeridian, or crossing it, are handled.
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

/** Longitude of a vertex relative to the point, wrapped to [-180, 180). */
function relativeLon(vertexLon: number, lon: number): number {
    return ((((vertexLon - lon + 180) % 360) + 360) % 360) - 180;
}

/** Even-odd ray casting test of one ring, with the point at the origin of relative longitudes. */
function ringContains(ring: Ring, lon: number, lat: number): boolean {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = relativeLon(ring[i][0], lon);
        const yi = ring[i][1];
        const xj = relativeLon(ring[j][0], lon);
        const yj = ring[j][1];
        if (yi > lat !== yj > lat && 0 < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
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

const METERS_PER_DEGREE = 111_320;

/** Distance in metres from the origin to segment a-b, with points already projected to metres. */
function segmentDistance(ax: number, ay: number, bx: number, by: number): number {
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / lengthSquared));
    return Math.hypot(ax + t * dx, ay + t * dy);
}

/**
 * Distance in metres from the point to the nearest edge of the geometry, or 0 when the point is
 * inside it. Uses an equirectangular projection around the point, accurate to a few percent within
 * a few hundred kilometres.
 * @returns null when the geometry is missing, malformed or not an area.
 */
export function geometryDistance(geometry: unknown, lat: number, lon: number): number | null {
    const inside = geometryContains(geometry, lat, lon);
    if (inside === null) {
        return null;
    }
    if (inside) {
        return 0;
    }
    const area = geometry as AreaGeometry;
    const polygons = area.type === "Polygon" ? [area.coordinates] : area.coordinates;
    const xScale = METERS_PER_DEGREE * Math.cos((lat * Math.PI) / 180);
    let best = Infinity;
    for (const ring of polygons.flat()) {
        // Like ringContains, join the last position to the first, so unclosed rings are measured too.
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [lon1, lat1] = ring[j];
            const [lon2, lat2] = ring[i];
            best = Math.min(
                best,
                segmentDistance(
                    relativeLon(lon1, lon) * xScale,
                    (lat1 - lat) * METERS_PER_DEGREE,
                    relativeLon(lon2, lon) * xScale,
                    (lat2 - lat) * METERS_PER_DEGREE,
                ),
            );
        }
    }
    return best;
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
