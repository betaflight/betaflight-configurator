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
 * Airspace adapter for OpenAIP.
 *
 * Coverage:  Global airspace data (CTRs, SUAs, restricted areas, etc.)
 * Auth:      API key required (free tier at https://www.openaip.net/)
 * CORS:      Not verified for PWA/web builds — works in Tauri and Capacitor (native fetch).
 *            If CORS is blocked in the browser, a network error is thrown.
 * Endpoint:  https://api.core.openaip.net/api/airspaces
 * Docs:      https://docs.openaip.net/
 *
 * OpenAIP returns permanent/semi-permanent airspace features (SUAs, restricted areas).
 * These are mapped to NotamItem objects with type "SUA".
 */

import { nmToKm, type AirspaceFloor, type AirspaceSeverity, type NotamItem } from "./index";
import { geometryContains } from "./geometry";

/** An OpenAIP altitude limit. */
export interface OpenAipAltitude {
    value: number;
    unit: number;
    referenceDatum?: number;
}

/** The fields read from an OpenAIP airspace feature. */
export interface OpenAipAirspace {
    _id?: string;
    id?: string;
    name?: string;
    country?: string;
    type: number;
    lowerLimit?: OpenAipAltitude | null;
    upperLimit?: OpenAipAltitude | null;
    /** GeoJSON Polygon or MultiPolygon. */
    geometry?: unknown;
}

const BASE_URL = "https://api.core.openaip.net/api/airspaces";

// OpenAIP v2 airspace type codes (0 Other, 1 Restricted, 2 Danger, 3 Prohibited, 4 CTR, 5 TMZ,
// 6 RMZ, 7 TMA, 8 TRA, 9 TSA, 10 FIR, ... 14 MATZ, ... 18 Warning area, ...). The API docs at
// https://docs.openaip.net/ only render in a browser; the same values are used by independent
// clients, e.g. https://github.com/vicb/flyXC/blob/master/libs/common/src/lib/airspaces.ts
// Only the types relevant to a drone pre-flight check are requested and labelled. The severity
// is what flying inside the airspace means: prohibited and restricted areas are no-go, the
// others need a clearance or extra care.
const AIRSPACE_TYPES: Record<number, { label: string; severity: AirspaceSeverity } | undefined> = {
    1: { label: "Restricted", severity: "danger" },
    2: { label: "Danger", severity: "warning" },
    3: { label: "Prohibited", severity: "danger" },
    4: { label: "CTR", severity: "warning" },
    7: { label: "TMA", severity: "warning" },
    14: { label: "MATZ", severity: "warning" },
    18: { label: "Warning", severity: "moderate" },
};

const SUA_TYPES = new Set(Object.keys(AIRSPACE_TYPES).map(Number));

// Altitude limit enums: unit 0 m, 1 ft, 6 FL; referenceDatum 0 GND, 1 MSL, 2 STD.
const UNIT_METER = 0;
const UNIT_FEET = 1;
const UNIT_FLIGHT_LEVEL = 6;
const DATUM_GND = 0;
const DATUM_MSL = 1;
const DATUM_STD = 2;

const UNIT_LABELS: Record<number, string | undefined> = { [UNIT_METER]: "m", [UNIT_FEET]: "ft" };
const REF_LABELS: Record<number, string | undefined> = {
    [DATUM_GND]: " AGL",
    [DATUM_MSL]: " MSL",
    [DATUM_STD]: " STD",
};

const FEET_TO_METERS = 0.3048;

// The API's proximity search takes `dist` in metres and rejects values above 200 km.
const MIN_DIST_M = 1_000;
const MAX_DIST_M = 200_000;

/**
 * Format an OpenAIP altitude object into a readable string.
 */
export function formatAlt(alt: OpenAipAltitude | null | undefined): string | null {
    if (!alt) {
        return null;
    }
    if (alt.unit === UNIT_FLIGHT_LEVEL) {
        return `FL${alt.value}`;
    }
    const unit = UNIT_LABELS[alt.unit] ?? "";
    const ref = (alt.referenceDatum === undefined ? undefined : REF_LABELS[alt.referenceDatum]) ?? "";
    if (alt.value === 0 && alt.referenceDatum === DATUM_GND) {
        return "SFC";
    }
    return `${alt.value}${unit}${ref}`;
}

/**
 * Convert an OpenAIP altitude limit to metres above ground, above mean sea level, or on the
 * standard pressure surface. Pressure-referenced limits (flight levels, STD) are converted with
 * the standard atmosphere and tagged "STD", because their true height depends on the day's
 * pressure; callers must allow for that.
 */
export function toAirspaceFloor(alt: OpenAipAltitude | null | undefined): AirspaceFloor | null {
    if (!alt || !Number.isFinite(alt.value)) {
        return null;
    }
    let meters: number;
    if (alt.unit === UNIT_METER) {
        meters = alt.value;
    } else if (alt.unit === UNIT_FEET) {
        meters = alt.value * FEET_TO_METERS;
    } else if (alt.unit === UNIT_FLIGHT_LEVEL) {
        meters = alt.value * 100 * FEET_TO_METERS;
    } else {
        return null;
    }
    if (alt.unit === UNIT_FLIGHT_LEVEL || alt.referenceDatum === DATUM_STD) {
        return { meters, datum: "STD" };
    }
    if (alt.referenceDatum === DATUM_GND) {
        return { meters, datum: "GND" };
    }
    if (alt.referenceDatum === DATUM_MSL) {
        return { meters, datum: "MSL" };
    }
    // A missing or unknown datum is not known to be MSL: leave the floor unknown.
    return null;
}

/**
 * Normalise a single OpenAIP airspace feature into a NotamItem.
 * @param point  the search location; when given, records whether it lies inside the airspace.
 */
export function normalise(raw: OpenAipAirspace, point?: { lat: number; lon: number }): NotamItem {
    const airspaceType = AIRSPACE_TYPES[raw.type];
    const typeLabel = airspaceType?.label ?? "Airspace";
    const name = raw.name ?? "Unknown";
    const country = raw.country ?? "";
    const id = raw._id ?? raw.id ?? name;

    return {
        id: String(id),
        type: "SUA",
        location: country ? `${country} — ${name}` : name,
        startTime: null,
        endTime: null,
        isPermanent: true,
        lowerAlt: formatAlt(raw.lowerLimit),
        upperAlt: formatAlt(raw.upperLimit),
        body: `${typeLabel}: ${name}`,
        rawText: null,
        source: "openaip",
        containsPoint: point ? geometryContains(raw.geometry, point.lat, point.lon) : null,
        floor: toAirspaceFloor(raw.lowerLimit),
        severity: airspaceType?.severity ?? "moderate",
    };
}

/** Items per page; the largest page size known to be accepted. */
const PAGE_LIMIT = 1000;
/** More pages than this means the radius is too large for a useful list. */
const MAX_PAGES = 5;

/** Fetch one page of airspaces. */
async function fetchPage(
    params: URLSearchParams,
    apiKey: string,
): Promise<{ items: OpenAipAirspace[]; totalPages: number }> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15_000);
    let data;
    // The timeout also covers reading the body, which can stall after the headers arrive.
    try {
        const response = await fetch(`${BASE_URL}?${params}`, {
            signal: controller.signal,
            headers: {
                "x-openaip-api-key": apiKey,
            },
        });
        if (!response.ok) {
            throw new Error(`OpenAIP API error: ${response.status}`);
        }
        data = await response.json();
    } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
            throw new Error("OpenAIP API request timed out");
        }
        if (err instanceof TypeError) {
            throw new Error(
                "OpenAIP API request failed (network error or CORS block). Check connectivity, or use Tauri desktop or Android.",
            );
        }
        throw err;
    } finally {
        clearTimeout(timeoutId);
    }
    if (Array.isArray(data)) {
        return { items: data, totalPages: 1 };
    }
    // A page without an item list is not an empty page: reading it as one would report clear airspace.
    if (!Array.isArray(data?.items)) {
        throw new Error("Unexpected response from OpenAIP");
    }
    const totalPages = Number(data.totalPages);
    return {
        items: data.items,
        totalPages: Number.isInteger(totalPages) && totalPages > 0 ? totalPages : 1,
    };
}

