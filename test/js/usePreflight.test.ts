import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePreflight, type CurrentWeather } from "../../src/composables/usePreflight";
import { set as setConfig } from "../../src/js/ConfigStorage";
import { IP_GEOLOCATION_CONSENT_KEY } from "../../src/js/utils/ipGeolocation";
import type { NotamItem } from "../../src/js/notam/index";
import * as faa from "../../src/js/notam/faa";
import type { Obstacle } from "../../src/js/obstacles/overpass";
import { TERRAIN_BEARINGS, TERRAIN_RINGS, sampleDistances } from "../../src/js/terrain/terrain";

const preflight = usePreflight();

function calmWeather(overrides: Partial<CurrentWeather> = {}): CurrentWeather {
    return {
        temperature: 20,
        humidity: 50,
        dewPoint: 5,
        apparentTemperature: 20,
        precipitation: 0,
        rain: 0,
        windSpeed: 2,
        windDirection: 0,
        windGusts: 3,
        cloudCover: 10,
        visibility: 20000,
        weatherCode: 0,
        weatherDescription: "preflightWmoClearSky",
        pressure: 1013.25,
        isDay: 1,
        ...overrides,
    };
}

describe("usePreflight launchStatus", () => {
    beforeEach(() => {
        preflight.weather.current = null;
        preflight.solar.kpIndex = null;
        preflight.location.elevation = null;
    });

    it("reports no data until weather or solar data arrives", () => {
        expect(preflight.launchStatus.value.level).toBe("unknown");
        expect(preflight.launchStatus.value.checks).toEqual([]);
    });

    it("takes the worst level across the checks", () => {
        preflight.weather.current = calmWeather({ windGusts: 12 });
        preflight.solar.kpIndex = 1;

        expect(preflight.launchStatus.value.level).toBe("warning");
        expect(preflight.launchStatus.value.label).toBe("preflightStatusWarning");
        expect(preflight.launchStatus.value.checks.map((c) => c.nameKey)).toEqual([
            "preflightCheckWind",
            "preflightCheckVisibility",
            "preflightCheckPrecipitation",
            "preflightCheckBattery",
            "preflightCheckSolar",
        ]);
    });

    it("lists an unknown check without letting it lower a go", () => {
        preflight.weather.current = calmWeather({ visibility: null, precipitation: null, pressure: null });

        const status = preflight.launchStatus.value;
        expect(status.checks.find((c) => c.nameKey === "preflightCheckVisibility")?.level).toBe("unknown");
        expect(status.checks.find((c) => c.nameKey === "preflightCheckPrecipitation")?.level).toBe("unknown");
        expect(status.level).toBe("good");
        expect(status.cssClass).toBe("status-good");
    });
});

