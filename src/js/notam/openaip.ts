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
 * OpenAIP blocked the `pos`/`dist` and `bbox` search parameters for public clients
 * (https://www.openaip.net/blog, "Geospatial query for external clients no longer available";
 * https://github.com/openAIP/openaip/issues/483). Airspace is therefore fetched per country and
 * matched to the location on the device. Only country codes are sent, never the coordinates.
 *
 * OpenAIP returns permanent/semi-permanent airspace features (SUAs, restricted areas).
 * These are mapped to NotamItem objects with type "SUA".
 */

import { nmToKm, type AirspaceFloor, type AirspaceSeverity, type NotamItem } from "./index";
import { geometryContains, geometryDistance } from "./geometry";
import { countriesNear } from "./countries";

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

/** Largest search radius; a larger one would pull in many countries for little use. */
const MAX_RADIUS_M = 200_000;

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
/**
 * Safety limit on pages per country. With the type filter, even the US (about 7700 airspaces of
 * all types) needs far fewer.
 */
const MAX_PAGES = 20;
/** Airspace changes rarely; OpenAIP rebuilds its data nightly. */
const COUNTRY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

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
        return { items: checkRecords(data), totalPages: 1 };
    }
    // A page without an item list is not an empty page: reading it as one would report clear airspace.
    if (!Array.isArray(data?.items)) {
        throw new TypeError("Unexpected response from OpenAIP");
    }
    // Without a usable page count, later pages could be missed and a partial list cached as complete.
    // An empty result may report 0 pages.
    const totalPages = data.totalPages;
    if (!Number.isInteger(totalPages) || totalPages < 0 || (totalPages === 0 && data.items.length > 0)) {
        throw new TypeError("Unexpected response from OpenAIP");
    }
    return { items: checkRecords(data.items), totalPages };
}

/**
 * Check that every record is an airspace object with a numeric type. A record that can't be read
 * would otherwise be dropped by the type filter, and the airspace reported clear.
 */
function checkRecords(items: unknown[]): OpenAipAirspace[] {
    for (const item of items) {
        if (!item || typeof item !== "object" || !Number.isFinite((item as { type?: unknown }).type)) {
            throw new TypeError("Unexpected response from OpenAIP");
        }
    }
    return items as OpenAipAirspace[];
}

type CachedCountry = { items: OpenAipAirspace[]; fetchedAt: number };

// Per country for the session. Keyed by country only: the data is the same for every API key.
const countryCache = new Map<string, CachedCountry>();
// Requests in flight, so a refresh while loading joins them instead of fetching again. Keyed by
// country and API key, so a lookup with a corrected key never joins one made with the old key.
const pendingCountries = new Map<string, Promise<OpenAipAirspace[]>>();

/** Forget cached countries; for tests. */
export function clearOpenAipCache(): void {
    countryCache.clear();
    pendingCountries.clear();
}

/** Fetch every page of the relevant airspace types for one country. */
async function fetchCountryPages(country: string, apiKey: string): Promise<OpenAipAirspace[]> {
    // Filter by type on the server too, so large airspaces (FIR, UIR, ...) aren't fetched at all.
    const params = new URLSearchParams({ country, limit: String(PAGE_LIMIT) });
    for (const type of SUA_TYPES) {
        params.append("type", String(type));
    }
    const items: OpenAipAirspace[] = [];
    let totalPages = 1;
    for (let page = 1; page <= totalPages; page++) {
        params.set("page", String(page));
        const result = await fetchPage(params, apiKey); // NOSONAR: page 1 gives the page count
        if (page === 1) {
            totalPages = result.totalPages;
            if (totalPages > MAX_PAGES) {
                throw new Error(`OpenAIP returned more airspace for ${country} than expected (${totalPages} pages)`);
            }
        }
        items.push(...result.items);
    }
    return items;
}

/** One country's airspace, from the cache when it is fresh. */
async function fetchCountry(country: string, apiKey: string): Promise<OpenAipAirspace[]> {
    const cached = countryCache.get(country);
    if (cached && Date.now() - cached.fetchedAt < COUNTRY_CACHE_TTL_MS) {
        return cached.items;
    }
    const pendingKey = `${country}\n${apiKey}`;
    let pending = pendingCountries.get(pendingKey);
    if (!pending) {
        pending = fetchCountryPages(country, apiKey)
            .then((items) => {
                countryCache.set(country, { items, fetchedAt: Date.now() });
                return items;
            })
            .finally(() => pendingCountries.delete(pendingKey));
        pendingCountries.set(pendingKey, pending);
    }
    return pending;
}

/**
 * Fetch airspace from OpenAIP within `radiusNm` of a location.
 * Reads every page for each country, so the list is never silently cut short.
 * @param radiusNm   search radius in nautical miles, capped at 200 km
 * @param countries  extra ISO 3166-1 alpha-2 codes to fetch, in addition to the countries within the
 *                   radius, e.g. a neighbour whose airspace reaches across the border
 */
export async function fetchFromOpenAip(
    lat: number,
    lon: number,
    radiusNm: number,
    apiKey: unknown,
    countries?: string[],
): Promise<NotamItem[]> {
    if (typeof apiKey !== "string" || !apiKey.trim()) {
        throw new Error("OpenAIP API key is required");
    }
    const trimmedApiKey = apiKey.trim();
    const radiusM = Math.min(MAX_RADIUS_M, nmToKm(radiusNm) * 1000);

    // Added to, not instead of, the automatic list: a typo or a missing code can't hide nearby airspace.
    const codes = [...new Set([...(await countriesNear(lat, lon, radiusM)), ...(countries ?? [])])];
    // Without a country nothing would be fetched, which would read as clear airspace.
    if (codes.length === 0) {
        throw new Error("No country found near this location. Add the country codes in the OpenAIP settings.");
    }
    // De-duplicated by id only: names aren't unique, and a record without an id is always kept.
    const byId = new Map<string, OpenAipAirspace>();
    const withoutId: OpenAipAirspace[] = [];
    // One country at a time, to go easy on the API's rate limits.
    for (const country of codes) {
        const items = await fetchCountry(country, trimmedApiKey); // NOSONAR: one country at a time
        for (const item of items) {
            const id = item._id ?? item.id;
            if (id === undefined) {
                withoutId.push(item);
            } else {
                byId.set(String(id), item);
            }
        }
    }

    return [...byId.values(), ...withoutId]
        .filter((item) => {
            if (!SUA_TYPES.has(item.type)) {
                return false;
            }
            // Airspace without usable geometry is kept, so it shows as "could not check" rather than
            // disappearing.
            const distance = geometryDistance(item.geometry, lat, lon);
            return distance === null || distance <= radiusM;
        })
        .map((item) => normalise(item, { lat, lon }));
}
