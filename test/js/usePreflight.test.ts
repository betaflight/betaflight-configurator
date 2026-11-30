import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePreflight, type CurrentWeather } from "../../src/composables/usePreflight";
import { set as setConfig } from "../../src/js/ConfigStorage";
import { IP_GEOLOCATION_CONSENT_KEY } from "../../src/js/utils/ipGeolocation";
import type { NotamItem } from "../../src/js/notam/index";
import * as faa from "../../src/js/notam/faa";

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
        preflight.notams.lastFetched = new Date();
        preflight.notams.items = [];
        preflight.notams.error = null;
        preflight.notams.loading = false;
    });

    afterEach(() => {
        preflight.notams.items = [];
        preflight.notams.lastFetched = null;
        preflight.notamSettings.provider = null;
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

    it("skips the check for other providers, while loading, or after an error", () => {
        preflight.notamSettings.provider = "faa";
        preflight.notams.items = [airspace({ containsPoint: undefined, source: "faa" })];
        expect(preflight.launchStatus.value.checks).toEqual([]);

        preflight.notamSettings.provider = "openaip";
        preflight.notams.items = [airspace()];
        preflight.notams.loading = true;
        expect(preflight.launchStatus.value.checks).toEqual([]);

        preflight.notams.loading = false;
        preflight.notams.error = "OpenAIP API error: 500";
        expect(preflight.launchStatus.value.checks).toEqual([]);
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
        expect(preflight.launchStatus.value.checks).toEqual([]);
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
