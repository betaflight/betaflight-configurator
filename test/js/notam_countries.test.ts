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

import { describe, expect, it } from "vitest";
import { countriesNear, parseCountryCodes } from "../../src/js/notam/countries";

describe("countriesNear", () => {
    it("finds the country of a location far from any border", async () => {
        expect(await countriesNear(51, 10, 10_000)).toEqual(["DE"]);
    });

    it("includes neighbours within the radius", async () => {
        // Lake Constance, where Germany, Austria and Switzerland meet.
        expect(await countriesNear(47.6, 9.4, 46_000)).toEqual(expect.arrayContaining(["AT", "CH", "DE"]));
    });

    it("lists territories and their country, but not groupings like EU or UN", async () => {
        const codes = await countriesNear(36.14, -5.35, 20_000);
        expect(codes).toEqual(expect.arrayContaining(["ES", "GB", "GI"]));
        for (const group of ["EU", "UN", "EA", "FX"]) {
            expect(codes).not.toContain(group);
        }
        expect(codes.every((code) => /^[A-Z]{2}$/.test(code))).toBe(true);
    });

    it("looks across the antimeridian", async () => {
        // East of 180°, the nearest land is New Zealand's Kermadec Islands, just west of it.
        expect(await countriesNear(-29.3, 179.9, 195_000)).toContain("NZ");
    });

    it("returns nothing over open sea", async () => {
        expect(await countriesNear(40, -40, 10_000)).toEqual([]);
    });
});

describe("parseCountryCodes", () => {
    it("accepts commas, spaces and lower case, and drops anything that isn't a two-letter code", () => {
        expect(parseCountryCodes(" nl, de;ch  NLD x 12 de")).toEqual(["CH", "DE", "NL"]);
        expect(parseCountryCodes("")).toEqual([]);
    });
});
