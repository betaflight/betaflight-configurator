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

import MSP from "@/js/msp";
import MSPCodes from "@/js/msp/MSPCodes";
import { mspHelper } from "@/js/msp/MSPHelper";
import { isMspCancelled } from "@/js/msp/mspErrors";
import { useSaving } from "@/composables/useSaving";
import { useReboot } from "@/composables/useReboot";
import { useFlightControllerStore } from "@/stores/fc";
import type { ServoRule } from "@/stores/fc.types";

/**
 * Live-preview and save paths for the Servos tab.
 * @param marshalServoConfigs copies the tab's edits into fcStore.servoConfig; runs before every send
 * @param markClean moves the tab's dirty baseline; only called after a successful persist
 */
export function useServosSave(marshalServoConfigs: () => void, markClean: () => void) {
    const { isSaving, runSave } = useSaving();
    const { saveToEeprom } = useReboot();

    // Counts marshals into fcStore.servoConfig, so a failure can tell whether a newer write owns the store.
    let storeWrites = 0;

    // The output layout reads fcStore.servoConfig, so after a failed send it must match the FC
    // again. Servos are sent one at a time and the FC may hold any mix of old and new values, so
    // read them back rather than guess. A write made while the read is out was sent after it, so
    // the read's reply is older than that write: put the tab's values back on top.
    const reconcileWithFc = async () => {
        const write = storeWrites;
        try {
            await MSP.promise(MSPCodes.MSP_SERVO_CONFIGURATIONS);
        } catch (error) {
            if (!isMspCancelled(error)) {
                console.error("Failed to re-read servo configuration", error);
            }
            return;
        }
        if (write !== storeWrites) {
            marshalServoConfigs();
        }
    };

    // Live-mode preview: push the current servo config to the FC without persisting.
    // sendServoConfigurations is error-aware/async; this is fire-and-forget preview, so
    // ignore a benign queue-clear cancellation on tab switch but still log genuine failures.
    // Only the newest write reconciles; an older failure is superseded by the write after it.
    const updateServos = () => {
        marshalServoConfigs();
        const write = ++storeWrites;
        mspHelper.sendServoConfigurations().catch((error) => {
            if (!isMspCancelled(error)) {
                console.error("Failed to update servo configuration", error);
            }
            if (write === storeWrites) {
                return reconcileWithFc();
            }
        });
    };

    /**
     * Persist the servo config, and the servo mixer rules when `mixerRules` is given
     * (every rule slot, so removed rules are cleared).
     */
    const saveServoConfig = (mixerRules: ServoRule[] | null = null) =>
        runSave(async () => {
            marshalServoConfigs();
            storeWrites++;
            try {
                await mspHelper.sendServoConfigurations();
            } catch (error) {
                await reconcileWithFc();
                throw error;
            }
            if (mixerRules) {
                useFlightControllerStore().servoRules = mixerRules;
                await mspHelper.sendServoMixRules();
            }
            await saveToEeprom();
            // saveToEeprom() already emits the shared "EEPROM saved" toast; servosEepromSave
            // resolved to the same string, so it's dropped here to avoid a duplicate.
            markClean();
        });

    return { updateServos, saveServoConfig, isSaving };
}
