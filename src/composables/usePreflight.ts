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

import { reactive, computed, ref } from "vue";
import geomagnetism from "geomagnetism";
import { get as getConfig, set as setConfig } from "../js/ConfigStorage";
import { ispConnected } from "../js/utils/connection";
import { IP_GEOLOCATION_CONSENT_KEY, hasIpGeolocationConsent } from "../js/utils/ipGeolocation";
import { sortNotams, kmToNm, type NotamItem } from "../js/notam/index";
import { fetchFromFaa } from "../js/notam/faa";
import { fetchFromOpenAip } from "../js/notam/openaip";
import { parseCountryCodes } from "../js/notam/countries";
import {
    OBSTACLE_RADIUS_M,
    fetchObstacleElements,
    parseObstacles,
    type Obstacle,
    type OverpassElement,
} from "../js/obstacles/overpass";
import { analyseTerrain, fetchTerrain, type TerrainAnalysis, type TerrainProfile } from "../js/terrain/terrain";
import { METERS_TO_FEET } from "../js/utils/common";

export type StatusLevel = "unknown" | "good" | "moderate" | "warning" | "danger";
type KnownLevel = Exclude<StatusLevel, "unknown">;

export interface StatusResult {
    level: StatusLevel;
    label: string;
    cssClass: string;
}

export interface LaunchCheck extends StatusResult {
    nameKey: string;
}

export interface Coordinates {
    latitude: number;
    longitude: number;
}

export interface SavedLocation extends Coordinates {
    label: string;
}

export type LocationSource = "" | "geolocation" | "ip" | "manual" | "saved";

/** Open-Meteo `current`, renamed. */
export interface CurrentWeather {
    temperature: number;
    humidity: number;
    dewPoint: number;
    apparentTemperature: number;
    precipitation: number | null;
    rain: number;
    windSpeed: number;
    windDirection: number;
    windGusts: number;
    cloudCover: number;
    visibility: number | null;
    weatherCode: number;
    weatherDescription: string;
    pressure: number | null;
    isDay: number;
}

/** Today's entry of Open-Meteo `daily`; a missing or zero value is stored as null. */
export interface DailyWeather {
    sunrise: string | null;
    sunset: string | null;
    daylightDuration: number | null;
    uvIndexMax: number | null;
    temperatureMax: number | null;
    temperatureMin: number | null;
}

export interface HourlyWeather {
    time: string;
    windSpeed10m: number;
    windSpeed80m: number;
    windSpeed120m: number;
    windGusts: number;
    precipitationProbability: number;
    visibility: number;
    cloudCover: number;
    temperature: number;
    dewPoint: number;
}

export interface ForecastDay {
    date: string;
    weatherCode: number | null;
    weatherDescription: string;
    tempMax: number | null;
    tempMin: number | null;
    windMax: number | null;
    gustsMax: number | null;
    precipProbability: number | null;
    sunrise: string | null;
    sunset: string | null;
}

export interface StormLevel {
    geoStorm: string;
    solarRadiation: string;
    radioBlackout: string;
}

export type NotamProvider = "faa" | "openaip";

