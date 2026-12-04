import { afterEach, describe, expect, it, vi } from "vitest";
import {
    classifyFromQcode,
    getNotamStatus,
    sortNotams,
    parseNotamDate,
    nmToKm,
    kmToNm,
} from "../../src/js/notam/index";
import { extractNotam } from "../../src/js/notam/faa";
import {
    normalise as normaliseOpenAip,
    formatAlt,
    fetchFromOpenAip,
    clearOpenAipCache,
    toAirspaceFloor,
} from "../../src/js/notam/openaip";

describe("classifyFromQcode", () => {
    it("returns NOTAM for null or empty", () => {
        expect(classifyFromQcode(null)).toBe("NOTAM");
        expect(classifyFromQcode("")).toBe("NOTAM");
        expect(classifyFromQcode(undefined)).toBe("NOTAM");
    });

    it("classifies TFR Q-codes", () => {
        expect(classifyFromQcode("QRTCA")).toBe("TFR");
        expect(classifyFromQcode("QRTCL")).toBe("TFR");
        expect(classifyFromQcode("QRTCS")).toBe("TFR");
        expect(classifyFromQcode("KZLA/QRTCA/IV/NBO/A/000/999")).toBe("TFR");
    });

    it("classifies SUA Q-codes", () => {
        expect(classifyFromQcode("QRSAS")).toBe("SUA");
        expect(classifyFromQcode("QRSSA")).toBe("SUA");
    });

    it("classifies SNOWTAM", () => {
        expect(classifyFromQcode("QSNTW")).toBe("SNOWTAM");
        expect(classifyFromQcode("SNOWTAM")).toBe("SNOWTAM");
    });

    it("classifies ASHTAM", () => {
        expect(classifyFromQcode("QASHTW")).toBe("ASHTAM");
        expect(classifyFromQcode("ASHTAM")).toBe("ASHTAM");
    });

    it("returns NOTAM for unrecognised codes", () => {
        expect(classifyFromQcode("QMXLC")).toBe("NOTAM");
        expect(classifyFromQcode("QOBCE")).toBe("NOTAM");
    });
});

describe("parseNotamDate", () => {
    it("returns null for null or empty", () => {
        expect(parseNotamDate(null)).toBeNull();
        expect(parseNotamDate("")).toBeNull();
        expect(parseNotamDate(undefined)).toBeNull();
    });

    it("returns null for PERM", () => {
        expect(parseNotamDate("PERM")).toBeNull();
        expect(parseNotamDate("perm")).toBeNull();
    });

    it("parses ICAO YYMMDDHHMM format", () => {
        const d = parseNotamDate("2403151300");
        expect(d).toBeInstanceOf(Date);
        expect(d?.getUTCFullYear()).toBe(2024);
        expect(d?.getUTCMonth()).toBe(2); // March = 2 (zero-indexed)
        expect(d?.getUTCDate()).toBe(15);
        expect(d?.getUTCHours()).toBe(13);
        expect(d?.getUTCMinutes()).toBe(0);
    });

    it("parses ISO 8601 format", () => {
        const d = parseNotamDate("2024-06-01T12:00:00Z");
        expect(d).toBeInstanceOf(Date);
        expect(d?.getUTCFullYear()).toBe(2024);
        expect(d?.getUTCMonth()).toBe(5); // June
        expect(d?.getUTCDate()).toBe(1);
    });

    it("returns null for unparseable strings", () => {
        expect(parseNotamDate("not-a-date")).toBeNull();
    });
});

describe("getNotamStatus", () => {
    const past = new Date(Date.now() - 3_600_000);
    const future = new Date(Date.now() + 3_600_000);
    const farFuture = new Date(Date.now() + 7_200_000);

    it("returns active when now is between start and end", () => {
        expect(getNotamStatus({ startTime: past, endTime: future, isPermanent: false })).toBe("active");
    });

    it("returns future when start is in the future", () => {
        expect(getNotamStatus({ startTime: future, endTime: farFuture, isPermanent: false })).toBe("future");
    });

    it("returns expired when end is in the past", () => {
        const olderPast = new Date(Date.now() - 7_200_000);
        expect(getNotamStatus({ startTime: olderPast, endTime: past, isPermanent: false })).toBe("expired");
    });

    it("returns active for permanent NOTAMs with past start", () => {
        expect(getNotamStatus({ startTime: past, endTime: null, isPermanent: true })).toBe("active");
    });

    it("returns future for permanent NOTAMs with future start", () => {
        expect(getNotamStatus({ startTime: future, endTime: null, isPermanent: true })).toBe("future");
    });

    it("returns active when endTime is null and startTime is null", () => {
        expect(getNotamStatus({ startTime: null, endTime: null, isPermanent: false })).toBe("active");
    });
});

