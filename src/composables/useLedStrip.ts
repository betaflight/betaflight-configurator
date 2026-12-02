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

import { ref, computed, toRaw } from "vue";
import { useFlightControllerStore } from "@/stores/fc";
import { useConnectionStore } from "@/stores/connection";
import MSP from "@/js/msp";
import MSPCodes, { MSP2TextType } from "@/js/msp/MSPCodes";
import { mspHelper } from "@/js/msp/MSPHelper";
import semver from "semver";
import { API_VERSION_1_46 } from "@/js/data_storage";
import { useReboot } from "@/composables/useReboot";
import type { LedColor, LedConfigValues, LedStripEntry, LedStripProfile } from "@/stores/fc.types";

export const LED_PROFILE_RACE = 0;
export const LED_PROFILE_BEACON = 1;
export const LED_PROFILE_STATUS = 2;
export const LED_BLINK_PATTERN_ALTERNATE = 1;
export const LED_BLINK_PATTERN_BEACON = 3;
const LED_BLINK_PATTERN_DOUBLE_DEPRECATED = 2;
const PROFILE_I18N_KEYS = ["ledStripProfileRace", "ledStripProfileBeacon", "ledStripProfileStatus"];

function cloneLedData<T>(data: T): T {
    // Pinia wraps store arrays as reactive proxies; structuredClone cannot clone them.
    return JSON.parse(JSON.stringify(toRaw(data ?? ([] as T))));
}

function createEmptyProfile(): LedStripProfile {
    return {
        strip: [],
        colors: [],
        modeColors: [],
        brightness: 0,
        larsonFreq: 0,
        rainbowDelta: 0,
        rainbowFreq: 0,
        blinkPeriod: 0,
        blinkOnMs: 0,
        blinkPattern: 0,
        blinkFlashMs: 0,
        blinkGapMs: 0,
        blinkPauseMs: 0,
    };
}

function migrateBlinkPattern(pattern: number) {
    return pattern === LED_BLINK_PATTERN_DOUBLE_DEPRECATED ? LED_BLINK_PATTERN_BEACON : pattern;
}

/** One cell of the LED strip tab's 16x16 grid. `wireNumber` is "" when the cell is not wired. */
export interface LedGridCell {
    wireNumber: string;
    functions: string[];
    directions: string[];
    colorIndex: number;
}

export interface LedModeColorSelection {
    mode: number;
    direction: number;
}

// Helper functions moved to outer scope
function getGridPosition(index: number) {
    const gridNumber = index + 1;
    const row = Math.ceil(gridNumber / 16) - 1;
    let col = ((gridNumber / 16) % 1) * 16 - 1;
    if (col < 0) {
        col = 15;
    }
    return { x: col, y: row };
}

function buildUsedWireNumbers(gridState: LedGridCell[]) {
    const usedWireNumbers: number[] = [];
    gridState.forEach((led) => {
        const wireNumber = Number.parseInt(led.wireNumber, 10);
        if (wireNumber >= 0 && !Number.isNaN(wireNumber)) {
            usedWireNumbers.push(wireNumber);
        }
    });
    usedWireNumbers.sort((a, b) => a - b);
    return usedWireNumbers;
}

function hsvToColor(input: LedColor | undefined) {
    if (!input) {
        return "";
    }

    let HSV = { h: Number(input.h), s: Number(input.s), v: Number(input.v) };

    if (HSV.s === 0 && HSV.v === 0) {
        return "";
    }

    HSV = { h: HSV.h, s: 1 - HSV.s / 255, v: HSV.v / 255 };

    const HSL = { h: 0, s: 0, l: 0 };
    HSL.h = HSV.h;
    HSL.l = ((2 - HSV.s) * HSV.v) / 2;

    if (HSL.l && HSL.l < 1) {
        if (HSL.l < 0.5) {
            HSL.s = (HSV.s * HSV.v) / (HSL.l * 2);
        } else {
            HSL.s = (HSV.s * HSV.v) / (2 - HSL.l * 2);
        }
    }

    return `hsl(${HSL.h},${HSL.s * 100}%,${HSL.l * 100}%)`;
}

