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
import { CHART_UNITS_PREF, useSettingsStore } from "../../src/blackbox-viewer/stores/settings";
import { defaultUserSettings } from "../../src/blackbox-viewer/user_settings_data";

const stored = () => JSON.parse(localStorage.getItem("userSettings") ?? "null");

describe("blackbox settings store", () => {
    beforeEach(() => {
        localStorage.clear();
        setActivePinia(createPinia());
    });

    it("starts from the defaults when nothing is stored", () => {
        expect(useSettingsStore().userSettings).toEqual(defaultUserSettings);
    });

    it("merges stored settings over the defaults, one level deep", () => {
        localStorage.setItem(
            "userSettings",
            JSON.stringify({ stickMode: 1, craft: { left: "1%" }, retiredSetting: true }),
        );

        const { userSettings } = useSettingsStore();

        expect(userSettings.stickMode).toBe(1);
        expect(userSettings.craft).toEqual({ ...defaultUserSettings.craft, left: "1%" });
        expect(userSettings.legendUnits).toBe(defaultUserSettings.legendUnits);
        // Unknown keys from an older version are kept as they are.
        expect((userSettings as unknown as Record<string, unknown>).retiredSetting).toBe(true);
    });

    it("drops the speed and altitude units older versions stored, which now follow the app", () => {
        localStorage.setItem("userSettings", JSON.stringify({ speedUnits: 1, altitudeUnits: 2, stickMode: 1 }));

        const { userSettings } = useSettingsStore();

        expect(userSettings).not.toHaveProperty("speedUnits");
        expect(userSettings).not.toHaveProperty("altitudeUnits");
        expect(userSettings.speedInMetersPerSecond).toBe(false);
        expect(userSettings.stickMode).toBe(1);
        expect(stored()).not.toHaveProperty("speedUnits");
        expect(stored()).not.toHaveProperty("altitudeUnits");
        expect(stored().stickMode).toBe(1);
    });

    it("records the units the saved graph bounds were in when it drops the old unit settings", () => {
        localStorage.setItem("userSettings", JSON.stringify({ speedUnits: 2, altitudeUnits: 2 }));

        useSettingsStore();

        // Distances were charted in metres whatever the altitude unit.
        expect(JSON.parse(localStorage.getItem(CHART_UNITS_PREF)!)).toEqual({
            speedUnits: 2,
            altitudeUnits: 2,
            distanceUnits: 1,
        });
    });

    it("keeps the recorded graph units if they are already there", () => {
        localStorage.setItem(CHART_UNITS_PREF, JSON.stringify({ speedUnits: 3, altitudeUnits: 1 }));
        localStorage.setItem("userSettings", JSON.stringify({ speedUnits: 2 }));

        useSettingsStore();

        expect(JSON.parse(localStorage.getItem(CHART_UNITS_PREF)!)).toEqual({ speedUnits: 3, altitudeUnits: 1 });
    });

    it("does not let a stored setting change the defaults", () => {
        localStorage.setItem("userSettings", JSON.stringify({ craft: { left: "1%" } }));

        useSettingsStore();

        expect(defaultUserSettings.craft.left).toBe("15%");
    });

    it("persists one setting, or all of them", () => {
        const settings = useSettingsStore();

        settings.saveSetting("drawSticks", false);
        expect(settings.userSettings.drawSticks).toBe(false);
        expect(stored().drawSticks).toBe(false);

        settings.saveAll({ stickMode: 1, gapless: true });
        expect(stored()).toMatchObject({ drawSticks: false, stickMode: 1, gapless: true });
    });
});