describe("sortNotams", () => {
    const past = new Date(Date.now() - 3_600_000);
    const future = new Date(Date.now() + 3_600_000);
    const farFuture = new Date(Date.now() + 7_200_000);
    const farPast = new Date(Date.now() - 7_200_000);

    const active = { id: "A", startTime: past, endTime: future, isPermanent: false };
    const futureItem = { id: "B", startTime: future, endTime: farFuture, isPermanent: false };
    const expired = { id: "C", startTime: farPast, endTime: past, isPermanent: false };

    it("orders active before future before expired", () => {
        const sorted = sortNotams([expired, futureItem, active]);
        expect(sorted[0].id).toBe("A");
        expect(sorted[1].id).toBe("B");
        expect(sorted[2].id).toBe("C");
    });

    it("does not mutate the original array", () => {
        const items = [expired, futureItem, active];
        sortNotams(items);
        expect(items[0].id).toBe("C");
    });
});

describe("unit conversions", () => {
    it("nmToKm converts correctly", () => {
        expect(nmToKm(1)).toBeCloseTo(1.852, 3);
        expect(nmToKm(25)).toBeCloseTo(46.3, 1);
    });

    it("kmToNm converts correctly", () => {
        expect(kmToNm(1.852)).toBeCloseTo(1, 3);
        expect(kmToNm(46.3)).toBeCloseTo(25, 1);
    });

    it("round-trips correctly", () => {
        expect(kmToNm(nmToKm(25))).toBeCloseTo(25, 5);
    });
});

describe("FAA extractNotam", () => {
    it("maps standard FAA response structure", () => {
        const props = {
            coreNOTAMData: {
                notam: {
                    number: "1/2345",
                    location: "KLAX",
                    selectionCode: "QOBCE",
                    effectiveStart: "2403151300",
                    effectiveEnd: "2404151300",
                    minimumFL: 0,
                    maximumFL: 50,
                },
                notamTranslation: [{ type: "ICAO", simpleText: "NOTAM body text" }],
            },
        };
        const item = extractNotam(props);
        expect(item.id).toBe("1/2345");
        expect(item.location).toBe("KLAX");
        expect(item.type).toBe("NOTAM");
        expect(item.body).toBe("NOTAM body text");
        expect(item.startTime).toBeInstanceOf(Date);
        expect(item.endTime).toBeInstanceOf(Date);
        expect(item.lowerAlt).toBe("0");
        expect(item.upperAlt).toBe("50");
        expect(item.rawText).toBe("NOTAM body text");
        expect(item.source).toBe("faa");
    });

    it("handles missing translations by falling back to core.text", () => {
        const props = {
            coreNOTAMData: {
                notam: { number: "2/0001", text: "core text fallback" },
                notamTranslation: [],
            },
        };
        expect(extractNotam(props).body).toBe("core text fallback");
    });

    it("handles PERM end date", () => {
        const props = {
            coreNOTAMData: {
                notam: { number: "3/0001", effectiveEnd: "PERM" },
                notamTranslation: [],
            },
        };
        const item = extractNotam(props);
        expect(item.isPermanent).toBe(true);
        expect(item.endTime).toBeNull();
    });

    it("handles null/missing properties gracefully", () => {
        const item = extractNotam({});
        expect(item.id).toBe("Unknown");
        expect(item.source).toBe("faa");
    });

    it("classifies TFR from selectionCode", () => {
        const props = {
            coreNOTAMData: {
                notam: { number: "T/001", selectionCode: "QRTCA" },
                notamTranslation: [],
            },
        };
        expect(extractNotam(props).type).toBe("TFR");
    });
});