function areModifiersActive(activeFunction: string) {
    return ["function-c", "function-a", "function-f"].includes(activeFunction);
}

function areOverlaysActive(activeFunction: string) {
    const activeFunctions = [
        "",
        "function-c",
        "function-a",
        "function-f",
        "function-p",
        "function-e",
        "function-u",
        "function-s",
        "function-l",
        "function-r",
        "function-y",
        "function-o",
        "function-b",
        "function-g",
    ];
    return activeFunctions.includes(activeFunction);
}

function isWarningActive(activeFunction: string) {
    const inactiveFunctions = ["function-l", "function-s", "function-g"];
    return !inactiveFunctions.includes(activeFunction);
}

function isVtxActive(activeFunction: string) {
    const activeFunctions = ["function-v", "function-c", "function-a", "function-f"];
    return activeFunctions.includes(activeFunction);
}

function syncWorkingStateToProfile(fcStore: ReturnType<typeof useFlightControllerStore>, profileIndex: number) {
    const current = fcStore.ledStripProfiles[profileIndex] ?? createEmptyProfile();
    fcStore.ledStripProfiles[profileIndex] = {
        ...current,
        strip: cloneLedData(fcStore.ledStrip),
        colors: cloneLedData(fcStore.ledColors),
        modeColors: cloneLedData(fcStore.ledModeColors),
    };
}

function applyProfileToWorkingState(fcStore: ReturnType<typeof useFlightControllerStore>, profileIndex: number) {
    const profile = fcStore.ledStripProfiles[profileIndex] ?? createEmptyProfile();
    fcStore.ledStrip = cloneLedData(profile.strip);
    fcStore.ledColors = cloneLedData(profile.colors);
    fcStore.ledModeColors = cloneLedData(profile.modeColors);
}

