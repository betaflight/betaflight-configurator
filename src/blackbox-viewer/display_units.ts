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

import { useDisplayUnits } from "../composables/useDisplayUnits";
import { useSettingsStore } from "./stores/settings";

/** How the viewer shows GPS speed: 1 m/s, 2 km/h, 3 mph. */
export type SpeedUnits = 1 | 2 | 3;
/** How the viewer shows altitude: 1 metres, 2 feet. */
export type AltitudeUnits = 1 | 2;

/**
 * Speed in the app-wide display units: km/h for metric, mph for imperial and british. The viewer's
 * own "Speed in m/s" switch overrides both, for reading speeds against physics or other tools.
 */
export function viewerSpeedUnits(): SpeedUnits {
    if (useSettingsStore().userSettings.speedInMetersPerSecond) {
        return 1;
    }
    return useDisplayUnits().isMetric.value ? 2 : 3;
}

/** Altitude in the app-wide display units: feet for imperial, metres for metric and british. */
export function viewerAltitudeUnits(): AltitudeUnits {
    return useDisplayUnits().usesMetricLength.value ? 1 : 2;
}
