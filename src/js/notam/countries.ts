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
 * The countries around a location, looked up offline from the borders bundled with
 * @rapideditor/country-coder (ISC licence, derived from OpenStreetMap), so the location never
 * leaves the device.
 */

const METERS_PER_DEGREE = 111_320;

/** Country and territory levels; the library also has groupings such as "EU" and "UN". */
const COUNTRY_LEVELS = new Set(["country", "territory"]);

/**
 * ISO 3166-1 alpha-2 codes of every country or territory within `radiusM` metres of a location,
 * sorted. Uses the bounding box of the search circle, so a country just outside the circle near a
 * corner may be included too. A box crossing ±180° longitude is split in two, so countries on the
 * other side of the antimeridian are found too.
 */
export async function countriesNear(lat: number, lon: number, radiusM: number): Promise<string[]> {
    // Loaded on first use: the border data is large and only needed for OpenAIP.
    const { featuresContaining } = await import("@rapideditor/country-coder");
    const dLat = radiusM / METERS_PER_DEGREE;
    const south = Math.max(-90, lat - dLat);
    const north = Math.min(90, lat + dLat);
    // The circle is widest in longitude at its poleward edge, so size the box there. This over-
    // estimates the true half-width, and is only used when the circle doesn't reach a pole, so the
    // cosine is positive.
    const reachesPole = lat + dLat >= 90 || lat - dLat <= -90;
    const poleward = Math.max(Math.abs(lat - dLat), Math.abs(lat + dLat));
    const dLon = reachesPole ? Infinity : dLat / Math.cos((poleward * Math.PI) / 180);
    const west = lon - dLon;
    const east = lon + dLon;
    // The library returns nothing for a box whose west edge is east of its east edge.
    let boxes: [number, number, number, number][];
    if (!Number.isFinite(dLon) || east - west >= 360) {
        // The circle reaches a pole, or is wider than the world: every longitude.
        boxes = [[-180, south, 180, north]];
    } else if (west < -180) {
        boxes = [
            [west + 360, south, 180, north],
            [-180, south, east, north],
        ];
    } else if (east > 180) {
        boxes = [
            [west, south, 180, north],
            [-180, south, east - 360, north],
        ];
    } else {
        boxes = [[west, south, east, north]];
    }
    const codes = new Set<string>();
    for (const box of boxes) {
        for (const feature of featuresContaining(box)) {
            const { level, iso1A2 } = feature.properties;
            if (COUNTRY_LEVELS.has(level) && iso1A2) {
                codes.add(iso1A2);
            }
        }
    }
    return [...codes].sort((a, b) => a.localeCompare(b));
}

/** Parse a user-entered list of country codes such as "de, nl ch". */
export function parseCountryCodes(text: string): string[] {
    const codes = text
        .toUpperCase()
        .split(/[\s,;]+/)
        .filter((code) => /^[A-Z]{2}$/.test(code));
    return [...new Set(codes)].sort((a, b) => a.localeCompare(b));
}
