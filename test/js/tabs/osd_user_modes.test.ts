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

import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { OSD } from "../../../src/components/tabs/osd/osd";
import { useFlightControllerStore } from "../../../src/stores/fc";
import { API_VERSION_1_49, API_VERSION_1_50 } from "../../../src/js/data_storage";

// Any field chooseFields asks for resolves to a stub carrying its own name
function stubAllDisplayFields(): typeof OSD.ALL_DISPLAY_FIELDS {
    return new Proxy(
        {},
        {
            get: (_target, name) => ({
                name,
                text: name,
                desc: name,
                defaultPosition: -1,
                draw_order: 0,
                positionable: true,
                preview: name,
            }),
        },
    ) as typeof OSD.ALL_DISPLAY_FIELDS;
}

function displayFieldNames(apiVersion: string, buildOptions: string[] = []): string[] {
    const fcStore = useFlightControllerStore();
    fcStore.config.apiVersion = apiVersion;
    fcStore.config.buildOptions = buildOptions;
    OSD.chooseFields();
    return OSD.constants.DISPLAY_FIELDS.map((f) => f.name);
}

const ALL_GATED_OPTIONS = ["USE_GPS", "USE_FLIGHT_PLAN", "USE_OSD_SD", "USE_POSITION_HOLD", "USE_PITOT"];

describe("OSD User Modes Field", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        useFlightControllerStore().resetState();
        OSD.ALL_DISPLAY_FIELDS = stubAllDisplayFields();
    });

    it("is the last field for API 1.50, after every build-gated field", () => {
        const names = displayFieldNames(API_VERSION_1_50, ALL_GATED_OPTIONS);

        expect(names.at(-1)).toEqual("USER_MODES");
        expect(names.indexOf("USER_MODES")).toEqual(names.indexOf("PITOT_AIRSPEED") + 1);
    });

    it("follows BATTERY_PROFILE_NAME for API 1.50 when no build-gated field is present", () => {
        const names = displayFieldNames(API_VERSION_1_50);

        expect(names.indexOf("USER_MODES")).toEqual(names.indexOf("BATTERY_PROFILE_NAME") + 1);
    });

    it("does not shift the build-gated fields", () => {
        const before = displayFieldNames(API_VERSION_1_49, ALL_GATED_OPTIONS);
        const after = displayFieldNames(API_VERSION_1_50, ALL_GATED_OPTIONS);

        expect(after.slice(0, -1)).toEqual(before);
    });

    it("is not listed for API 1.49", () => {
        expect(displayFieldNames(API_VERSION_1_49, ALL_GATED_OPTIONS)).not.toContain("USER_MODES");
    });

    it("has the expected draw_order and preview", () => {
        OSD.data = { ...OSD.data, video_system: 0 };
        OSD.loadDisplayFields();

        const field = OSD.ALL_DISPLAY_FIELDS.USER_MODES;
        expect(field.name).toEqual("USER_MODES");
        expect(field.draw_order).toEqual(625);
        expect(field.preview).toEqual("LED CAM");
        expect(field.positionable).toEqual(true);
    });
});