describe("usePreflight airspace", () => {
    function airspace(overrides: Partial<NotamItem> = {}): NotamItem {
        return {
            id: "a",
            type: "SUA",
            location: "NL — EHR-1",
            startTime: null,
            endTime: null,
            isPermanent: true,
            lowerAlt: "SFC",
            upperAlt: "FL65",
            body: "Restricted: EHR-1",
            rawText: null,
            source: "openaip",
            containsPoint: true,
            floor: { meters: 0, datum: "GND" },
            severity: "danger",
            ...overrides,
        };
    }

    beforeEach(() => {
        preflight.weather.current = null;
        preflight.solar.kpIndex = null;
        preflight.location.elevation = null;
        preflight.notamSettings.maxHeight = 120;
        preflight.notamSettings.provider = "openaip";
        preflight.notamSettings.openAipApiKey = "key";
        preflight.location.latitude = 52;
        preflight.location.longitude = 5;
        preflight.notams.lastFetched = new Date();
        preflight.notams.items = [];
        preflight.notams.error = null;
        preflight.notams.loading = false;
    });

    afterEach(() => {
        preflight.notams.items = [];
        preflight.notams.lastFetched = null;
        preflight.notamSettings.provider = null;
        preflight.notamSettings.openAipApiKey = "";
        preflight.location.latitude = null;
        preflight.location.longitude = null;
    });

    it("ignores airspace the location is not inside, or that has no position check", () => {
        expect(preflight.getAirspaceStatus(airspace({ containsPoint: false }), null, 120)).toBeNull();
        expect(preflight.getAirspaceStatus(airspace({ containsPoint: undefined }), null, 120)).toBeNull();
    });

    it("reports airspace whose position couldn't be checked as unknown", () => {
        expect(preflight.getAirspaceStatus(airspace({ containsPoint: null }), null, 120)).toMatchObject({
            level: "unknown",
            label: "preflightAirspaceNotChecked",
        });
    });

    it("uses the airspace severity when the floor is below the max height", () => {
        expect(preflight.getAirspaceStatus(airspace(), null, 120)).toMatchObject({
            level: "danger",
            label: "preflightAirspaceOverlap",
        });
    });

    it("says the flight may reach an airspace whose floor is unknown", () => {
        expect(preflight.getAirspaceStatus(airspace({ floor: null }), null, 120)).toMatchObject({
            level: "danger",
            label: "preflightAirspaceMayOverlap",
        });
    });

    it("is good when the floor is above the max height", () => {
        const item = airspace({ floor: { meters: 300, datum: "GND" } });
        expect(preflight.getAirspaceStatus(item, null, 120)).toMatchObject({
            level: "good",
            label: "preflightAirspaceAbove",
        });
        expect(preflight.getAirspaceStatus(item, null, 400)?.level).toBe("danger");
    });

    it("converts an MSL floor to height above ground with the elevation", () => {
        const item = airspace({ floor: { meters: 750, datum: "MSL" } });
        expect(preflight.getAirspaceStatus(item, 500, 120)?.level).toBe("good");
        expect(preflight.getAirspaceStatus(item, 700, 120)?.level).toBe("danger");
    });

    it("needs a pressure margin before a flight-level floor counts as above", () => {
        // FL65 is 1981.2 m on the standard atmosphere.
        const item = airspace({ floor: { meters: 1981.2, datum: "STD" } });
        // 131 m above ground: close enough that a low-pressure day brings it into the flight.
        expect(preflight.getAirspaceStatus(item, 1850, 120)).toMatchObject({
            level: "danger",
            label: "preflightAirspaceMayOverlap",
        });
        // 481 m above ground: clear even with the margin.
        expect(preflight.getAirspaceStatus(item, 1500, 120)?.level).toBe("good");
    });

    it("treats an MSL floor as possibly reaching the ground while the elevation is unknown", () => {
        const item = airspace({ floor: { meters: 750, datum: "MSL" } });
        expect(preflight.getAirspaceStatus(item, null, 120)).toMatchObject({
            level: "danger",
            label: "preflightAirspaceMayOverlap",
        });
    });

    it("adds an airspace launch check with the worst airspace", () => {
        preflight.notams.items = [
            airspace({ id: "ctr", severity: "warning" }),
            airspace({ id: "tma", severity: "warning", floor: { meters: 450, datum: "GND" } }),
            airspace({ id: "p", severity: "danger", containsPoint: false }),
        ];
        const status = preflight.launchStatus.value;
        expect(status.checks).toEqual([
            {
                nameKey: "preflightCheckAirspace",
                level: "warning",
                label: "preflightAirspaceOverlap",
                cssClass: "status-warning",
            },
        ]);
        expect(status.level).toBe("warning");
    });

    it("reports clear when no airspace contains the location", () => {
        preflight.notams.items = [airspace({ containsPoint: false })];
        expect(preflight.launchStatus.value.checks).toEqual([
            {
                nameKey: "preflightCheckAirspace",
                level: "good",
                label: "preflightAirspaceClear",
                cssClass: "status-good",
            },
        ]);
    });

    it("reports clear when OpenAIP finds no airspace", () => {
        expect(preflight.launchStatus.value.checks.map((c) => [c.nameKey, c.label])).toEqual([
            ["preflightCheckAirspace", "preflightAirspaceClear"],
        ]);
    });

    it("reports incomplete instead of clear when some airspace couldn't be checked", () => {
        preflight.notams.items = [
            airspace({ id: "out", containsPoint: false }),
            airspace({ id: "x", containsPoint: null }),
        ];
        expect(preflight.launchStatus.value.checks).toEqual([
            {
                nameKey: "preflightCheckAirspace",
                level: "unknown",
                label: "preflightAirspaceIncomplete",
                cssClass: "status-unknown",
            },
        ]);
    });

    it("keeps the launch status unknown, not go, when the only check is unknown", () => {
        preflight.notams.items = [airspace({ id: "x", containsPoint: null })];
        const status = preflight.launchStatus.value;
        expect(status.checks.map((c) => c.level)).toEqual(["unknown"]);
        expect(status).toMatchObject({ level: "unknown", label: "preflightStatusUnknown", cssClass: "status-unknown" });
    });

    it("still reports a known problem when other airspace couldn't be checked", () => {
        preflight.notams.items = [airspace({ id: "r" }), airspace({ id: "x", containsPoint: null })];
        expect(preflight.launchStatus.value.checks[0]).toMatchObject({
            level: "danger",
            label: "preflightAirspaceOverlap",
        });
    });

    it("skips the check for other providers and without a location", () => {
        preflight.notamSettings.provider = "faa";
        preflight.notams.items = [airspace({ containsPoint: undefined, source: "faa" })];
        expect(preflight.launchStatus.value.checks).toEqual([]);

        preflight.notamSettings.provider = "openaip";
        preflight.notamSettings.openAipApiKey = "";
        preflight.location.latitude = null;
        preflight.location.longitude = null;
        expect(preflight.launchStatus.value).toMatchObject({ checks: [], label: "preflightStatusNoData" });
    });

    it("reports airspace as unchecked without a key, while loading, or after an error", () => {
        const label = () =>
            preflight.launchStatus.value.checks.find((c) => c.nameKey === "preflightCheckAirspace")?.label;
        preflight.notamSettings.openAipApiKey = "";
        expect(label()).toBe("preflightAirspaceNoKey");

        preflight.notamSettings.openAipApiKey = "key";
        preflight.notams.items = [airspace()];
        preflight.notams.loading = true;
        expect(label()).toBe("preflightAirspacePending");

        preflight.notams.loading = false;
        preflight.notams.lastFetched = null;
        expect(label()).toBe("preflightAirspacePending");

        preflight.notams.lastFetched = new Date();

        preflight.notams.loading = false;
        preflight.notams.error = "OpenAIP API error: 500";
        expect(preflight.launchStatus.value.checks).toEqual([
            {
                nameKey: "preflightCheckAirspace",
                level: "unknown",
                label: "preflightAirspaceNotChecked",
                cssClass: "status-unknown",
            },
        ]);
    });

    it("doesn't report go with good weather while airspace is unchecked, loading or failed", () => {
        preflight.weather.current = calmWeather();
        preflight.notams.items = [airspace({ id: "x", containsPoint: null })];
        expect(preflight.launchStatus.value).toMatchObject({ level: "unknown", label: "preflightStatusUnknown" });

        preflight.notams.items = [];
        preflight.notams.error = "OpenAIP API error: 403";
        expect(preflight.launchStatus.value).toMatchObject({ level: "unknown", label: "preflightStatusUnknown" });

        preflight.notams.error = null;
        preflight.notams.loading = true;
        expect(preflight.launchStatus.value).toMatchObject({ level: "unknown", label: "preflightStatusUnknown" });
    });

    it("keeps a known problem when airspace is unchecked", () => {
        preflight.weather.current = calmWeather({ windGusts: 12 });
        preflight.notams.items = [airspace({ id: "x", containsPoint: null })];
        expect(preflight.launchStatus.value).toMatchObject({ level: "warning", label: "preflightStatusWarning" });
    });
});