// OpenAIP v2 enums: unit 0 m, 1 ft, 6 FL; referenceDatum 0 GND, 1 MSL, 2 STD;
// type 1 Restricted, 2 Danger, 3 Prohibited, 4 CTR, 7 TMA, 10 FIR, 14 MATZ, 18 Warning.
describe("OpenAIP formatAlt", () => {
    it("formats flight level", () => {
        expect(formatAlt({ value: 100, unit: 6, referenceDatum: 2 })).toBe("FL100");
    });

    it("formats ground level as surface", () => {
        expect(formatAlt({ value: 0, unit: 1, referenceDatum: 0 })).toBe("SFC");
        expect(formatAlt({ value: 0, unit: 0, referenceDatum: 0 })).toBe("SFC");
    });

    it("formats feet MSL", () => {
        expect(formatAlt({ value: 3000, unit: 1, referenceDatum: 1 })).toBe("3000ft MSL");
    });

    it("formats feet above ground", () => {
        expect(formatAlt({ value: 500, unit: 1, referenceDatum: 0 })).toBe("500ft AGL");
    });

    it("formats metres", () => {
        expect(formatAlt({ value: 150, unit: 0, referenceDatum: 0 })).toBe("150m AGL");
        expect(formatAlt({ value: 900, unit: 0, referenceDatum: 1 })).toBe("900m MSL");
    });

    it("does not label a standard pressure limit as above ground", () => {
        expect(formatAlt({ value: 0, unit: 1, referenceDatum: 2 })).toBe("0ft STD");
    });

    it("returns null for null input", () => {
        expect(formatAlt(null)).toBeNull();
    });
});

describe("OpenAIP normalise", () => {
    it("maps a restricted airspace feature to a NotamItem", () => {
        const raw = {
            _id: "abc123",
            type: 1,
            name: "Restricted Area R-99",
            country: "US",
            lowerLimit: { value: 0, unit: 1, referenceDatum: 0 },
            upperLimit: { value: 3000, unit: 1, referenceDatum: 1 },
        };
        const item = normaliseOpenAip(raw);
        expect(item.id).toBe("abc123");
        expect(item.type).toBe("SUA");
        expect(item.location).toBe("US — Restricted Area R-99");
        expect(item.body).toBe("Restricted: Restricted Area R-99");
        expect(item.isPermanent).toBe(true);
        expect(item.lowerAlt).toBe("SFC");
        expect(item.upperAlt).toBe("3000ft MSL");
        expect(item.source).toBe("openaip");
    });

    it.each([
        [1, "Restricted"],
        [2, "Danger"],
        [3, "Prohibited"],
        [4, "CTR"],
        [7, "TMA"],
        [14, "MATZ"],
        [18, "Warning"],
    ])("labels type %i as %s", (type, label) => {
        expect(normaliseOpenAip({ type, name: "X" }).body).toBe(`${label}: X`);
    });

    it("uses name as id when _id is absent", () => {
        const raw = { type: 2, name: "Danger Area D-7" };
        const item = normaliseOpenAip(raw);
        expect(item.id).toBe("Danger Area D-7");
    });

    it("returns null start and end times (permanent airspace)", () => {
        const item = normaliseOpenAip({ type: 3, name: "P-1" });
        expect(item.startTime).toBeNull();
        expect(item.endTime).toBeNull();
    });
});

describe("OpenAIP toAirspaceFloor", () => {
    it("keeps metres and converts feet", () => {
        expect(toAirspaceFloor({ value: 150, unit: 0, referenceDatum: 0 })).toEqual({ meters: 150, datum: "GND" });
        expect(toAirspaceFloor({ value: 1000, unit: 1, referenceDatum: 1 })).toEqual({ meters: 304.8, datum: "MSL" });
    });

    it("tags flight levels and other standard-pressure limits as STD", () => {
        expect(toAirspaceFloor({ value: 65, unit: 6, referenceDatum: 2 })).toEqual({ meters: 1981.2, datum: "STD" });
        expect(toAirspaceFloor({ value: 1000, unit: 1, referenceDatum: 2 })).toEqual({ meters: 304.8, datum: "STD" });
    });

    it("returns null for a missing or unknown limit", () => {
        expect(toAirspaceFloor(null)).toBeNull();
        expect(toAirspaceFloor({ value: 100, unit: 3, referenceDatum: 0 })).toBeNull();
    });

    it("returns null for a missing or unknown datum, except for flight levels", () => {
        expect(toAirspaceFloor({ value: 1000, unit: 1 })).toBeNull();
        expect(toAirspaceFloor({ value: 300, unit: 0, referenceDatum: 7 })).toBeNull();
        expect(toAirspaceFloor({ value: 65, unit: 6 })).toEqual({ meters: 1981.2, datum: "STD" });
    });
});