function messageOf(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

const SAVED_LOCATIONS_KEY = "preflight_saved_locations";

const NOTAM_PROVIDER_KEY = "preflight_notam_provider";
const NOTAM_FAA_API_KEY = "preflight_notam_faa_api_key";
const NOTAM_OPENAIP_API_KEY = "preflight_notam_openaip_api_key";
const NOTAM_RADIUS_KEY = "preflight_notam_radius";
const NOTAM_RADIUS_UNIT_KEY = "preflight_notam_radius_unit";
const MAX_FLIGHT_HEIGHT_KEY = "preflight_max_flight_height";
const OPENAIP_COUNTRIES_KEY = "preflight_openaip_countries";
/** Default planned maximum height above ground, in metres: the common 120 m / 400 ft drone limit. */
const DEFAULT_MAX_FLIGHT_HEIGHT = 120;
const MAX_SAVED_LOCATIONS = 5;
const MAX_LABEL_LENGTH = 20;

const WMO_CODES: Record<number, string | undefined> = {
    0: "preflightWmoClearSky",
    1: "preflightWmoMainlyClear",
    2: "preflightWmoPartlyCloudy",
    3: "preflightWmoOvercast",
    45: "preflightWmoFog",
    48: "preflightWmoRimeFog",
    51: "preflightWmoLightDrizzle",
    53: "preflightWmoModerateDrizzle",
    55: "preflightWmoDenseDrizzle",
    56: "preflightWmoLightFreezingDrizzle",
    57: "preflightWmoDenseFreezingDrizzle",
    61: "preflightWmoSlightRain",
    63: "preflightWmoModerateRain",
    65: "preflightWmoHeavyRain",
    66: "preflightWmoLightFreezingRain",
    67: "preflightWmoHeavyFreezingRain",
    71: "preflightWmoSlightSnow",
    73: "preflightWmoModerateSnow",
    75: "preflightWmoHeavySnow",
    77: "preflightWmoSnowGrains",
    80: "preflightWmoSlightRainShowers",
    81: "preflightWmoModerateRainShowers",
    82: "preflightWmoViolentRainShowers",
    85: "preflightWmoSlightSnowShowers",
    86: "preflightWmoHeavySnowShowers",
    95: "preflightWmoThunderstorm",
    96: "preflightWmoThunderstormSlightHail",
    99: "preflightWmoThunderstormHeavyHail",
};

const WIND_DIRECTION_LABELS = [
    "N",
    "NNE",
    "NE",
    "ENE",
    "E",
    "ESE",
    "SE",
    "SSE",
    "S",
    "SSW",
    "SW",
    "WSW",
    "W",
    "WNW",
    "NW",
    "NNW",
];

export type Reading = number | null | undefined;

const STATUS_CSS: Record<KnownLevel, string> = {
    good: "status-good",
    moderate: "status-moderate",
    warning: "status-warning",
    danger: "status-danger",
};

/**
 * How far below its standard-atmosphere height a pressure-referenced floor (flight level) may
 * really be: about 8.3 m per hPa, so 300 m covers a 36 hPa low plus cold-air error.
 */
const PRESSURE_FLOOR_MARGIN_M = 300;

/**
 * What an airspace means for a flight from the search location up to `maxHeight` metres above ground.
 * @returns null when the location is outside the airspace, or the airspace has no position check at all
 *          (e.g. FAA NOTAMs); an "unknown" status when the check was attempted but couldn't be made.
 */
function getAirspaceStatus(item: NotamItem, elevation: number | null, maxHeight: number): StatusResult | null {
    if (item.containsPoint === undefined || item.containsPoint === false) {
        return null;
    }
    if (item.containsPoint === null) {
        return { level: "unknown", label: "preflightAirspaceNotChecked", cssClass: "status-unknown" };
    }
    const floor = item.floor;
    let floorAgl: number | null = null;
    if (floor?.datum === "GND") {
        floorAgl = floor.meters;
    } else if (floor && elevation !== null) {
        floorAgl = floor.meters - elevation;
    }
    const level = item.severity ?? "moderate";
    if (floorAgl === null) {
        // An unknown floor may reach the ground.
        return { level, label: "preflightAirspaceMayOverlap", cssClass: STATUS_CSS[level] };
    }
    // A pressure-referenced floor counts as above only with a margin for the day's pressure.
    const margin = floor?.datum === "STD" ? PRESSURE_FLOOR_MARGIN_M : 0;
    if (floorAgl > maxHeight + margin) {
        return { level: "good", label: "preflightAirspaceAbove", cssClass: STATUS_CSS.good };
    }
    if (floorAgl > maxHeight) {
        return { level, label: "preflightAirspaceMayOverlap", cssClass: STATUS_CSS[level] };
    }
    return { level, label: "preflightAirspaceOverlap", cssClass: STATUS_CSS[level] };
}

/** Closer than this, an obstacle is a warning rather than a caution. */
export const OBSTACLE_CLOSE_M = 100;

/** The obstacle launch check, from obstacles sorted nearest first. */
function getObstacleStatus(items: Obstacle[]): StatusResult {
    if (items.length === 0) {
        return { level: "good", label: "preflightObstaclesNone", cssClass: STATUS_CSS.good };
    }
    if (items[0].distance <= OBSTACLE_CLOSE_M) {
        return { level: "warning", label: "preflightObstaclesClose", cssClass: STATUS_CSS.warning };
    }
    return { level: "moderate", label: "preflightObstaclesNearby", cssClass: STATUS_CSS.moderate };
}

/**
 * The terrain launch check for a flight up to `flightHeight` metres above the launch point.
 */
function getTerrainStatus(analysis: TerrainAnalysis, flightHeight: number): StatusResult {
    if (analysis.highest.highestRise >= flightHeight) {
        return { level: "warning", label: "preflightTerrainAboveFlight", cssClass: STATUS_CSS.warning };
    }
    if (analysis.rays.some((ray) => ray.blocked)) {
        return { level: "moderate", label: "preflightTerrainBlocked", cssClass: STATUS_CSS.moderate };
    }
    return { level: "good", label: "preflightTerrainClear", cssClass: STATUS_CSS.good };
}

function getWindDirectionLabel(deg: Reading): string {
    if (deg === null || deg === undefined) {
        return "";
    }
    return WIND_DIRECTION_LABELS[Math.round(deg / 22.5) % 16];
}

function getKpStatus(kp: Reading): StatusResult {
    if (kp === null || kp === undefined) {
        return { level: "unknown", label: "preflightLevelUnknown", cssClass: "status-unknown" };
    }
    if (kp <= 2) {
        return { level: "good", label: "preflightKpLow", cssClass: "status-good" };
    }
    if (kp <= 4) {
        return { level: "moderate", label: "preflightKpModerate", cssClass: "status-moderate" };
    }
    if (kp <= 5) {
        return { level: "warning", label: "preflightKpElevated", cssClass: "status-warning" };
    }
    return { level: "danger", label: "preflightKpStorm", cssClass: "status-danger" };
}

function getWindStatus(windSpeed: Reading, gusts: Reading): StatusResult {
    const maxWind = Math.max(windSpeed || 0, gusts || 0);
    if (maxWind < 5) {
        return { level: "good", label: "preflightWindCalm", cssClass: "status-good" };
    }
    if (maxWind < 8) {
        return { level: "good", label: "preflightWindLight", cssClass: "status-good" };
    }
    if (maxWind < 11) {
        return { level: "moderate", label: "preflightWindModerate", cssClass: "status-moderate" };
    }
    if (maxWind < 14) {
        return { level: "warning", label: "preflightWindStrong", cssClass: "status-warning" };
    }
    return { level: "danger", label: "preflightWindDangerous", cssClass: "status-danger" };
}

function getVisibilityStatus(vis: Reading): StatusResult {
    if (vis === null || vis === undefined) {
        return { level: "unknown", label: "preflightLevelUnknown", cssClass: "status-unknown" };
    }
    if (vis >= 10000) {
        return { level: "good", label: "preflightVisExcellent", cssClass: "status-good" };
    }
    if (vis >= 5000) {
        return { level: "good", label: "preflightVisGood", cssClass: "status-good" };
    }
    if (vis >= 1000) {
        return { level: "moderate", label: "preflightVisReduced", cssClass: "status-moderate" };
    }
    return { level: "danger", label: "preflightVisPoor", cssClass: "status-danger" };
}

function getPrecipitationStatus(precip: Reading): StatusResult {
    if (precip === null || precip === undefined) {
        return { level: "unknown", label: "preflightLevelUnknown", cssClass: "status-unknown" };
    }
    if (precip === 0) {
        return { level: "good", label: "preflightPrecipNone", cssClass: "status-good" };
    }
    if (precip < 1) {
        return { level: "moderate", label: "preflightPrecipLight", cssClass: "status-moderate" };
    }
    if (precip < 5) {
        return { level: "warning", label: "preflightPrecipModerate", cssClass: "status-warning" };
    }
    return { level: "danger", label: "preflightPrecipHeavy", cssClass: "status-danger" };
}

function getBatteryTempStatus(temp: Reading): StatusResult {
    if (temp === null || temp === undefined) {
        return { level: "unknown", label: "preflightLevelUnknown", cssClass: "status-unknown" };
    }
    if (temp > 50) {
        return { level: "danger", label: "preflightBatteryExtreme", cssClass: "status-danger" };
    }
    if (temp > 40) {
        return { level: "warning", label: "preflightBatteryHot", cssClass: "status-warning" };
    }
    if (temp < 0) {
        return { level: "danger", label: "preflightBatteryCold", cssClass: "status-danger" };
    }
    if (temp < 10) {
        return { level: "warning", label: "preflightBatteryCool", cssClass: "status-warning" };
    }
    return { level: "good", label: "preflightBatteryOk", cssClass: "status-good" };
}

function getDensityAltitude(
    elevationMeters: number | null,
    pressure: number | null,
    temp: number | null,
): number | null {
    if (elevationMeters === null || pressure === null || temp === null) {
        return null;
    }
    const elevationFeet = elevationMeters * METERS_TO_FEET;
    const pressureAltitudeFeet = (1013.25 - pressure) * 30 + elevationFeet;
    const isaTemp = 15 - (2 * elevationFeet) / 1000;
    return Math.round(pressureAltitudeFeet + 120 * (temp - isaTemp));
}

function getDensityAltitudeStatus(da: Reading): StatusResult {
    if (da === null || da === undefined) {
        return { level: "unknown", label: "preflightLevelUnknown", cssClass: "status-unknown" };
    }
    if (da < 3281) {
        return { level: "good", label: "preflightDaNormal", cssClass: "status-good" };
    }
    if (da < 6562) {
        return { level: "moderate", label: "preflightDaReduced", cssClass: "status-moderate" };
    }
    if (da < 9843) {
        return { level: "warning", label: "preflightDaLow", cssClass: "status-warning" };
    }
    return { level: "danger", label: "preflightDaPoor", cssClass: "status-danger" };
}

function getFogRisk(
    temp: number | null,
    dewPoint: number | null,
    humidity: number | null,
    windSpeed: Reading,
): StatusResult {
    if (temp === null || dewPoint === null || humidity === null) {
        return { level: "unknown", label: "preflightLevelUnknown", cssClass: "status-unknown" };
    }
    const spread = temp - dewPoint;
    if (spread < 2 && humidity > 95 && (windSpeed || 0) < 3) {
        return { level: "danger", label: "preflightFogHigh", cssClass: "status-danger" };
    }
    if (spread < 4 && humidity > 90) {
        return { level: "warning", label: "preflightFogModerate", cssClass: "status-warning" };
    }
    if (spread < 6 && humidity > 85) {
        return { level: "moderate", label: "preflightFogLow", cssClass: "status-moderate" };
    }
    return { level: "good", label: "preflightFogUnlikely", cssClass: "status-good" };
}

function geolocateWithOptions(options: PositionOptions): Promise<Coordinates> {
    return new Promise((resolve, reject) => {
        // prettier-ignore
        navigator.geolocation.getCurrentPosition( // NOSONAR - user-initiated, required for preflight location
            (position) => {
                resolve({
                    latitude: position.coords.latitude,
                    longitude: position.coords.longitude,
                });
            },
            (err) => reject(new Error(err.message || "Geolocation failed")),
            options,
        );
    });
}

async function browserGeolocation(): Promise<Coordinates> {
    if (!navigator.geolocation) {
        throw new Error("Geolocation not supported");
    }
    try {
        return await geolocateWithOptions({ enableHighAccuracy: true, timeout: 3000 });
    } catch {
        return geolocateWithOptions({ enableHighAccuracy: false, timeout: 3000 });
    }
}

function isValidCoordinate(lat: number, lon: number): boolean {
    return Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}

async function ipGeolocation(): Promise<Coordinates> {
    const response = await fetch("https://ipapi.co/json/");
    if (!response.ok) {
        throw new Error("IP geolocation request failed");
    }
    const data = await response.json();
    if (data.latitude === undefined || data.longitude === undefined) {
        throw new Error("IP geolocation returned no coordinates");
    }
    const lat = Number.parseFloat(data.latitude);
    const lon = Number.parseFloat(data.longitude);
    if (!isValidCoordinate(lat, lon)) {
        throw new Error("IP geolocation returned invalid or out-of-range coordinates");
    }
    return { latitude: lat, longitude: lon };
}

function getDewPointRisk(temp: Reading, dewPoint: Reading): StatusResult {
    if (temp === null || dewPoint === null || temp === undefined || dewPoint === undefined) {
        return { level: "unknown", label: "preflightLevelUnknown", cssClass: "status-unknown" };
    }
    const spread = temp - dewPoint;
    if (spread > 10) {
        return { level: "good", label: "preflightDewNoRisk", cssClass: "status-good" };
    }
    if (spread > 4) {
        return { level: "moderate", label: "preflightDewLowRisk", cssClass: "status-moderate" };
    }
    if (spread > 2) {
        return { level: "warning", label: "preflightDewFogLikely", cssClass: "status-warning" };
    }
    return { level: "danger", label: "preflightDewFogExpected", cssClass: "status-danger" };
}

function getUvStatus(uv: Reading): StatusResult {
    if (uv === null || uv === undefined) {
        return { level: "unknown", label: "preflightLevelUnknown", cssClass: "status-unknown" };
    }
    if (uv < 3) {
        return { level: "good", label: "preflightUvLow", cssClass: "status-good" };
    }
    if (uv < 6) {
        return { level: "moderate", label: "preflightUvModerate", cssClass: "status-moderate" };
    }
    if (uv < 8) {
        return { level: "warning", label: "preflightUvHigh", cssClass: "status-warning" };
    }
    return { level: "danger", label: "preflightUvVeryHigh", cssClass: "status-danger" };
}

function formatTime(isoString: string | null | undefined): string {
    if (!isoString) {
        return "-";
    }
    const match = /T(\d{2}:\d{2})/.exec(String(isoString));
    return match ? match[1] : "-";
}

// ── Module-scoped singleton state ──────────────────────────────────────────────

const location = reactive({
    latitude: null as number | null,
    longitude: null as number | null,
    elevation: null as number | null,
    name: "",
    source: "" as LocationSource,
});

const weather = reactive({
    loading: false,
    error: null as string | null,
    timezone: null as string | null,
    current: null as CurrentWeather | null,
    hourly: null as HourlyWeather[] | null,
    daily: null as DailyWeather | null,
    forecast: null as ForecastDay[] | null,
    lastUpdated: null as Date | null,
});

const mag = reactive({
    declination: null as number | null,
    inclination: null as number | null,
});

const solar = reactive({
    loading: false,
    error: null as string | null,
    kpIndex: null as number | null,
    kpTimestamp: null as string | null,
    stormLevel: null as StormLevel | null,
    lastUpdated: null as Date | null,
});

const savedLocations = reactive<SavedLocation[]>([]);

const notamSettings = reactive({
    // A NotamProvider; values from storage are checked when loaded.
    provider: null as string | null,
    faaApiKey: "",
    openAipApiKey: "",
    /** Extra OpenAIP country codes, e.g. "CH, AT", fetched in addition to the countries near the location. */
    openAipCountries: "",
    radius: 25,
    radiusUnit: "NM" as "NM" | "km",
    /** Planned maximum height above ground, in metres. */
    maxHeight: DEFAULT_MAX_FLIGHT_HEIGHT,
});

const obstacles = reactive({
    loading: false,
    error: null as string | null,
    items: [] as Obstacle[],
    lastFetched: null as Date | null,
});

// Obstacles rarely change, so each location is fetched once per session, keyed to ~10 m.
const obstacleCache = new Map<string, CachedObstacles>();

const terrain = reactive({
    loading: false,
    error: null as string | null,
    profile: null as TerrainProfile | null,
});

// Terrain never changes, so each location is fetched once per session, keyed to ~10 m.
const terrainCache = new Map<string, TerrainProfile>();
// Lookups in flight, so a refresh while loading joins them instead of fetching again.
const pendingTerrain = new Map<string, Promise<TerrainProfile>>();

const notams = reactive({
    loading: false,
    error: null as string | null,
    items: [] as NotamItem[],
    lastFetched: null as Date | null,
});

function loadNotamSettings() {
    const stored = getConfig<string | undefined>([
        NOTAM_PROVIDER_KEY,
        NOTAM_FAA_API_KEY,
        NOTAM_OPENAIP_API_KEY,
        NOTAM_RADIUS_KEY,
        NOTAM_RADIUS_UNIT_KEY,
        MAX_FLIGHT_HEIGHT_KEY,
        OPENAIP_COUNTRIES_KEY,
    ]);
    // Storage can hold anything, so only values of the right type are used.
    const text = (value: unknown) => (typeof value === "string" ? value : "");
    const provider = stored[NOTAM_PROVIDER_KEY];
    notamSettings.provider = provider === "faa" || provider === "openaip" ? provider : null;
    notamSettings.faaApiKey = text(stored[NOTAM_FAA_API_KEY]);
    notamSettings.openAipApiKey = text(stored[NOTAM_OPENAIP_API_KEY]);
    notamSettings.openAipCountries = text(stored[OPENAIP_COUNTRIES_KEY]);
    const radius = Number(stored[NOTAM_RADIUS_KEY]);
    notamSettings.radius = Number.isFinite(radius) && radius > 0 ? radius : 25;
    notamSettings.radiusUnit = stored[NOTAM_RADIUS_UNIT_KEY] === "km" ? "km" : "NM";
    const maxHeight = Number(stored[MAX_FLIGHT_HEIGHT_KEY]);
    notamSettings.maxHeight = Number.isFinite(maxHeight) && maxHeight > 0 ? maxHeight : DEFAULT_MAX_FLIGHT_HEIGHT;
}

function persistNotamSettings() {
    const obj: Record<string, unknown> = {};
    obj[NOTAM_PROVIDER_KEY] = notamSettings.provider;
    obj[NOTAM_FAA_API_KEY] = notamSettings.faaApiKey;
    obj[NOTAM_OPENAIP_API_KEY] = notamSettings.openAipApiKey;
    obj[OPENAIP_COUNTRIES_KEY] = notamSettings.openAipCountries;
    obj[NOTAM_RADIUS_KEY] = notamSettings.radius;
    obj[NOTAM_RADIUS_UNIT_KEY] = notamSettings.radiusUnit;
    obj[MAX_FLIGHT_HEIGHT_KEY] = notamSettings.maxHeight;
    setConfig(obj);
}

let weatherRequestId = 0;
let solarRequestId = 0;
let elevationRequestId = 0;
let notamRequestId = 0;
let obstacleRequestId = 0;
let terrainRequestId = 0;

function loadSavedLocations() {
    const stored = getConfig(SAVED_LOCATIONS_KEY);
    const locations = stored[SAVED_LOCATIONS_KEY];
    savedLocations.length = 0;
    if (!Array.isArray(locations)) {
        return;
    }
    for (const loc of locations) {
        if (savedLocations.length >= MAX_SAVED_LOCATIONS) {
            break;
        }
        if (!loc || typeof loc !== "object") {
            continue;
        }
        const lat = Number.parseFloat(loc.latitude);
        const lon = Number.parseFloat(loc.longitude);
        const label = String(loc.label || "").trim();
        if (!isValidCoordinate(lat, lon) || label.length === 0) {
            continue;
        }
        savedLocations.push({ label, latitude: lat, longitude: lon });
    }
}

function persistSavedLocations() {
    const obj: Record<string, unknown> = {};
    obj[SAVED_LOCATIONS_KEY] = [...savedLocations];
    setConfig(obj);
}

function saveCurrentLocation(label: string): boolean {
    if (location.latitude === null || location.longitude === null) {
        return false;
    }
    const trimmedLabel = String(label).trim().slice(0, MAX_LABEL_LENGTH);
    if (trimmedLabel.length === 0) {
        return false;
    }
    if (savedLocations.length >= MAX_SAVED_LOCATIONS) {
        return false;
    }
    savedLocations.push({
        label: trimmedLabel,
        latitude: location.latitude,
        longitude: location.longitude,
    });
    persistSavedLocations();
    return true;
}

function isActiveSavedLocation(entry: SavedLocation): boolean {
    return (
        location.source === "saved" &&
        location.latitude === entry.latitude &&
        location.longitude === entry.longitude &&
        location.name === entry.label
    );
}

function renameSavedLocation(index: number, newLabel: string): boolean {
    if (index < 0 || index >= savedLocations.length) {
        return false;
    }
    const trimmed = String(newLabel).trim().slice(0, MAX_LABEL_LENGTH);
    if (trimmed.length === 0) {
        return false;
    }
    const entry = savedLocations[index];
    const isActive = isActiveSavedLocation(entry);
    entry.label = trimmed;
    if (isActive) {
        location.name = trimmed;
    }
    persistSavedLocations();
    return true;
}

function deleteSavedLocation(index: number): void {
    if (index < 0 || index >= savedLocations.length) {
        return;
    }
    const entry = savedLocations[index];
    const isActive = isActiveSavedLocation(entry);
    savedLocations.splice(index, 1);
    if (isActive) {
        location.source = "manual";
        location.name = `${entry.latitude.toFixed(4)}, ${entry.longitude.toFixed(4)}`;
    }
    persistSavedLocations();
}

function applySavedLocation(index: number): SavedLocation | null {
    if (index < 0 || index >= savedLocations.length) {
        return null;
    }
    const loc = savedLocations[index];
    setManualLocation(loc.latitude, loc.longitude);
    location.name = loc.label;
    location.source = "saved";
    return loc;
}

const isLoading = computed(() => weather.loading || solar.loading || notams.loading);

async function fetchWeather(lat: number, lon: number): Promise<void> {
    const requestId = ++weatherRequestId;
    weather.loading = true;
    weather.error = null;
    weather.timezone = null;
    weather.current = null;
    weather.hourly = null;
    weather.daily = null;
    weather.forecast = null;
    try {
        const params = new URLSearchParams({
            latitude: String(lat),
            longitude: String(lon),
            current: [
                "temperature_2m",
                "relative_humidity_2m",
                "dew_point_2m",
                "apparent_temperature",
                "precipitation",
                "rain",
                "wind_speed_10m",
                "wind_direction_10m",
                "wind_gusts_10m",
                "cloud_cover",
                "visibility",
                "weather_code",
                "pressure_msl",
                "is_day",
            ].join(","),
            hourly: [
                "wind_speed_10m",
                "wind_speed_80m",
                "wind_speed_120m",
                "wind_gusts_10m",
                "precipitation_probability",
                "visibility",
                "cloud_cover",
                "temperature_2m",
                "dew_point_2m",
            ].join(","),
            daily: [
                "sunrise",
                "sunset",
                "daylight_duration",
                "uv_index_max",
                "temperature_2m_max",
                "temperature_2m_min",
                "weather_code",
                "wind_speed_10m_max",
                "wind_gusts_10m_max",
                "precipitation_probability_max",
            ].join(","),
            wind_speed_unit: "ms",
            forecast_hours: "12",
            forecast_days: "5",
            timezone: "auto",
        });

        const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
        if (!response.ok) {
            throw new Error(`Weather API error: ${response.status}`);
        }
        const data = await response.json();

        if (requestId !== weatherRequestId) {
            return;
        }

        weather.current = {
            temperature: data.current.temperature_2m,
            humidity: data.current.relative_humidity_2m,
            dewPoint: data.current.dew_point_2m,
            apparentTemperature: data.current.apparent_temperature,
            precipitation: data.current.precipitation ?? null,
            rain: data.current.rain,
            windSpeed: data.current.wind_speed_10m,
            windDirection: data.current.wind_direction_10m,
            windGusts: data.current.wind_gusts_10m,
            cloudCover: data.current.cloud_cover,
            visibility: data.current.visibility ?? null,
            weatherCode: data.current.weather_code,
            weatherDescription: WMO_CODES[data.current.weather_code] || "preflightLevelUnknown",
            pressure: data.current.pressure_msl ?? null,
            isDay: data.current.is_day,
        };
        weather.timezone = typeof data.timezone === "string" ? data.timezone : null;

        weather.daily = {
            sunrise: data.daily.sunrise?.[0] || null,
            sunset: data.daily.sunset?.[0] || null,
            daylightDuration: data.daily.daylight_duration?.[0] ?? null,
            uvIndexMax: data.daily.uv_index_max?.[0] ?? null,
            temperatureMax: data.daily.temperature_2m_max?.[0] ?? null,
            temperatureMin: data.daily.temperature_2m_min?.[0] ?? null,
        };

        weather.hourly = [];
        const hourlyLen = data.hourly.time?.length || 0;
        for (let i = 0; i < hourlyLen; i++) {
            weather.hourly.push({
                time: data.hourly.time[i],
                windSpeed10m: data.hourly.wind_speed_10m[i],
                windSpeed80m: data.hourly.wind_speed_80m[i],
                windSpeed120m: data.hourly.wind_speed_120m[i],
                windGusts: data.hourly.wind_gusts_10m[i],
                precipitationProbability: data.hourly.precipitation_probability[i],
                visibility: data.hourly.visibility[i],
                cloudCover: data.hourly.cloud_cover[i],
                temperature: data.hourly.temperature_2m[i],
                dewPoint: data.hourly.dew_point_2m[i],
            });
        }

        weather.forecast = [];
        const forecastLen = data.daily.time?.length || 0;
        for (let i = 0; i < forecastLen; i++) {
            weather.forecast.push({
                date: data.daily.time[i],
                weatherCode: data.daily.weather_code?.[i] ?? null,
                weatherDescription: WMO_CODES[data.daily.weather_code?.[i]] || "preflightLevelUnknown",
                tempMax: data.daily.temperature_2m_max?.[i] ?? null,
                tempMin: data.daily.temperature_2m_min?.[i] ?? null,
                windMax: data.daily.wind_speed_10m_max?.[i] ?? null,
                gustsMax: data.daily.wind_gusts_10m_max?.[i] ?? null,
                precipProbability: data.daily.precipitation_probability_max?.[i] ?? null,
                sunrise: data.daily.sunrise?.[i] ?? null,
                sunset: data.daily.sunset?.[i] ?? null,
            });
        }

        weather.lastUpdated = new Date();
    } catch (err) {
        if (requestId === weatherRequestId) {
            weather.error = messageOf(err);
        }
    } finally {
        if (requestId === weatherRequestId) {
            weather.loading = false;
        }
    }
}

async function fetchSolarActivity() {
    const requestId = ++solarRequestId;
    solar.loading = true;
    solar.error = null;
    solar.kpIndex = null;
    solar.kpTimestamp = null;
    solar.stormLevel = null;
    try {
        const response = await fetch("https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json");
        if (!response.ok) {
            throw new Error(`Solar API error: ${response.status}`);
        }
        const data = await response.json();

        if (requestId !== solarRequestId) {
            return;
        }

        if (data.length > 1) {
            const latest = data[data.length - 1];
            const parsedKp = Number.parseFloat(latest[1]);
            if (Number.isFinite(parsedKp)) {
                solar.kpIndex = parsedKp;
            }
            solar.kpTimestamp = latest[0];
        }

        try {
            const scaleResponse = await fetch("https://services.swpc.noaa.gov/products/noaa-scales.json");
            if (scaleResponse.ok && requestId === solarRequestId) {
                const scaleData = await scaleResponse.json();
                if (scaleData["-1"]) {
                    solar.stormLevel = {
                        geoStorm: scaleData["-1"].G?.Scale || "0",
                        solarRadiation: scaleData["-1"].S?.Scale || "0",
                        radioBlackout: scaleData["-1"].R?.Scale || "0",
                    };
                }
            }
        } catch (e) {
            console.warn("Storm scale fetch failed:", messageOf(e));
        }

        if (requestId === solarRequestId) {
            solar.lastUpdated = new Date();
        }
    } catch (err) {
        if (requestId === solarRequestId) {
            solar.error = messageOf(err);
        }
    } finally {
        if (requestId === solarRequestId) {
            solar.loading = false;
        }
    }
}

/**
 * The airspace launch check: the worst status of the airspaces the planned flight may reach.
 * Airspace that couldn't be checked never reads as clear, but doesn't hide a known problem.
 * @returns null unless OpenAIP is the provider and a location is set; unknown while the airspace
 *          isn't checked yet, has no API key, or the lookup failed.
 */
const airspaceCheck = computed((): StatusResult | null => {
    if (notamSettings.provider !== "openaip" || location.latitude === null || location.longitude === null) {
        return null;
    }
    // Once OpenAIP is chosen for a location, airspace that isn't checked yet, or can't be, must not
    // drop out of the launch status, which would let the rest read as go.
    if (!notamSettings.openAipApiKey?.trim()) {
        return { level: "unknown", label: "preflightAirspaceNoKey", cssClass: "status-unknown" };
    }
    if (notams.error) {
        return { level: "unknown", label: "preflightAirspaceNotChecked", cssClass: "status-unknown" };
    }
    if (notams.loading || !notams.lastFetched) {
        return { level: "unknown", label: "preflightAirspacePending", cssClass: "status-unknown" };
    }
    const LEVELS: Record<StatusLevel, number> = { unknown: -1, good: 0, moderate: 1, warning: 2, danger: 3 };
    let worst: StatusResult = { level: "good", label: "preflightAirspaceClear", cssClass: STATUS_CSS.good };
    let incomplete = false;
    for (const item of notams.items) {
        const status = getAirspaceStatus(item, location.elevation, notamSettings.maxHeight);
        if (status?.level === "unknown") {
            incomplete = true;
        } else if (status && LEVELS[status.level] > LEVELS[worst.level]) {
            worst = status;
        }
    }
    if (incomplete && worst.level === "good") {
        return { level: "unknown", label: "preflightAirspaceIncomplete", cssClass: "status-unknown" };
    }
    return worst;
});

/** The obstacle launch check; null until obstacles have been fetched for the location. */
const obstacleCheck = computed((): StatusResult | null => {
    if (obstacles.loading || obstacles.error || !obstacles.lastFetched) {
        return null;
    }
    return getObstacleStatus(obstacles.items);
});

/** The terrain around the location, for the planned flight height; null until it has been fetched. */
const terrainAnalysis = computed((): TerrainAnalysis | null =>
    terrain.profile ? analyseTerrain(terrain.profile, notamSettings.maxHeight) : null,
);

const terrainCheck = computed((): StatusResult | null =>
    terrainAnalysis.value ? getTerrainStatus(terrainAnalysis.value, notamSettings.maxHeight) : null,
);

const launchStatus = computed((): StatusResult & { checks: LaunchCheck[] } => {
    const LEVELS: Partial<Record<StatusLevel, number>> = { good: 0, moderate: 1, warning: 2, danger: 3 };
    let worstLevel: KnownLevel = "good";
    let anyKnown = false;
    // Unknown weather values don't lower a go (as before); unchecked airspace may hide a no-go, so it does.
    let airspaceUnknown = false;
    const checks: LaunchCheck[] = [];

    const track = (nameKey: string, status: StatusResult) => {
        checks.push({ nameKey, level: status.level, label: status.label, cssClass: status.cssClass });
        if (status.level === "unknown") {
            return;
        }
        anyKnown = true;
        if ((LEVELS[status.level] || 0) > (LEVELS[worstLevel] || 0)) {
            worstLevel = status.level;
        }
    };

    if (weather.current) {
        track("preflightCheckWind", getWindStatus(weather.current.windSpeed, weather.current.windGusts));
        track("preflightCheckVisibility", getVisibilityStatus(weather.current.visibility));
        track("preflightCheckPrecipitation", getPrecipitationStatus(weather.current.precipitation));
        track("preflightCheckBattery", getBatteryTempStatus(weather.current.temperature));
        const da = getDensityAltitude(location.elevation, weather.current.pressure, weather.current.temperature);
        if (da !== null) {
            track("preflightCheckDensityAlt", getDensityAltitudeStatus(da));
        }
    }
    if (solar.kpIndex !== null) {
        track("preflightCheckSolar", getKpStatus(solar.kpIndex));
    }
    if (airspaceCheck.value) {
        track("preflightCheckAirspace", airspaceCheck.value);
        airspaceUnknown = airspaceCheck.value.level === "unknown";
    }
    if (obstacleCheck.value) {
        track("preflightCheckObstacles", obstacleCheck.value);
    }
    if (terrainCheck.value) {
        track("preflightCheckTerrain", terrainCheck.value);
    }

    // Unknown checks never raise the level, so with only unknown checks, or unchecked airspace and
    // nothing worse than go, the result must stay unknown.
    if (!anyKnown || (airspaceUnknown && worstLevel === "good")) {
        const label = checks.length > 0 ? "preflightStatusUnknown" : "preflightStatusNoData";
        return { level: "unknown", label, cssClass: "status-unknown", checks };
    }

    const labels: Record<KnownLevel, string> = {
        good: "preflightStatusGo",
        moderate: "preflightStatusCaution",
        warning: "preflightStatusWarning",
        danger: "preflightStatusNoGo",
    };
    return { level: worstLevel, label: labels[worstLevel], cssClass: STATUS_CSS[worstLevel], checks };
});

const IP_CONSENT_NEEDED = "IP_CONSENT_NEEDED";

const ipGeolocationConsent = ref(hasIpGeolocationConsent());

function setIpGeolocationConsent(value: boolean): void {
    ipGeolocationConsent.value = !!value;
    const obj: Record<string, unknown> = {};
    obj[IP_GEOLOCATION_CONSENT_KEY] = !!value;
    setConfig(obj);
}

// Other tabs can grant consent through the shared prompt, so re-read it rather than trusting the ref.
function refreshIpGeolocationConsent(): boolean {
    ipGeolocationConsent.value = hasIpGeolocationConsent();
    return ipGeolocationConsent.value;
}

async function useGeolocation() {
    let coords;
    let source: LocationSource = "geolocation";
    try {
        coords = await browserGeolocation();
    } catch {
        if (!ispConnected()) {
            throw new Error("Geolocation failed and internet access is disabled");
        }
        if (refreshIpGeolocationConsent()) {
            coords = await ipGeolocation();
            source = "ip";
        } else {
            throw new Error(IP_CONSENT_NEEDED);
        }
    }
    location.latitude = coords.latitude;
    location.longitude = coords.longitude;
    location.elevation = null;
    location.source = source;
    location.name = `${coords.latitude.toFixed(4)}, ${coords.longitude.toFixed(4)}`;
}

async function useIpGeolocationFallback() {
    if (!ispConnected()) {
        throw new Error("Internet access is disabled");
    }
    if (!refreshIpGeolocationConsent()) {
        throw new Error(IP_CONSENT_NEEDED);
    }
    const coords = await ipGeolocation();
    location.latitude = coords.latitude;
    location.longitude = coords.longitude;
    location.elevation = null;
    location.source = "ip";
    location.name = `${coords.latitude.toFixed(4)}, ${coords.longitude.toFixed(4)}`;
}

function setManualLocation(lat: number, lon: number): void {
    const parsedLat = Number.parseFloat(String(lat));
    const parsedLon = Number.parseFloat(String(lon));
    location.latitude = parsedLat;
    location.longitude = parsedLon;
    location.elevation = null;
    location.source = "manual";
    location.name = `${parsedLat.toFixed(4)}, ${parsedLon.toFixed(4)}`;
}

function updateMagneticDeclination() {
    if (location.latitude === null || location.longitude === null) {
        return;
    }
    try {
        const model = geomagnetism.model();
        const info = model.point([location.latitude, location.longitude]);
        mag.declination = info.decl;
        mag.inclination = info.incl;
    } catch (e) {
        console.warn("Magnetic declination calculation failed:", messageOf(e));
        mag.declination = null;
        mag.inclination = null;
    }
}

async function fetchElevation(lat: number, lon: number): Promise<void> {
    const requestId = ++elevationRequestId;
    try {
        const params = new URLSearchParams({ latitude: String(lat), longitude: String(lon) });
        const response = await fetch(`https://api.open-meteo.com/v1/elevation?${params}`);
        if (!response.ok) {
            throw new Error(`Elevation API error: ${response.status}`);
        }
        const data = await response.json();
        if (requestId === elevationRequestId && data.elevation && data.elevation.length > 0) {
            location.elevation = data.elevation[0];
        }
    } catch (e) {
        if (requestId === elevationRequestId) {
            console.warn("Elevation fetch failed:", messageOf(e));
            location.elevation = null;
        }
    }
}

/**
 * Compute the radius in NM to use for NOTAM fetches,
 * converting from km if the user chose that unit.
 */
function getNotamRadiusNm() {
    if (notamSettings.radiusUnit === "km") {
        return kmToNm(notamSettings.radius);
    }
    return notamSettings.radius;
}

async function fetchNotams(lat: number, lon: number): Promise<void> {
    // Every call invalidates the request in flight, including the early returns below, so results
    // for an earlier provider or key can never land after the settings changed.
    const requestId = ++notamRequestId;
    if (!notamSettings.provider) {
        notams.items = [];
        notams.error = null;
        notams.loading = false;
        notams.lastFetched = null;
        return;
    }
    if (
        (notamSettings.provider === "faa" && !notamSettings.faaApiKey?.trim()) ||
        (notamSettings.provider === "openaip" && !notamSettings.openAipApiKey?.trim())
    ) {
        notams.items = [];
        notams.error = null;
        notams.loading = false;
        notams.lastFetched = null;
        return;
    }
    notams.loading = true;
    notams.error = null;
    notams.items = [];
    try {
        const radiusNm = getNotamRadiusNm();
        let items: NotamItem[] = [];
        switch (notamSettings.provider) {
            case "faa":
                items = await fetchFromFaa(lat, lon, radiusNm, notamSettings.faaApiKey);
                break;
            case "openaip":
                items = await fetchFromOpenAip(
                    lat,
                    lon,
                    radiusNm,
                    notamSettings.openAipApiKey,
                    parseCountryCodes(notamSettings.openAipCountries),
                );
                break;
            default:
                break;
        }
        if (requestId !== notamRequestId) {
            return;
        }
        notams.items = sortNotams(items);
        notams.lastFetched = new Date();
    } catch (err) {
        if (requestId === notamRequestId) {
            notams.error = messageOf(err);
        }
    } finally {
        if (requestId === notamRequestId) {
            notams.loading = false;
        }
    }
}

/** Raw OpenStreetMap elements, so distances are measured from each caller's own launch point. */
type CachedObstacles = { elements: OverpassElement[]; fetchedAt: Date };

/**
 * Lookups are keyed, and queried, at the launch point rounded to 4 decimals, so any point with the
 * same key is at most ~8 m from where the query was centred. The query reaches this much further,
 * so it covers the full radius around every such point.
 */
const OBSTACLE_LOOKUP_MARGIN_M = 15;

/** The Overpass request in flight, if any. */
let pendingObstacleLookup: { key: string; promise: Promise<CachedObstacles> } | null = null;

/**
 * Run at most one Overpass request at a time, as its usage policy asks. A lookup for the location
 * already being fetched joins that request; one for another location waits for it to finish, and
 * is dropped if a newer lookup started meanwhile.
 * @returns null when the lookup was superseded.
 */
async function lookupObstacles(
    keyLat: number,
    keyLon: number,
    key: string,
    requestId: number,
): Promise<CachedObstacles | null> {
    while (pendingObstacleLookup) {
        if (pendingObstacleLookup.key === key) {
            return pendingObstacleLookup.promise;
        }
        await pendingObstacleLookup.promise.catch(() => undefined);
        if (requestId !== obstacleRequestId) {
            return null;
        }
    }
    const pending = {
        key,
        promise: fetchObstacleElements(keyLat, keyLon, OBSTACLE_RADIUS_M + OBSTACLE_LOOKUP_MARGIN_M)
            .then((elements) => {
                const entry = { elements, fetchedAt: new Date() };
                obstacleCache.set(key, entry);
                return entry;
            })
            .finally(() => {
                if (pendingObstacleLookup === pending) {
                    pendingObstacleLookup = null;
                }
            }),
    };
    pendingObstacleLookup = pending;
    return pending.promise;
}

/**
 * Fetch ground obstacles around a location from OpenStreetMap.
 * @param force  query again even when the location is cached, e.g. for a retry.
 */
async function fetchObstacles(lat: number, lon: number, force = false): Promise<void> {
    const requestId = ++obstacleRequestId;
    const keyLat = Number(lat.toFixed(4));
    const keyLon = Number(lon.toFixed(4));
    const key = `${keyLat},${keyLon}`;
    obstacles.error = null;
    const cached = force ? undefined : obstacleCache.get(key);
    if (cached) {
        obstacles.items = parseObstacles(cached.elements, lat, lon, OBSTACLE_RADIUS_M);
        obstacles.lastFetched = cached.fetchedAt;
        obstacles.loading = false;
        return;
    }
    obstacles.items = [];
    obstacles.lastFetched = null;
    obstacles.loading = true;
    try {
        const result = await lookupObstacles(keyLat, keyLon, key, requestId);
        if (result && requestId === obstacleRequestId) {
            obstacles.items = parseObstacles(result.elements, lat, lon, OBSTACLE_RADIUS_M);
            obstacles.lastFetched = result.fetchedAt;
        }
    } catch (err) {
        if (requestId === obstacleRequestId) {
            obstacles.error = messageOf(err);
        }
    } finally {
        if (requestId === obstacleRequestId) {
            obstacles.loading = false;
        }
    }
}

/**
 * Fetch the terrain around a location. A lookup already in flight for the same location is joined.
 * @param force  query again even when the location is cached, e.g. for a retry.
 */
async function fetchTerrainAround(lat: number, lon: number, force = false): Promise<void> {
    const requestId = ++terrainRequestId;
    // Sampled around the rounded point, so the cached profile is the same whichever point asked first.
    const keyLat = Number(lat.toFixed(4));
    const keyLon = Number(lon.toFixed(4));
    const key = `${keyLat},${keyLon}`;
    terrain.error = null;
    const cached = force ? undefined : terrainCache.get(key);
    if (cached) {
        terrain.profile = cached;
        terrain.loading = false;
        return;
    }
    terrain.profile = null;
    terrain.loading = true;
    try {
        let pending = pendingTerrain.get(key);
        if (!pending) {
            pending = fetchTerrain(keyLat, keyLon).finally(() => pendingTerrain.delete(key));
            pendingTerrain.set(key, pending);
        }
        const profile = await pending;
        terrainCache.set(key, profile);
        if (requestId === terrainRequestId) {
            terrain.profile = profile;
        }
    } catch (err) {
        if (requestId === terrainRequestId) {
            terrain.error = messageOf(err);
        }
    } finally {
        if (requestId === terrainRequestId) {
            terrain.loading = false;
        }
    }
}

/**
 * Save the NOTAM settings and fetch again for the current location. Always refetches, so results
 * from the previous provider are cleared even when the new one can't be queried yet (no API key).
 */
async function applyNotamSettings(): Promise<void> {
    persistNotamSettings();
    if (location.latitude !== null && location.longitude !== null) {
        await fetchNotams(location.latitude, location.longitude);
    }
}

async function refreshAll() {
    if (location.latitude === null || location.longitude === null) {
        return;
    }
    const lat = location.latitude;
    const lon = location.longitude;
    updateMagneticDeclination();
    await Promise.allSettled([
        fetchWeather(lat, lon),
        fetchSolarActivity(),
        fetchElevation(lat, lon),
        fetchNotams(lat, lon),
        fetchObstacles(lat, lon),
        fetchTerrainAround(lat, lon),
    ]);
}

// Load saved locations and NOTAM settings once at module init
loadSavedLocations();
loadNotamSettings();

// ── Public API (singleton) ─────────────────────────────────────────────────────

export function usePreflight() {
    return {
        location,
        weather,
        solar,
        mag,
        savedLocations,
        notams,
        notamSettings,
        obstacles,
        terrain,
        terrainAnalysis,
        isLoading,
        launchStatus,
        fetchWeather,
        fetchSolarActivity,
        fetchNotams,
        fetchObstacles,
        fetchTerrain: fetchTerrainAround,
        persistNotamSettings,
        applyNotamSettings,
        useGeolocation,
        useIpGeolocationFallback,
        ipGeolocationConsent,
        setIpGeolocationConsent,
        IP_CONSENT_NEEDED,
        setManualLocation,
        saveCurrentLocation,
        renameSavedLocation,
        deleteSavedLocation,
        applySavedLocation,
        refreshAll,
        formatTime,
        getKpStatus,
        getAirspaceStatus,
        getObstacleStatus,
        getTerrainStatus,
        getWindStatus,
        getVisibilityStatus,
        getPrecipitationStatus,
        getDewPointRisk,
        getUvStatus,
        getBatteryTempStatus,
        getDensityAltitude,
        getDensityAltitudeStatus,
        getFogRisk,
        getWindDirectionLabel,
        WMO_CODES,
        MAX_SAVED_LOCATIONS,
        MAX_LABEL_LENGTH,
    };
}