describe("usePreflight obstacles", () => {
    function obstacle(distance: number, id = `node/${distance}`): Obstacle {
        return { id, kind: "mast", name: null, distance, height: null, voltage: null };
    }

    function stubOverpass(elements: unknown[]) {
        const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ elements }) });
        vi.stubGlobal("fetch", fetchMock);
        return fetchMock;
    }

    beforeEach(() => {
        preflight.weather.current = null;
        preflight.solar.kpIndex = null;
        preflight.notams.items = [];
        preflight.obstacles.items = [];
        preflight.obstacles.error = null;
        preflight.obstacles.loading = false;
        preflight.obstacles.lastFetched = null;
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        preflight.obstacles.items = [];
        preflight.obstacles.lastFetched = null;
    });

    it("rates obstacles by the nearest one", () => {
        expect(preflight.getObstacleStatus([])).toMatchObject({ level: "good", label: "preflightObstaclesNone" });
        expect(preflight.getObstacleStatus([obstacle(250)])).toMatchObject({
            level: "moderate",
            label: "preflightObstaclesNearby",
        });
        expect(preflight.getObstacleStatus([obstacle(80), obstacle(250)])).toMatchObject({
            level: "warning",
            label: "preflightObstaclesClose",
        });
    });

    it("adds a launch check once obstacles are fetched", () => {
        expect(preflight.launchStatus.value.checks).toEqual([]);

        preflight.obstacles.items = [obstacle(80)];
        preflight.obstacles.lastFetched = new Date();
        expect(preflight.launchStatus.value.checks).toEqual([
            {
                nameKey: "preflightCheckObstacles",
                level: "warning",
                label: "preflightObstaclesClose",
                cssClass: "status-warning",
            },
        ]);

        preflight.obstacles.error = "busy";
        expect(preflight.launchStatus.value.checks).toEqual([]);
    });

    it("fetches each location once and refetches when forced", async () => {
        const fetchMock = stubOverpass([{ type: "node", id: 7, lat: 10.0001, lon: 20, tags: { man_made: "mast" } }]);

        await preflight.fetchObstacles(10, 20);
        expect(preflight.obstacles.items.map((o) => o.id)).toEqual(["node/7"]);
        const fetchedAt = preflight.obstacles.lastFetched;
        expect(fetchedAt).toBeInstanceOf(Date);

        preflight.obstacles.items = [];
        preflight.obstacles.lastFetched = null;
        await preflight.fetchObstacles(10, 20);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(preflight.obstacles.items.map((o) => o.id)).toEqual(["node/7"]);
        expect(preflight.obstacles.lastFetched).toBe(fetchedAt);

        await preflight.fetchObstacles(10, 20, true);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("measures distances from each launch point, even when they share a lookup", async () => {
        // Both points round to (14.0000, 24.0000) and are ~9 m apart. One mast 100 m north of the
        // first point, another 495 m south of the second (~504 m from the first).
        const mPerDegLat = 111_320;
        const first = { lat: 14.00004, lon: 24 };
        const second = { lat: 13.99996, lon: 24 };
        const fetchMock = stubOverpass([
            { type: "node", id: 1, lat: first.lat + 100 / mPerDegLat, lon: 24, tags: { man_made: "mast" } },
            { type: "node", id: 2, lat: second.lat - 495 / mPerDegLat, lon: 24, tags: { man_made: "mast" } },
        ]);

        await preflight.fetchObstacles(first.lat, first.lon);
        const query = (fetchMock.mock.calls[0][1].body as URLSearchParams).get("data");
        expect(query).toContain("(around:515,14.00000,24.00000)");
        // node/2 is beyond 500 m from this point, so it's left out here but not below.
        expect(preflight.obstacles.items.map((o) => [o.id, Math.round(o.distance)])).toEqual([["node/1", 100]]);

        await preflight.fetchObstacles(second.lat, second.lon);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(preflight.obstacles.items.map((o) => [o.id, Math.round(o.distance)])).toEqual([
            ["node/1", 109],
            ["node/2", 495],
        ]);
    });

    /** A fetch whose responses resolve only when released, in call order. */
    function stubDeferredOverpass() {
        const releases: (() => void)[] = [];
        const fetchMock = vi.fn(
            (_url: string, _init: RequestInit) =>
                new Promise((resolve) => {
                    releases.push(() => resolve({ ok: true, status: 200, json: async () => ({ elements: [] }) }));
                }),
        );
        vi.stubGlobal("fetch", fetchMock);
        return { fetchMock, release: (i: number) => releases[i]() };
    }

    it("joins a pending lookup for the same location", async () => {
        const { fetchMock, release } = stubDeferredOverpass();
        const first = preflight.fetchObstacles(30, 40);
        const second = preflight.fetchObstacles(30, 40);
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        release(0);
        await Promise.all([first, second]);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(preflight.obstacles.lastFetched).toBeInstanceOf(Date);
    });

    it("never runs two Overpass requests at once, and drops a superseded queued lookup", async () => {
        const { fetchMock, release } = stubDeferredOverpass();
        const first = preflight.fetchObstacles(31, 41);
        const superseded = preflight.fetchObstacles(32, 42);
        const latest = preflight.fetchObstacles(33, 43);
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

        release(0);
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
        const query = (fetchMock.mock.calls[1][1].body as URLSearchParams).get("data");
        expect(query).toContain("33.00000,43.00000");

        release(1);
        await Promise.all([first, superseded, latest]);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(preflight.obstacles.loading).toBe(false);
        expect(preflight.obstacles.lastFetched).toBeInstanceOf(Date);
    });

    it("keeps the error and no items when the request fails", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 502 }));

        await preflight.fetchObstacles(11, 21);

        expect(preflight.obstacles.error).toMatch(/busy/);
        expect(preflight.obstacles.items).toEqual([]);
        expect(preflight.obstacles.loading).toBe(false);
    });
});