describe("OpenAIP normalise geometry", () => {
    const square = {
        type: "Polygon",
        coordinates: [
            [
                [5, 52],
                [6, 52],
                [6, 53],
                [5, 53],
                [5, 52],
            ],
        ],
    };

    it("records whether the search point is inside", () => {
        const raw = { type: 3, name: "P-1", geometry: square, lowerLimit: { value: 0, unit: 1, referenceDatum: 0 } };
        expect(normaliseOpenAip(raw, { lat: 52.5, lon: 5.5 }).containsPoint).toBe(true);
        expect(normaliseOpenAip(raw, { lat: 51.5, lon: 5.5 }).containsPoint).toBe(false);
    });

    it("leaves containsPoint unknown for malformed geometry instead of throwing", () => {
        const raw = { type: 3, name: "P-1", geometry: { type: "Polygon", coordinates: [null] } };
        expect(normaliseOpenAip(raw, { lat: 52.5, lon: 5.5 }).containsPoint).toBeNull();
    });

    it("leaves containsPoint unknown without a point or geometry", () => {
        expect(normaliseOpenAip({ type: 3, name: "P-1", geometry: square }).containsPoint).toBeNull();
        expect(normaliseOpenAip({ type: 3, name: "P-1" }, { lat: 52.5, lon: 5.5 }).containsPoint).toBeNull();
    });

    it("sets the floor and severity", () => {
        const item = normaliseOpenAip({ type: 4, name: "CTR", lowerLimit: { value: 0, unit: 1, referenceDatum: 0 } });
        expect(item.floor).toEqual({ meters: 0, datum: "GND" });
        expect(item.severity).toBe("warning");
        expect(normaliseOpenAip({ type: 1, name: "R" }).severity).toBe("danger");
        expect(normaliseOpenAip({ type: 3, name: "P" }).severity).toBe("danger");
        expect(normaliseOpenAip({ type: 18, name: "W" }).severity).toBe("moderate");
    });
});

