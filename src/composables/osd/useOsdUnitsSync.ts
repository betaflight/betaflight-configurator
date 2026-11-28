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

import { useDisplayUnits, type DisplayUnitSystem } from "@/composables/useDisplayUnits";
import { useDialog } from "@/composables/useDialog";
import { useOsdStore } from "@/stores/osd";
import { useFlightControllerStore } from "@/stores/fc";
import { useConnectionStore } from "@/stores/connection";
import { useNavigationStore } from "@/stores/navigation";
import { OSD_CONSTANTS } from "@/components/tabs/osd/osd_constants";
import { i18n } from "@/js/localization";
import { gui_log } from "@/js/gui_log";

const UNIT_LABEL_KEYS: Record<DisplayUnitSystem, string> = {
    imperial: "displayUnitsImperial",
    metric: "displayUnitsMetric",
    british: "displayUnitsBritish",
};

/** Maps the app's display units to the firmware `osd_units` value (UNIT_IMPERIAL/METRIC/BRITISH). */
export function displayUnitsToOsdUnitMode(system: DisplayUnitSystem): number {
    return OSD_CONSTANTS.UNIT_TYPES.indexOf(system.toUpperCase());
}

// The board and units the user last said "No" to, so a reboot reconnect does not ask again.
let declined: string | null = null;
let checking = false;

function boardKey(system: DisplayUnitSystem): string {
    return `${useFlightControllerStore().config.uid.join(":")}/${system}`;
}

function canHaveOsd(): boolean {
    const connectionStore = useConnectionStore();
    const fcStore = useFlightControllerStore();
    return (
        connectionStore.connectionValid &&
        !connectionStore.virtualMode &&
        fcStore.config.boardType !== 0 &&
        useNavigationStore().allowedTabs.includes("osd")
    );
}

function osdTabHasEdits(): boolean {
    return useNavigationStore().activeTab === "osd" && useOsdStore().dirty;
}

/**
 * The OSD units live on the flight controller (`osd_units`); the Configurator only has the one
 * Display units preference. When the two differ, offer to write the app's choice to the FC.
 * @param force ask even if the user already declined these units for this board
 */
export async function offerOsdUnitsSync({ force = false } = {}): Promise<void> {
    if (checking || !canHaveOsd()) {
        return;
    }

    const { unitSystem } = useDisplayUnits();
    const system = unitSystem.value;
    if (!force && declined === boardKey(system)) {
        return;
    }

    const osdStore = useOsdStore();
    checking = true;
    try {
        // An open OSD tab with pending edits keeps them; the sync then joins that pending save.
        const pendingTabEdits = osdTabHasEdits();
        if (!pendingTabEdits) {
            await osdStore.fetchOsdConfig();
        }

        const target = displayUnitsToOsdUnitMode(system);
        if (!osdStore.state.haveOsdFeature || osdStore.unitMode === null || osdStore.unitMode === target) {
            return;
        }

        const unitsLabel = i18n.getMessage(UNIT_LABEL_KEYS[system]);
        const confirmed = await useDialog().showYesNo(
            i18n.getMessage("osdUnitsSyncTitle"),
            i18n.getMessage("osdUnitsSyncText", { units: unitsLabel }),
        );
        if (!confirmed) {
            declined = boardKey(system);
            return;
        }
        declined = null;

        if (!canHaveOsd()) {
            return;
        }

        if (pendingTabEdits || osdTabHasEdits()) {
            osdStore.unitMode = target;
            return;
        }

        await osdStore.saveUnitMode(target);
        gui_log(i18n.getMessage("osdUnitsSyncDone", { units: unitsLabel }));
    } catch (error) {
        console.error("Failed to sync OSD units", error);
    } finally {
        checking = false;
    }
}