describe("usePreflight NOTAM provider change", () => {
    const faaItem = (): NotamItem => ({
        id: "faa-1",
        type: "TFR",
        location: "KXYZ",
        startTime: null,
        endTime: null,
        isPermanent: false,
        lowerAlt: null,
        upperAlt: null,
        body: "TFR",
        rawText: null,
        source: "faa",
    });

    beforeEach(() => {
        preflight.weather.current = null;
        preflight.solar.kpIndex = null;
        preflight.setManualLocation(40, -100);
        preflight.notamSettings.provider = "faa";
        preflight.notamSettings.faaApiKey = "faa-key";
        preflight.notamSettings.openAipApiKey = "";
    });

    afterEach(() => {
        vi.restoreAllMocks();
        preflight.notamSettings.provider = null;
        preflight.notamSettings.faaApiKey = "";
        preflight.notams.items = [];
        preflight.notams.lastFetched = null;
        preflight.location.latitude = null;
        preflight.location.longitude = null;
    });

    function expectNoAirspaceResult() {
        expect(preflight.notams.items).toEqual([]);
        expect(preflight.notams.lastFetched).toBeNull();
        expect(preflight.notams.loading).toBe(false);
        // OpenAIP without a key: no result, so the check says why instead of reading clear.
        expect(preflight.launchStatus.value.checks.map((c) => [c.nameKey, c.label])).toEqual([
            ["preflightCheckAirspace", "preflightAirspaceNoKey"],
        ]);
    }

    it("drops an FAA request still in flight when switching to OpenAIP without a key", async () => {
        let resolveFaa: (items: NotamItem[]) => void = () => {};
        vi.spyOn(faa, "fetchFromFaa").mockReturnValue(new Promise((resolve) => (resolveFaa = resolve)));
        const pending = preflight.fetchNotams(40, -100);

        preflight.notamSettings.provider = "openaip";
        await preflight.applyNotamSettings();
        resolveFaa([faaItem()]);
        await pending;

        expectNoAirspaceResult();
    });

    it("clears finished FAA results when switching to OpenAIP without a key", async () => {
        vi.spyOn(faa, "fetchFromFaa").mockResolvedValue([faaItem()]);
        await preflight.fetchNotams(40, -100);
        expect(preflight.notams.items).toHaveLength(1);

        preflight.notamSettings.provider = "openaip";
        await preflight.applyNotamSettings();

        expectNoAirspaceResult();
    });
});

