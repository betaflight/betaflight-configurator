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

import { computed, shallowRef, watch } from "vue";
import { useMavlinkStore } from "../stores/mavlink";

/**
 * A confirmation for a vehicle command that belongs to the vehicle it was asked about. If the link adopts
 * another vehicle before the user confirms, the question is withdrawn: the answer was about the old one.
 */
export function useMavlinkConfirmation<Action extends string>() {
    const mavlink = useMavlinkStore();
    // vehicleId also changes when another aircraft reuses the old one's ids.
    const vehicleKey = computed(() => (mavlink.vehicle ? mavlink.vehicleId : null));
    const pending = shallowRef<{ action: Action; vehicle: number } | null>(null);

    watch(vehicleKey, (key) => {
        if (pending.value && pending.value.vehicle !== key) {
            pending.value = null;
        }
    });

    /** The action awaiting confirmation, or null. */
    const confirming = computed(() => pending.value?.action ?? null);

    function ask(action: Action): void {
        pending.value = vehicleKey.value ? { action, vehicle: vehicleKey.value } : null;
    }

    function cancel(): void {
        pending.value = null;
    }

    /** Ends the question; returns its action only while the same vehicle is still selected. */
    function take(): Action | null {
        const asked = pending.value;
        pending.value = null;
        return asked && asked.vehicle === vehicleKey.value ? asked.action : null;
    }

    return { confirming, ask, cancel, take };
}