export function useLedStrip() {
    const fcStore = useFlightControllerStore();
    const wireMode = ref(false);
    const selectedColorIndex = ref<number | null>(null);
    const selectedModeColor = ref<LedModeColorSelection | null>(null);
    const selectedLeds = ref(new Set<number>());

    const directions = ["n", "e", "s", "w", "u", "d"];
    const functions = ["i", "w", "f", "a", "t", "r", "c", "g", "s", "b", "l", "o", "y"];
    const baseFuncs = ["c", "f", "a", "l", "s", "g", "r", "p", "e", "u"];

    // Filter overlays based on API version
    let overlays = ["t", "y", "o", "b", "v", "i", "w"];
    if (semver.lt(fcStore.config.apiVersion, API_VERSION_1_46)) {
        overlays = overlays.filter((x) => x !== "y");
    }

    const ledStrip = computed(() => fcStore.ledStrip);
    const ledColors = computed(() => fcStore.ledColors);
    const ledModeColors = computed(() => fcStore.ledModeColors);
    const ledConfigValues = computed(() => fcStore.ledConfigValues);
    const multiProfileSupported = computed(() => fcStore.ledStripMultiProfileSupported);
    const profileNames = computed(() => fcStore.ledStripProfileNames);
    const activeFlightProfile = computed({
        get: () => fcStore.ledStripProfile ?? LED_PROFILE_STATUS,
        set: (value: number) => {
            fcStore.ledStripProfile = value;
        },
    });
    const editProfile = ref(LED_PROFILE_STATUS);

    // Save configuration to flight controller. Error/cancellation handling and the isSaving
    // state are owned by the caller's runSave() (useSaving); this only issues the MSP writes
    // and persists to EEPROM.
    async function saveConfig() {
        const { saveToEeprom } = useReboot();

        if (fcStore.ledStripMultiProfileSupported) {
            syncWorkingStateToProfile(fcStore, editProfile.value);
            for (let i = 0; i < fcStore.ledStripProfileCount; i++) {
                const profile = fcStore.ledStripProfiles[i];
                if (profile) {
                    await mspHelper.sendLedStripProfileConfig(i, profile);
                }
            }
            for (let i = 0; i < fcStore.ledStripProfileCount; i++) {
                await mspHelper.sendLedStripProfileName(i, fcStore.ledStripProfileNames[i] ?? "");
            }
            await mspHelper.sendLedStripConfig(fcStore.ledStripProfile ?? LED_PROFILE_STATUS);
            if (fcStore.ledStripAdvanced !== false) {
                await mspHelper.sendLedStripColors();
                await mspHelper.sendLedStripModeColors();
            }
        } else {
            await mspHelper.sendLedStripConfig();
            if (fcStore.ledStripAdvanced !== false) {
                await mspHelper.sendLedStripColors();
                await mspHelper.sendLedStripModeColors();
            }
        }

        if (semver.gte(fcStore.config.apiVersion, API_VERSION_1_46)) {
            await mspHelper.saveLedStripConfigValues();
        }

        await saveToEeprom();
    }

    // Load LED configuration data
    async function loadData(options?: { preserveEditProfile?: number }) {
        if (!useConnectionStore().virtualMode) fcStore.ledConfigValuesLoaded = false;
        await MSP.promise(MSPCodes.MSP_LED_STRIP_CONFIG, false);
        if (fcStore.ledStripAdvanced === null || fcStore.ledStripProfile === null || fcStore.ledStrip.length === 0) {
            throw new Error("LED strip configuration was not loaded");
        }

        if (semver.gte(fcStore.config.apiVersion, API_VERSION_1_46)) {
            await MSP.promise(MSPCodes.MSP2_GET_LED_STRIP_CONFIG_VALUES, false);
            if (!fcStore.ledConfigValuesLoaded) throw new Error("LED config values were not loaded");
        }

        if (useConnectionStore().virtualMode) {
            editProfile.value = options?.preserveEditProfile ?? LED_PROFILE_STATUS;
            if (fcStore.ledStripMultiProfileSupported) {
                applyProfileToWorkingState(fcStore, editProfile.value);
            }
            return;
        }

        if (fcStore.ledStripAdvanced !== false) {
            try {
                await MSP.promise(MSPCodes.MSP2_GET_LED_STRIP_PROFILE_COUNT, false);
            } catch {
                fcStore.ledStripProfileCount = 1;
                fcStore.ledStripMultiProfileSupported = false;
            }
        }

        if (fcStore.ledStripMultiProfileSupported) {
            for (let i = 0; i < fcStore.ledStripProfileCount; i++) {
                await MSP.promise(MSPCodes.MSP2_GET_LED_STRIP_PROFILE_CONFIG, [i]);
            }
            for (let i = 0; i < fcStore.ledStripProfileCount; i++) {
                fcStore.ledStripProfileNameRequest = i;
                try {
                    await MSP.promise(MSPCodes.MSP2_GET_TEXT, [MSP2TextType.LED_STRIP_PROFILE_NAME, i]);
                } catch {
                    fcStore.ledStripProfileNames[i] = fcStore.ledStripProfileNames[i] ?? "";
                }
            }
            editProfile.value = options?.preserveEditProfile ?? LED_PROFILE_STATUS;
            applyProfileToWorkingState(fcStore, editProfile.value);
        } else if (fcStore.ledStripAdvanced !== false) {
            await MSP.promise(MSPCodes.MSP_LED_COLORS, false);
            await MSP.promise(MSPCodes.MSP_LED_STRIP_MODECOLOR, false);
            syncWorkingStateToProfile(fcStore, LED_PROFILE_STATUS);
            editProfile.value = LED_PROFILE_STATUS;
        }
    }

    // Find LED at specific grid coordinates
    function findLed(x: number, y: number) {
        for (let ledIndex = 0; ledIndex < fcStore.ledStrip.length; ledIndex++) {
            const led = fcStore.ledStrip[ledIndex];
            if (led.x === x && led.y === y) {
                return { index: ledIndex, led };
            }
        }
        return undefined;
    }

    // Build LED strip from grid state
    function buildLedStripFromGrid(gridState: LedGridCell[]) {
        const ledStripLength = fcStore.ledStrip.length;
        const newLedStrip: LedStripEntry[] = [];

        gridState.forEach((led, index) => {
            if (led.functions.length > 0 && led.wireNumber !== "") {
                const { x, y } = getGridPosition(index);
                newLedStrip[Number(led.wireNumber)] = {
                    x,
                    y,
                    directions: led.directions.join(""),
                    functions: led.functions.join(""),
                    color: led.colorIndex,
                };
            }
        });

        // Fill empty slots with default LED
        const defaultLed: LedStripEntry = {
            x: 0,
            y: 0,
            directions: "",
            functions: "",
            color: 0,
        };

        for (let i = 0; i < ledStripLength; i++) {
            if (!newLedStrip[i]) {
                newLedStrip[i] = { ...defaultLed };
            }
        }

        fcStore.ledStrip = newLedStrip;
    }

    // Get next available wire number
    function getNextWireNumber(gridState: LedGridCell[]) {
        const usedWireNumbers = buildUsedWireNumbers(gridState);
        let nextWireNumber = 0;
        for (; nextWireNumber < usedWireNumbers.length; nextWireNumber++) {
            if (usedWireNumbers[nextWireNumber] !== nextWireNumber) {
                break;
            }
        }
        return nextWireNumber;
    }

    // Get mode color
    function getModeColor(mode: number, dir: number) {
        for (const mc of fcStore.ledModeColors) {
            if (mc.mode === mode && mc.direction === dir) {
                return mc.color;
            }
        }
        return 3; // Default: Throttle
    }

    // Set mode color
    function setModeColor(mode: number, dir: number, color: number) {
        for (const mc of fcStore.ledModeColors) {
            if (mc.mode === mode && mc.direction === dir) {
                mc.color = color;
                return true;
            }
        }
        return false;
    }

    // Check if rainbow is active for function
    function isRainbowActive(activeFunction: string) {
        if (semver.gte(fcStore.config.apiVersion, API_VERSION_1_46)) {
            return ["function-c", "function-a", "function-f"].includes(activeFunction);
        }
        return false;
    }

    // Update LED config values (brightness, rainbow delta/freq). Fire-and-forget: the send is
    // callback-based, so there is no reply to wait for here.
    function updateLedConfigValue(key: keyof LedConfigValues, value: number) {
        if (!fcStore.ledConfigValuesLoaded || fcStore.ledConfigValues[key] === value) return;
        fcStore.ledConfigValues[key] = value;
        mspHelper.sendLedStripConfigValues();
    }

    function currentProfile(): LedStripProfile {
        const index = editProfile.value;
        if (!fcStore.ledStripProfiles[index]) {
            fcStore.ledStripProfiles[index] = createEmptyProfile();
        }
        return fcStore.ledStripProfiles[index];
    }

    function switchEditProfile(profileIndex: number) {
        syncWorkingStateToProfile(fcStore, editProfile.value);
        editProfile.value = profileIndex;
        applyProfileToWorkingState(fcStore, profileIndex);
    }

    function getProfileSelectLabel(profileIndex: number, translate: (key: string) => string) {
        return translate(PROFILE_I18N_KEYS[profileIndex] ?? "ledStripProfileStatus");
    }

    function getProfileName(profileIndex: number) {
        return fcStore.ledStripProfileNames[profileIndex] ?? "";
    }

    function setProfileName(profileIndex: number, name: string) {
        fcStore.ledStripProfileNames[profileIndex] = name.slice(0, 8);
    }

    function getProfileEffectiveLarsonFreq() {
        const profileValue = currentProfile().larsonFreq;
        if (profileValue > 0) return profileValue;
        return fcStore.ledConfigValues.larson_freq ?? 15;
    }

    function getProfileEffectiveRainbowDelta() {
        const profileValue = currentProfile().rainbowDelta;
        if (profileValue > 0) return profileValue;
        return fcStore.ledConfigValues.rainbow_delta ?? 0;
    }

    function getProfileEffectiveRainbowFreq() {
        const profileValue = currentProfile().rainbowFreq;
        if (profileValue > 0) return profileValue;
        return fcStore.ledConfigValues.rainbow_freq ?? 120;
    }

    function getProfileBrightnessForDisplay() {
        const profileValue = currentProfile().brightness;
        if (profileValue >= 5) return profileValue;
        return fcStore.ledConfigValues.brightness ?? 100;
    }

    function getProfileEffectiveBlinkPattern() {
        const profileValue = currentProfile().blinkPattern;
        if (profileValue > 0) return migrateBlinkPattern(profileValue);
        return migrateBlinkPattern(fcStore.ledConfigValues.blink_pattern ?? LED_BLINK_PATTERN_ALTERNATE);
    }

    function getProfileEffectiveBlinkFlashMs() {
        const profileValue = currentProfile().blinkFlashMs;
        if (profileValue >= 20) return profileValue;
        return fcStore.ledConfigValues.blink_flash_ms ?? 120;
    }

    function getProfileEffectiveBlinkGapMs() {
        const profileValue = currentProfile().blinkGapMs;
        if (profileValue >= 20) return profileValue;
        return fcStore.ledConfigValues.blink_gap_ms ?? 120;
    }

    function getProfileEffectiveBlinkPauseMs() {
        const minPause = getProfileEffectiveBlinkPattern() === LED_BLINK_PATTERN_ALTERNATE ? 100 : 200;
        const profileValue = currentProfile().blinkPauseMs;
        if (profileValue >= minPause) return profileValue;
        return Math.max(minPause, fcStore.ledConfigValues.blink_pause_ms ?? 2000);
    }

    function setProfileBrightness(value: number) {
        currentProfile().brightness = value;
    }

    function setProfileLarsonFreq(value: number) {
        currentProfile().larsonFreq = value;
    }

    function setProfileRainbowDelta(value: number) {
        currentProfile().rainbowDelta = value;
    }

    function setProfileRainbowFreq(value: number) {
        currentProfile().rainbowFreq = value;
    }

    function setProfileBlinkPattern(value: number) {
        currentProfile().blinkPattern = migrateBlinkPattern(value);
    }

    function setProfileBlinkFlashMs(value: number) {
        currentProfile().blinkFlashMs = value;
    }

    function setProfileBlinkGapMs(value: number) {
        currentProfile().blinkGapMs = value;
    }

    function setProfileBlinkPauseMs(value: number) {
        currentProfile().blinkPauseMs = value;
    }

    async function refreshData() {
        await loadData({ preserveEditProfile: editProfile.value });
    }

    return {
        // State
        wireMode,
        selectedColorIndex,
        selectedModeColor,
        selectedLeds,

        // Constants
        directions,
        functions,
        baseFuncs,
        overlays,

        // Computed
        ledStrip,
        ledColors,
        ledModeColors,
        ledConfigValues,
        multiProfileSupported,
        profileNames,
        activeFlightProfile,
        editProfile,

        // Methods
        loadData,
        saveConfig,
        refreshData,
        switchEditProfile,
        getProfileSelectLabel,
        getProfileName,
        setProfileName,
        getProfileBrightnessForDisplay,
        getProfileEffectiveLarsonFreq,
        getProfileEffectiveRainbowDelta,
        getProfileEffectiveRainbowFreq,
        getProfileEffectiveBlinkPattern,
        getProfileEffectiveBlinkFlashMs,
        getProfileEffectiveBlinkGapMs,
        getProfileEffectiveBlinkPauseMs,
        setProfileBrightness,
        setProfileLarsonFreq,
        setProfileRainbowDelta,
        setProfileRainbowFreq,
        setProfileBlinkPattern,
        setProfileBlinkFlashMs,
        setProfileBlinkGapMs,
        setProfileBlinkPauseMs,
        findLed,
        getGridPosition,
        buildLedStripFromGrid,
        buildUsedWireNumbers,
        getNextWireNumber,
        hsvToColor,
        getModeColor,
        setModeColor,
        areModifiersActive,
        areOverlaysActive,
        isRainbowActive,
        isWarningActive,
        isVtxActive,
        updateLedConfigValue,
    };
}