describe("usePreflight status helpers", () => {
    it("classifies wind by the stronger of speed and gusts", () => {
        expect(preflight.getWindStatus(3, 13).level).toBe("warning");
        expect(preflight.getWindStatus(null, undefined).level).toBe("good");
    });

    it("computes density altitude only when every input is present", () => {
        expect(preflight.getDensityAltitude(null, 1013.25, 15)).toBeNull();
        expect(preflight.getDensityAltitude(0, 1013.25, 15)).toBe(0);
    });

    it("labels wind direction by the nearest of 16 compass points", () => {
        expect(preflight.getWindDirectionLabel(0)).toBe("N");
        expect(preflight.getWindDirectionLabel(350)).toBe("N");
        expect(preflight.getWindDirectionLabel(null)).toBe("");
    });
});

describe("IP geolocation consent", () => {
    beforeEach(() => {
        preflight.setIpGeolocationConsent(false);
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue({ ok: true, json: async () => ({ latitude: "-27.47", longitude: "153.02" }) }),
        );
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("needs consent before the IP fallback", async () => {
        await expect(preflight.useIpGeolocationFallback()).rejects.toThrow("IP_CONSENT_NEEDED");
    });

    it("honours consent granted from another tab after load", async () => {
        setConfig({ [IP_GEOLOCATION_CONSENT_KEY]: true });

        await preflight.useIpGeolocationFallback();

        expect(preflight.ipGeolocationConsent.value).toBe(true);
        expect(preflight.location.source).toBe("ip");
    });
});

describe("usePreflight flight-window weather", () => {
    it("keeps zero values and the selected location's timezone", async () => {
        const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue({
            ok: true,
            json: async () => ({
                timezone: "Pacific/Kiritimati",
                current: {},
                daily: {
                    time: [],
                    daylight_duration: [0],
                    uv_index_max: [0],
                    temperature_2m_max: [0],
                    temperature_2m_min: [0],
                },
                hourly: { time: [] },
            }),
        } as Response);
        try {
            await preflight.fetchWeather(1.87, -157.4);
            expect(preflight.weather.timezone).toBe("Pacific/Kiritimati");
            expect(preflight.weather.daily).toMatchObject({
                daylightDuration: 0,
                uvIndexMax: 0,
                temperatureMax: 0,
                temperatureMin: 0,
            });
            expect(String(fetch.mock.calls[0][0])).toContain("timezone=auto");
        } finally {
            fetch.mockRestore();
        }
    });
});

describe("usePreflight terrain", () => {
    const flatRays = () =>
        Array.from({ length: TERRAIN_BEARINGS }, () => Array.from({ length: TERRAIN_RINGS }, () => 10));

    beforeEach(() => {
        preflight.weather.current = null;
        preflight.solar.kpIndex = null;
        preflight.notams.items = [];
        preflight.obstacles.lastFetched = null;
        preflight.notamSettings.maxHeight = 120;
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        preflight.terrain.profile = null;
        preflight.terrain.error = null;
    });

    it("rates terrain by height first, then line of sight", () => {
        preflight.terrain.profile = { launch: 10, distances: sampleDistances(), rays: flatRays() };
        // Change the terrain through the reactive state, so the checks recompute.
        const rays = preflight.terrain.profile.rays;
        expect(preflight.launchStatus.value.checks).toEqual([
            {
                nameKey: "preflightCheckTerrain",
                level: "good",
                label: "preflightTerrainClear",
                cssClass: "status-good",
            },
        ]);

        rays[3][2] = 70;
        expect(preflight.launchStatus.value.checks[0]).toMatchObject({
            level: "moderate",
            label: "preflightTerrainBlocked",
        });

        rays[5][4] = 140;
        expect(preflight.launchStatus.value.checks[0]).toMatchObject({
            level: "warning",
            label: "preflightTerrainAboveFlight",
        });

        // A higher flight clears the hill.
        preflight.notamSettings.maxHeight = 400;
        expect(preflight.launchStatus.value.checks[0]).toMatchObject({ level: "good" });
    });

    it("fetches each location once, refetches when forced, and keeps errors", async () => {
        const fetchMock = vi.fn(async (url: string) => {
            const count = new URL(url).searchParams.get("latitude")!.split(",").length;
            return { ok: true, status: 200, json: async () => ({ elevation: Array.from({ length: count }, () => 5) }) };
        });
        vi.stubGlobal("fetch", fetchMock);

        // A function, so the null assignments below don't narrow the type.
        const launch = () => preflight.terrain.profile?.launch;
        await preflight.fetchTerrain(12, 22);
        expect(launch()).toBe(5);
        const calls = fetchMock.mock.calls.length;

        preflight.terrain.profile = null;
        await preflight.fetchTerrain(12, 22);
        expect(fetchMock).toHaveBeenCalledTimes(calls);
        expect(launch()).toBe(5);

        await preflight.fetchTerrain(12, 22, true);
        expect(fetchMock).toHaveBeenCalledTimes(2 * calls);

        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500 }));
        await preflight.fetchTerrain(13, 23);
        expect(preflight.terrain.error).toBe("Terrain request failed: 500");
        expect(preflight.terrain.profile).toBeNull();
        expect(preflight.terrain.loading).toBe(false);
    });

    it("joins a lookup in flight for the same location, and retries after a failure", async () => {
        const fetchMock = vi.fn(async (url: string) => {
            const count = new URL(url).searchParams.get("latitude")!.split(",").length;
            return { ok: true, status: 200, json: async () => ({ elevation: Array.from({ length: count }, () => 7) }) };
        });
        vi.stubGlobal("fetch", fetchMock);

        // ~9 m apart, same key: one lookup, sampled around the rounded point.
        await Promise.all([preflight.fetchTerrain(15.00004, 25), preflight.fetchTerrain(14.99996, 25)]);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get("latitude")!.split(",")[0]).toBe("15.00000");
        expect(preflight.terrain.profile?.launch).toBe(7);

        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503 }));
        await preflight.fetchTerrain(16, 26);
        expect(preflight.terrain.error).toBe("Terrain request failed: 503");

        vi.stubGlobal("fetch", fetchMock);
        await preflight.fetchTerrain(16, 26, true);
        expect(preflight.terrain.error).toBeNull();
        expect(preflight.terrain.profile?.launch).toBe(7);
    });
});

describe("usePreflight stored settings", () => {
    afterEach(() => {
        setConfig({
            preflight_notam_provider: null,
            preflight_notam_faa_api_key: "",
            preflight_notam_openaip_api_key: "",
            preflight_openaip_countries: "",
        });
        vi.resetModules();
    });

    it("ignores stored values of the wrong type", async () => {
        setConfig({
            preflight_notam_provider: "nope",
            preflight_notam_faa_api_key: 7,
            preflight_notam_openaip_api_key: { key: "x" },
            preflight_openaip_countries: 42,
        });
        vi.resetModules();
        const { usePreflight: freshPreflight } = await import("../../src/composables/usePreflight");
        expect(freshPreflight().notamSettings).toMatchObject({
            provider: null,
            faaApiKey: "",
            openAipApiKey: "",
            openAipCountries: "",
        });
    });

    it("keeps valid stored values", async () => {
        setConfig({ preflight_notam_provider: "openaip", preflight_openaip_countries: "CH, AT" });
        vi.resetModules();
        const { usePreflight: freshPreflight } = await import("../../src/composables/usePreflight");
        expect(freshPreflight().notamSettings).toMatchObject({ provider: "openaip", openAipCountries: "CH, AT" });
    });
});