/**
 * Fetch airspace data from OpenAIP for a given location.
 * Reads every page of results, so the list is never silently cut short.
 * @param radiusNm  search radius in nautical miles (converted to metres for the API, capped at 200 km)
 */
export async function fetchFromOpenAip(
    lat: number,
    lon: number,
    radiusNm: number,
    apiKey: unknown,
): Promise<NotamItem[]> {
    if (typeof apiKey !== "string" || !apiKey.trim()) {
        throw new Error("OpenAIP API key is required");
    }
    const trimmedApiKey = apiKey.trim();

    const radiusM = Math.min(MAX_DIST_M, Math.max(MIN_DIST_M, Math.round(nmToKm(radiusNm) * 1000)));

    // Filter by type on the server too, so large airspaces (FIR, UIR, ...) aren't fetched at all.
    const params = new URLSearchParams({
        pos: `${lat.toFixed(4)},${lon.toFixed(4)}`,
        dist: String(radiusM),
        limit: String(PAGE_LIMIT),
    });
    for (const type of SUA_TYPES) {
        params.append("type", String(type));
    }

    const items: OpenAipAirspace[] = [];
    let totalPages = 1;
    for (let page = 1; page <= totalPages; page++) {
        params.set("page", String(page));
        const result = await fetchPage(params, trimmedApiKey);
        if (page === 1) {
            totalPages = result.totalPages;
            if (totalPages > MAX_PAGES) {
                throw new Error("Too many airspaces within the search radius. Reduce the search radius.");
            }
        }
        items.push(...result.items);
    }

    return items.filter((item) => SUA_TYPES.has(item.type)).map((item) => normalise(item, { lat, lon }));
}
