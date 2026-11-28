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

import { watch } from "vue";
import { useDisplayUnits, type DisplayUnitSystem } from "@/composables/useDisplayUnits";
import { useDialog } from "@/composables/useDialog";
import { useOsdStore } from "@/stores/osd";
import { useFlightControllerStore } from "@/stores/fc";
import { useConnectionStore } from "@/stores/connection";
import { useNavigationStore } from "@/stores/navigation";
import { useDialogStore } from "@/stores/dialog";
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

// Board/units pairs the user said "No" to this session, so a reboot reconnect does not ask again.
const declined = new Set<string>();

interface CheckRequest {
    force: boolean;
}

let checking = false;
// A request that arrived during a check, run once that check ends.
let queued: CheckRequest | null = null;
// A request that arrived while the OSD tab was still loading, run once it has loaded.
let deferredForTab: CheckRequest | null = null;
let osdTabReady = false;

function merge(pending: CheckRequest | null, request: CheckRequest): CheckRequest {
    return { force: Boolean(pending?.force) || request.force };
}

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

function osdTabOpen(): boolean {
    return useNavigationStore().activeTab === "osd";
}

/**
 * The OSD tab reports when its config has loaded (and when it unloads), so a check made while it
 * is open works from the config the tab holds instead of fetching over the user's edits.
 */
export function setOsdTabReady(ready: boolean): void {
    osdTabReady = ready;
    if (ready && deferredForTab) {
        const request = deferredForTab;
        deferredForTab = null;
        void offerOsdUnitsSync(request);
    }
}

/** Ask, and close the prompt if the FC goes away first. Resolves null when it was not answered. */
async function askToSync(unitsLabel: string): Promise<boolean | null> {
    const dialogStore = useDialogStore();
    const connectionStore = useConnectionStore();
    let dismissed = false;

    const answer = useDialog().showYesNo(
        i18n.getMessage("osdUnitsSyncTitle"),
        i18n.getMessage("osdUnitsSyncText", { units: unitsLabel }),
        { onDismiss: () => (dismissed = true) },
    );
    const prompt = dialogStore.activeDialog;
    const stopWatching = watch(
        () => connectionStore.connectionValid,
        (valid) => {
            if (!valid && dialogStore.activeDialog === prompt) {
                dialogStore.close();
            }
        },
    );

    try {
        const confirmed = await answer;
        return dismissed ? null : confirmed;
    } finally {
        stopWatching();
    }
}

async function checkUnits({ force }: CheckRequest, useTabConfig: boolean): Promise<void> {
    const osdStore = useOsdStore();
    if (!useTabConfig) {
        await osdStore.fetchOsdConfig();
    }

    // Read the preference after the fetch, so a change made while it ran is the one compared.
    const { unitSystem } = useDisplayUnits();
    const system = unitSystem.value;
    const key = boardKey(system);
    if (!force && declined.has(key)) {
        return;
    }

    const target = displayUnitsToOsdUnitMode(system);
    if (!osdStore.state.haveOsdFeature || osdStore.unitMode === null || osdStore.unitMode === target) {
        return;
    }

    // The fetch can finish after a disconnect (its font load is not an MSP request), and the
    // prompt's disconnect watcher only sees a change, so recheck before asking.
    if (!canHaveOsd()) {
        return;
    }

    const unitsLabel = i18n.getMessage(UNIT_LABEL_KEYS[system]);
    const confirmed = await askToSync(unitsLabel);
    if (confirmed === null) {
        // Not answered (disconnect, or another dialog took over): ask again next time.
        return;
    }
    if (!confirmed) {
        declined.add(key);
        return;
    }
    declined.delete(key);

    // A preference changed during the prompt is handled by the check queued behind this one.
    if (!canHaveOsd() || unitSystem.value !== system) {
        return;
    }

    // Pending OSD tab edits keep the units with them, for the tab's own save.
    if (osdTabOpen() && osdStore.dirty) {
        osdStore.unitMode = target;
        return;
    }

    await osdStore.saveUnitMode(target);
    gui_log(i18n.getMessage("osdUnitsSyncDone", { units: unitsLabel }));
}

/**
 * The OSD units live on the flight controller (`osd_units`); the Configurator only has the one
 * Display units preference. When the two differ, offer to write the app's choice to the FC.
 * @param force ask even if the user already declined these units for this board
 */
export async function offerOsdUnitsSync({ force = false } = {}): Promise<void> {
    const request = { force };
    if (checking) {
        queued = merge(queued, request);
        return;
    }
    if (!canHaveOsd()) {
        return;
    }

    const useTabConfig = osdTabOpen();
    if (useTabConfig && !osdTabReady) {
        deferredForTab = merge(deferredForTab, request);
        return;
    }

    checking = true;
    try {
        await checkUnits(request, useTabConfig);
    } catch (error) {
        console.error("Failed to sync OSD units", error);
    } finally {
        checking = false;
        const next = queued;
        queued = null;
        if (next) {
            void offerOsdUnitsSync(next);
        }
    }
}