describe("OpenAIP fetchFromOpenAip", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        clearOpenAipCache();
    });

    /** Every request answers with the same single page. */
    function stubFetch(items: unknown[]) {
        const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ items, totalPages: 1 }) });
        vi.stubGlobal("fetch", fetchMock);
        return fetchMock;
    }

    /** One response per page. */
    function stubPages(pages: unknown[][]) {
        const fetchMock = vi.fn();
        for (const items of pages) {
            fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ items, totalPages: pages.length }) });
        }
        vi.stubGlobal("fetch", fetchMock);
        return fetchMock;
    }

    const urls = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.map(([url]) => new URL(url));

    /** A square of `size` degrees with its south-west corner at (lat, lon). */
    function square(lat: number, lon: number, size: number) {
        return {
            type: "Polygon",
            coordinates: [
                [
                    [lon, lat],
                    [lon + size, lat],
                    [lon + size, lat + size],
                    [lon, lat + size],
                    [lon, lat],
                ],
            ],
        };
    }

    it("asks for the country, never the coordinates", async () => {
        const fetchMock = stubFetch([]);
        await fetchFromOpenAip(52.1, 5.1, 5, "key");
        const [url] = urls(fetchMock);
        expect(url.searchParams.get("country")).toBe("NL");
        for (const blocked of ["pos", "dist", "bbox"]) {
            expect(url.searchParams.has(blocked)).toBe(false);
        }
        expect(url.search).not.toContain("52.1");
    });

    it("asks for every country within the search radius near a border", async () => {
        const fetchMock = stubFetch([]);
        // Aachen, 25 NM (46 km): Belgium, Germany and the Netherlands.
        await fetchFromOpenAip(50.776, 6.084, 25, "key");
        expect(urls(fetchMock).map((url) => url.searchParams.get("country"))).toEqual(["BE", "DE", "NL"]);
    });

    it("reports an error instead of clear airspace when no country is near", async () => {
        const fetchMock = stubFetch([]);
        await expect(fetchFromOpenAip(40, -40, 5, "key")).rejects.toThrow(/No country found/);
        expect(fetchMock).not.toHaveBeenCalled();
        // A country set by the user still works there.
        await expect(fetchFromOpenAip(40, -40, 5, "key", ["PT"])).resolves.toEqual([]);
    });

    it("adds the countries given to those found near the location", async () => {
        const fetchMock = stubFetch([]);
        await fetchFromOpenAip(52.1, 5.1, 5, "key", ["DE", "NL", "LU"]);
        expect(urls(fetchMock).map((url) => url.searchParams.get("country"))).toEqual(["NL", "DE", "LU"]);
    });

    it("requests only the relevant airspace types", async () => {
        const fetchMock = stubFetch([]);
        await fetchFromOpenAip(52.1, 5.1, 5, "key");
        expect(urls(fetchMock)[0].searchParams.getAll("type")).toEqual(["1", "2", "3", "4", "7", "14", "18"]);
    });

    it("keeps airspace containing the location or within the radius, and drops the rest", async () => {
        stubFetch([
            { _id: "inside", type: 1, name: "Inside", geometry: square(52, 5, 0.2) },
            // 0.1 degree east of 5.1 at 52.1 N is ~6.8 km, inside a 5 NM (9.3 km) radius.
            { _id: "near", type: 2, name: "Near", geometry: square(52.0, 5.2, 0.2) },
            // ~20 km away.
            { _id: "far", type: 3, name: "Far", geometry: square(52.0, 5.4, 0.2) },
            { _id: "nogeom", type: 3, name: "No geometry" },
        ]);
        const items = await fetchFromOpenAip(52.1, 5.1, 5, "key", ["NL"]);
        expect(items.map((item) => [item.id, item.containsPoint])).toEqual([
            ["inside", true],
            ["near", false],
            ["nogeom", null],
        ]);
    });

    it("drops airspace types that are not relevant", async () => {
        stubFetch([
            { _id: "fir", type: 10, name: "Amsterdam FIR" },
            { _id: "r", type: 1, name: "EHR-1" },
            { _id: "other", type: 0, name: "Other" },
        ]);
        const items = await fetchFromOpenAip(52.1, 5.1, 5, "key", ["NL"]);
        expect(items.map((item) => item.id)).toEqual(["r"]);
    });

    it("lists airspace shared by two countries once", async () => {
        stubFetch([{ _id: "shared", type: 1, name: "Shared" }]);
        const items = await fetchFromOpenAip(52.1, 5.1, 5, "key", ["DE", "NL"]);
        expect(items.map((item) => item.id)).toEqual(["shared"]);
    });

    it("reads every page of results", async () => {
        const fetchMock = stubPages([
            [{ _id: "a", type: 1, name: "A" }],
            [{ _id: "b", type: 3, name: "B" }],
            [{ _id: "c", type: 4, name: "C" }],
        ]);
        const items = await fetchFromOpenAip(52.1, 5.1, 5, "key", ["NL"]);
        expect(fetchMock).toHaveBeenCalledTimes(3);
        expect(urls(fetchMock).map((url) => url.searchParams.get("page"))).toEqual(["1", "2", "3"]);
        expect(items.map((item) => item.id)).toEqual(["a", "b", "c"]);
    });

    it("reuses a country for later lookups and joins a request in flight", async () => {
        const fetchMock = stubFetch([{ _id: "a", type: 1, name: "A" }]);
        await Promise.all([
            fetchFromOpenAip(52.1, 5.1, 5, "key", ["NL"]),
            fetchFromOpenAip(52.2, 5.2, 5, "key", ["NL"]),
        ]);
        await fetchFromOpenAip(52.3, 5.3, 5, "key", ["NL"]);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("refuses a result far larger than expected", async () => {
        const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ items: [], totalPages: 21 }) });
        vi.stubGlobal("fetch", fetchMock);
        await expect(fetchFromOpenAip(52.1, 5.1, 5, "key", ["NL"])).rejects.toThrow(/more airspace for NL/);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("fails rather than returning a partial list when a later page fails, and retries next time", async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce({ ok: true, json: async () => ({ items: [{ type: 1, name: "A" }], totalPages: 2 }) })
            .mockResolvedValueOnce({ ok: false, status: 500 })
            .mockResolvedValue({ ok: true, json: async () => ({ items: [], totalPages: 1 }) });
        vi.stubGlobal("fetch", fetchMock);
        await expect(fetchFromOpenAip(52.1, 5.1, 5, "key", ["NL"])).rejects.toThrow("500");
        await expect(fetchFromOpenAip(52.1, 5.1, 5, "key", ["NL"])).resolves.toEqual([]);
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it.each([
        { items: [{ _id: "a", type: 1 }], totalPages: "2" },
        { items: [{ _id: "a", type: 1 }] },
        { items: [{ _id: "a", type: 1 }], totalPages: 0 },
        { items: [{ _id: "a", type: 1 }], totalPages: 1.5 },
    ])("rejects a page without a usable page count: %j", async (body) => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => body }));
        await expect(fetchFromOpenAip(52.1, 5.1, 5, "key", ["NL"])).rejects.toThrow("Unexpected response from OpenAIP");
    });

    it("accepts an empty result that reports 0 pages", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue({ ok: true, json: async () => ({ items: [], totalPages: 0 }) }),
        );
        await expect(fetchFromOpenAip(52.1, 5.1, 5, "key", ["NL"])).resolves.toEqual([]);
    });

    it.each([[[null]], [[{ _id: "a", name: "No type" }]], [["x"]]])(
        "rejects unreadable records without caching them: %j",
        async (items) => {
            const fetchMock = vi
                .fn()
                .mockResolvedValueOnce({ ok: true, json: async () => ({ items, totalPages: 1 }) })
                .mockResolvedValue({ ok: true, json: async () => ({ items: [], totalPages: 1 }) });
            vi.stubGlobal("fetch", fetchMock);
            await expect(fetchFromOpenAip(52.1, 5.1, 5, "key")).rejects.toThrow("Unexpected response from OpenAIP");
            await expect(fetchFromOpenAip(52.1, 5.1, 5, "key")).resolves.toEqual([]);
        },
    );

    it("doesn't join a request made with a different API key", async () => {
        const fetchMock = vi.fn((_url: string, init: RequestInit) => {
            const key = (init.headers as Record<string, string>)["x-openaip-api-key"];
            return Promise.resolve(
                key === "old"
                    ? { ok: false, status: 401 }
                    : { ok: true, json: async () => ({ items: [{ _id: "a", type: 1 }], totalPages: 1 }) },
            );
        });
        vi.stubGlobal("fetch", fetchMock);
        const [old, fixed] = await Promise.allSettled([
            fetchFromOpenAip(52.1, 5.1, 5, "old"),
            fetchFromOpenAip(52.1, 5.1, 5, "new"),
        ]);
        expect(old.status).toBe("rejected");
        expect(fixed).toMatchObject({ status: "fulfilled", value: [expect.objectContaining({ id: "a" })] });
    });

    it("keeps records without an id, even when they share a name", async () => {
        stubFetch([
            { type: 1, name: "Same", geometry: square(52, 5, 0.2) },
            { type: 1, name: "Same", geometry: square(52.0, 5.4, 0.2) },
            { type: 3, name: "Same" },
        ]);
        const items = await fetchFromOpenAip(52.1, 5.1, 5, "key", ["NL"]);
        // The far one is filtered by distance; the other two remain.
        expect(items.map((item) => [item.body, item.containsPoint])).toEqual([
            ["Restricted: Same", true],
            ["Prohibited: Same", null],
        ]);
    });

    it.each([{ items: null, totalPages: 1 }, {}, null])("rejects a page without an item list: %j", async (body) => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => body }));
        await expect(fetchFromOpenAip(52.1, 5.1, 5, "key", ["NL"])).rejects.toThrow("Unexpected response from OpenAIP");
    });

    it("accepts an empty item list", async () => {
        stubFetch([]);
        expect(await fetchFromOpenAip(52.1, 5.1, 5, "key", ["NL"])).toEqual([]);
    });

    it("accepts a bare array response", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => [{ _id: "a", type: 1 }] }));
        expect((await fetchFromOpenAip(52.1, 5.1, 5, "key", ["NL"])).map((item) => item.id)).toEqual(["a"]);
    });

    it("times out when the response body stalls", async () => {
        vi.useFakeTimers();
        try {
            // Resolved once the body read is stalled, i.e. after the timeout has been set; the
            // country lookup before it may still be loading its data.
            let bodyStalled: () => void = () => {};
            const stalled = new Promise<void>((resolve) => (bodyStalled = resolve));
            const fetchMock = vi.fn((_url: string, init: RequestInit) =>
                Promise.resolve({
                    ok: true,
                    json: () =>
                        new Promise((_resolve, reject) => {
                            init.signal?.addEventListener("abort", () =>
                                reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
                            );
                            bodyStalled();
                        }),
                }),
            );
            vi.stubGlobal("fetch", fetchMock);
            const result = expect(fetchFromOpenAip(52.1, 5.1, 5, "key", ["NL"])).rejects.toThrow("timed out");
            await stalled;
            await vi.advanceTimersByTimeAsync(15_000);
            await result;
        } finally {
            vi.useRealTimers();
        }
    });
});
