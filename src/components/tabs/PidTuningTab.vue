<template>
    <BaseTab tab-name="pid_tuning">
        <div class="content_wrapper">
            <div class="tab_title">{{ $t("tabPidTuning") }}</div>
            <WikiButton docUrl="pid_tuning" />

            <div class="flex items-start gap-3 flex-wrap mb-2">
                <!-- Profile Selector -->
                <div v-if="['pid', 'filter'].includes(activeSubtab)" class="flex flex-col gap-1 min-w-[130px]">
                    <SettingRow :label="$t('pidTuningProfile')" :help="$t('pidTuningProfileTip')">
                        <USelect
                            v-model="currentProfile"
                            :items="profileItems"
                            class="min-w-20"
                            :disabled="hasEdits"
                            @update:model-value="onProfileChange"
                        />
                    </SettingRow>
                </div>

                <!-- Rate Profile Selector -->
                <div v-if="activeSubtab === 'rates'" class="flex flex-col gap-1 min-w-[130px]">
                    <SettingRow :label="$t('pidTuningRateProfile')" :help="$t('pidTuningRateProfileTip')">
                        <USelect
                            v-model="currentRateProfile"
                            :items="rateProfileItems"
                            class="min-w-20"
                            :disabled="hasEdits"
                            @update:model-value="onRateProfileChange"
                        />
                    </SettingRow>
                </div>

                <!-- PSAS Profile Selector -->
                <div v-if="activeSubtab === 'psas'" class="flex flex-col gap-1 min-w-[130px]">
                    <SettingRow :label="$t('pidTuningPsasProfile')" :help="$t('pidTuningPsasProfileHelp')">
                        <USelect
                            v-model="currentPsasProfile"
                            :items="psasProfileItems"
                            class="min-w-20"
                            :disabled="hasEdits"
                            @update:model-value="onPsasProfileChange"
                        />
                    </SettingRow>
                </div>

                <div>
                    <!-- Profile Name (API 1.45+) -->
                    <SettingRow v-if="showProfileName" :label="$t('pidProfileName')" :help="$t('pidProfileNameHelp')">
                        <UInput v-model="localProfileName" maxlength="8" class="w-28" />
                    </SettingRow>
                    <!-- Rate Profile Name (API 1.45+) -->
                    <SettingRow
                        v-if="showRateProfileName"
                        :label="$t('rateProfileName')"
                        :help="$t('rateProfileNameHelp')"
                    >
                        <UInput v-model="localRateProfileName" maxlength="8" class="w-28" />
                    </SettingRow>
                    <SettingRow
                        v-if="showPsasProfileName"
                        :label="$t('psasProfileName')"
                        :help="$t('psasProfileNameHelp')"
                    >
                        <UInput v-model="localPsasProfileName" maxlength="8" class="w-28" />
                    </SettingRow>
                </div>

                <!-- Header Buttons (scoped per subtab) -->
                <div class="flex gap-2 flex-wrap ml-auto">
                    <UButton
                        v-if="activeSubtab === 'pid'"
                        :label="$t('pidTuningCopyProfile')"
                        color="neutral"
                        variant="outline"
                        @click="copyProfile"
                    />
                    <UButton
                        v-if="activeSubtab === 'rates'"
                        :label="$t('pidTuningCopyRateProfile')"
                        color="neutral"
                        variant="outline"
                        @click="copyRateProfile"
                    />
                    <UButton
                        v-if="activeSubtab === 'pid'"
                        :label="$t('pidTuningResetPidProfile')"
                        color="neutral"
                        variant="outline"
                        @click="resetProfile"
                    />
                    <UButton
                        v-if="activeSubtab === 'pid'"
                        :label="showAllPids ? $t('pidTuningHideUnusedPids') : $t('pidTuningShowAllPids')"
                        color="neutral"
                        variant="outline"
                        @click="toggleShowAllPids"
                    />
                    <UButton
                        v-if="activeSubtab === 'psas'"
                        :label="$t('pidTuningCopyPsasProfile')"
                        color="neutral"
                        variant="outline"
                        @click="copyPsasProfile"
                    />
                    <UButton
                        v-if="activeSubtab === 'psas'"
                        :label="$t('pidTuningResetPsasProfile')"
                        color="neutral"
                        variant="outline"
                        :disabled="hasEdits"
                        @click="resetPsasProfile"
                    />
                </div>
            </div>

            <!-- Sub-tab Navigation -->
            <SubtabNav :items="subtabItems" v-model="activeSubtab" />

            <!-- Tab Content -->
            <div class="tabarea">
                <!-- Each save write encodes the live store when it is sent, so an edit made while
                     the writes are in flight (e.g. a filter slider switched ON) would partly reach
                     the FC. Lock the sub-tabs until the save is done. -->
                <form name="pid-tuning" id="pid-tuning" :inert="isSaving || isLoading">
                    <PidSubTab
                        ref="pidSubTab"
                        v-if="activeSubtab === 'pid'"
                        :expert-mode="expertModeEnabled"
                        :show-all-pids="showAllPids"
                    />
                    <RatesSubTab ref="ratesSubTab" v-if="activeSubtab === 'rates'" />
                    <FilterSubTab
                        ref="filterSubTab"
                        v-if="activeSubtab === 'filter'"
                        :expert-mode="expertModeEnabled"
                    />
                    <PsasSubTab v-if="activeSubtab === 'psas'" />
                </form>
            </div>

            <!-- Save/Revert Buttons -->
            <div class="content_toolbar toolbar_fixed_bottom">
                <UButton :label="$t('refresh')" :disabled="!hasChanges || isSaving" @click="refresh" variant="soft" />
                <UButton :label="$t('save')" :disabled="!hasChanges" :loading="isSaving" @click="save" />
            </div>
        </div>
    </BaseTab>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from "vue";
import { useIsMounted } from "@/composables/useIsMounted";
import { usePidTuningStore } from "@/stores/pidTuning";
import BaseTab from "./BaseTab.vue";
import WikiButton from "@/components/elements/WikiButton.vue";
import PidSubTab from "./pid-tuning/PidSubTab.vue";
import RatesSubTab from "./pid-tuning/RatesSubTab.vue";
import FilterSubTab from "./pid-tuning/FilterSubTab.vue";
import PsasSubTab from "./pid-tuning/PsasSubTab.vue";
import SettingRow from "../elements/SettingRow.vue";
import SubtabNav from "@/components/elements/SubtabNav.vue";
import { useFlightControllerStore } from "@/stores/fc";
import { i18n } from "@/js/localization";
import { validateTuningSliders } from "@/composables/useTuningSliders";
import semver from "semver";
import { API_VERSION_1_45, API_VERSION_1_47, API_VERSION_1_49 } from "@/js/data_storage";
import { isExpertModeEnabled } from "@/js/utils/isExpertModeEnabled";
import { useNavigationStore } from "@/stores/navigation";
import { useDialog } from "@/composables/useDialog";
import { useTranslation } from "i18next-vue";
import { gui_log } from "@/js/gui_log";
import { useSaving } from "@/composables/useSaving";
import { useReboot } from "@/composables/useReboot";
import { runTabLoad } from "@/composables/useTabLoad";
import { registerTabSave, registerUnsavedChangesForComponent } from "@/js/unsaved_changes";
import { CopyProfileType, usePidTuningMsp } from "@/composables/pidTuning/usePidTuningMsp";

/** What CopyProfileDialog confirms with: the selected target profile and/or rate, psas profile. */
interface CopyProfileSelection {
    profile: number | null;
    rateProfile: number | null;
    psasProfile: number | null;
}

const { t } = useTranslation();
const pidTuningStore = usePidTuningStore();
const navigationStore = useNavigationStore();
const fcStore = useFlightControllerStore();
const dialog = useDialog();
const {
    loadPidTuningData,
    writePidTuningConfig,
    selectPidProfile,
    selectRateProfile,
    copyProfile: sendCopyProfile,
    resetPidProfile,
    selectPsasProfile,
    resetPsasProfile: sendResetPsasProfile,
} = usePidTuningMsp();

// State - use navigation store for expert mode
const expertModeEnabled = computed(() => navigationStore.expertMode);
const activeSubtab = ref("pid");
const showAllPids = ref(false);
const currentProfile = ref(fcStore.config.profile);
const currentRateProfile = ref(0);
const currentPsasProfile = ref(0);
const isMounted = useIsMounted();
// Guards for the TX-driven profile sync (see watchers below).
const isLoading = ref(false);
let syncingFromFc = false;
const pidSubTab = ref<InstanceType<typeof PidSubTab> | null>(null);
const filterSubTab = ref<InstanceType<typeof FilterSubTab> | null>(null);
const ratesSubTab = ref(null);

const hasPSAS = () => {
    const fcStore = useFlightControllerStore();
    return semver.gte(fcStore.config.apiVersion, API_VERSION_1_49) && fcStore.config.buildOptions.includes("USE_PSAS");
};

// Profile count — matches original loadProfilesList() logic
const numberOfProfiles = computed(() => fcStore.config.numProfiles ?? 3);

// Rate profile count — matches original loadRateProfilesList() logic
const numberOfRateProfiles = computed(() => {
    if (semver.gte(fcStore.config.apiVersion, API_VERSION_1_47)) {
        return fcStore.config.numberOfRateProfiles ?? 4;
    }
    return 4;
});

// PSAS profile count — matches original loadPsasProfilesList() logic
const numberOfPsasProfiles = computed(() => {
    if (hasPSAS()) {
        return fcStore.config.numberOfPsasProfiles ?? 4;
    }
    return 0;
});

// Items arrays for USelect / UTabs
const profileItems = computed(() => {
    const items = [];
    for (let i = 0; i < numberOfProfiles.value; i++) {
        items.push({ label: i18n.getMessage("pidTuningProfileOption", [i + 1]), value: i });
    }
    return items;
});

const rateProfileItems = computed(() => {
    const items = [];
    for (let i = 0; i < numberOfRateProfiles.value; i++) {
        items.push({ label: i18n.getMessage("pidTuningRateProfileOption", [i + 1]), value: i });
    }
    return items;
});

const psasProfileItems = computed(() => {
    const items = [];
    for (let i = 0; i < numberOfPsasProfiles.value; i++) {
        items.push({ label: i18n.getMessage("pidTuningPsasProfileOption", [i + 1]), value: i });
    }
    return items;
});

const subtabItems = computed(() => {
    const items = [
        { label: t("pidTuningSubTabPid"), value: "pid", icon: "i-lucide-sliders-horizontal" },
        { label: t("pidTuningSubTabRates"), value: "rates", icon: "i-lucide-gauge" },
        { label: t("pidTuningSubTabFilter"), value: "filter", icon: "i-lucide-filter" },
    ];

    if (hasPSAS()) {
        items.push({ label: t("pidTuningSubTabPsas"), value: "psas", icon: "i-lucide-sliders-horizontal" });
    }

    return items;
});

// Profile name state lifted from child components
const pidProfileName = ref("");
const rateProfileName = ref("");
const psasProfileName = ref("");

const showProfileName = computed(
    () => semver.gte(fcStore.config.apiVersion, API_VERSION_1_45) && ["pid", "filter"].includes(activeSubtab.value),
);
const showRateProfileName = computed(
    () => semver.gte(fcStore.config.apiVersion, API_VERSION_1_45) && activeSubtab.value === "rates",
);

const showPsasProfileName = computed(() => activeSubtab.value === "psas");
const localProfileName = computed({
    get: () => pidProfileName.value,
    set: (val) => {
        pidProfileName.value = val;
    },
});

const localRateProfileName = computed({
    get: () => rateProfileName.value,
    set: (val) => {
        rateProfileName.value = val;
    },
});

const localPsasProfileName = computed({
    get: () => psasProfileName.value,
    set: (val) => {
        psasProfileName.value = val;
    },
});

// hasChanges is owned by the Pinia store
const hasChanges = computed(() => pidTuningStore.hasChanges);
registerUnsavedChangesForComponent(() => hasChanges.value);
// Value edits only: a pending profile switch is unsaved work, but it must not lock the profile
// selectors — otherwise a switch could only be undone by saving it first.
const hasEdits = computed(() => pidTuningStore.hasEdits);

// MSP Data Loading
async function loadData() {
    isLoading.value = true;
    try {
        return await runTabLoad(
            async () => {
                if (!isMounted.value) {
                    return false;
                }

                // Load all PID tuning related MSP data
                await loadPidTuningData();

                // Initialize profile names from fcStore.config
                if (semver.gte(fcStore.config.apiVersion, API_VERSION_1_45)) {
                    pidProfileName.value = fcStore.config.pidProfileNames?.[fcStore.config.profile] || "";
                    rateProfileName.value = fcStore.config.rateProfileNames?.[fcStore.config.rateProfile] || "";
                }

                if (hasPSAS()) {
                    psasProfileName.value = fcStore.config.psasProfileNames?.[fcStore.config.psasProfile] || "";
                }

                if (!isMounted.value) {
                    return;
                }

                // Initialize UI state
                initializeUI();

                // Validate slider positions against FC state (determines whether
                // sliders are valid and should be enabled).  Must happen before
                // snapshot so slider-validated values are captured as originals.
                await validateTuningSliders();

                // Force sub-tabs to sync their local slider refs from FC state
                if (pidSubTab.value?.forceUpdateSliders) {
                    pidSubTab.value.forceUpdateSliders();
                }
                if (filterSubTab.value?.forceUpdateSliders) {
                    filterSubTab.value.forceUpdateSliders();
                }

                // The loaded values are the clean baseline. The profile baseline is deliberately
                // left alone: a switch made here is unsaved until it reaches EEPROM.
                pidTuningStore.markEditsClean();

                // The FC can change the active profile while loadData() is running (the status
                // poller rewrites fcStore.config.psasProfile, but the watcher bails on isLoading).
                // Re-sync the selectors afterwards so they match what the FC is actually running.
                // Skip when the user has unsaved edits or a pending switch, so their choice wins.
                if (!pidTuningStore.hasEdits && !syncingFromFc) {
                    const fcProfile = fcStore.config.profile;
                    const fcRateProfile = fcStore.config.rateProfile;
                    const fcPsasProfile = fcStore.config.psasProfile;

                    const profileChanged =
                        fcProfile !== currentProfile.value ||
                        fcRateProfile !== currentRateProfile.value ||
                        fcPsasProfile !== currentPsasProfile.value;

                    if (profileChanged) {
                        // The settings we just loaded belong to the profile that was active at the
                        // start of loadData(). If the FC switched profiles mid-load, those settings
                        // are stale — reload so the form and the selector show the same profile.
                        currentProfile.value = fcProfile;
                        currentRateProfile.value = fcRateProfile;
                        currentPsasProfile.value = fcPsasProfile;
                        pidTuningStore.setDisplayedProfiles({
                            profile: fcProfile,
                            rateProfile: fcRateProfile,
                            psasProfile: fcPsasProfile,
                        });

                        // Re-read all tuning data for the now-active profiles. This is the same
                        // sequence used on a normal load and keeps selector and form values aligned.
                        await loadPidTuningData();

                        // Re-init names for the active profiles.
                        if (semver.gte(fcStore.config.apiVersion, API_VERSION_1_45)) {
                            pidProfileName.value = fcStore.config.pidProfileNames?.[fcStore.config.profile] || "";
                            rateProfileName.value = fcStore.config.rateProfileNames?.[fcStore.config.rateProfile] || "";
                        }
                        if (hasPSAS()) {
                            psasProfileName.value = fcStore.config.psasProfileNames?.[fcStore.config.psasProfile] || "";
                        }

                        // Re-baseline against the freshly loaded values.
                        await validateTuningSliders();
                        if (pidSubTab.value?.forceUpdateSliders) {
                            pidSubTab.value.forceUpdateSliders();
                        }
                        if (filterSubTab.value?.forceUpdateSliders) {
                            filterSubTab.value.forceUpdateSliders();
                        }
                        pidTuningStore.markEditsClean();
                    }
                }

                return true;
            },
            (e) => {
                console.error("[PidTuning] Failed to load data:", e);
            },
        );
    } finally {
        isLoading.value = false;
    }
}

function initializeUI() {
    // Set current profiles
    currentProfile.value = fcStore.config.profile;
    currentRateProfile.value = fcStore.config.rateProfile;
    currentPsasProfile.value = fcStore.config.psasProfile;

    // The tab is now showing these profiles' data: baseline names against them.
    pidTuningStore.setDisplayedProfiles({
        profile: currentProfile.value,
        rateProfile: currentRateProfile.value,
        psasProfile: currentPsasProfile.value,
    });

    // Get expert mode from global checkbox (in header) and sync to global state
    navigationStore.expertMode = isExpertModeEnabled();
}

// Profile Management
async function onProfileChange() {
    fcStore.config.profile = currentProfile.value;

    // Select profile via MSP
    await selectPidProfile(currentProfile.value);

    // Reload data
    await loadData();
}

async function onRateProfileChange() {
    fcStore.config.rateProfile = currentRateProfile.value;

    // Select rate profile via MSP
    await selectRateProfile(currentRateProfile.value);

    // Reload data
    await loadData();
}

async function onPsasProfileChange() {
    fcStore.config.psasProfile = currentPsasProfile.value;

    // Select rate profile via MSP
    await selectPsasProfile(currentPsasProfile.value);

    // Reload data
    await loadData();
}

async function copyProfile() {
    // Create options for profiles excluding current one
    const options = [];
    for (let i = 0; i < numberOfProfiles.value; i++) {
        if (i !== currentProfile.value) {
            const name = i18n.getMessage("pidTuningProfileOption", [i + 1]);
            options.push({ value: i, label: name });
        }
    }

    if (options.length === 0) {
        console.warn("[PidTuningTab] No other profiles available to copy to");
        return;
    }

    // Show copy profile dialog (Vue component with profile + rate selects)
    dialog.openCopyProfile(
        t("dialogCopyProfileTitle"),
        t("dialogCopyProfileNote"),
        options,
        [],
        async (selected: CopyProfileSelection | null) => {
            // selected: { profile, rateProfile }
            if (selected && typeof selected.profile === "number") {
                const targetProfile = selected.profile;

                try {
                    await sendCopyProfile(CopyProfileType.PID, currentProfile.value, targetProfile);
                    // The copy landed in the destination profile in RAM only, and nothing on screen
                    // reflects it — flag it so Save is the way out.
                    pidTuningStore.markProfileUnsaved();
                    console.log(`[PidTuningTab] Copied profile ${currentProfile.value} to ${targetProfile}`);
                } catch (error) {
                    console.error("[PidTuningTab] Failed to copy profile:", error);
                }
            }
        },
        () => {
            // cancelled
        },
    );
}

function copyPsasProfile() {
    // Create options for profiles excluding current one
    const options = [];
    for (let i = 0; i < numberOfPsasProfiles.value; i++) {
        if (i !== currentPsasProfile.value) {
            const name = i18n.getMessage("pidTuningPsasProfileOption", [i + 1]);
            options.push({ value: i, label: name });
        }
    }

    if (options.length === 0) {
        console.warn("[PsasTuningTab] No other profiles available to copy to");
        return;
    }

    // Show copy profile dialog (Vue component with profile + rate selects)
    dialog.openCopyProfile(
        t("dialogCopyProfileTitle"),
        t("dialogCopyProfileNote"),
        options,
        [],
        async (selected: CopyProfileSelection | null) => {
            // selected: { profile, psasProfile }
            if (selected && typeof selected.profile === "number") {
                const targetProfile = selected.profile;

                try {
                    await sendCopyProfile(CopyProfileType.PSAS, currentPsasProfile.value, targetProfile);
                    // The copy landed in the destination profile in RAM only, and nothing on screen
                    // reflects it — flag it so Save is the way out.
                    pidTuningStore.markProfileUnsaved();
                    console.log(`[PsasTuningTab] Copied profile ${currentPsasProfile.value} to ${targetProfile}`);
                } catch (error) {
                    console.error("[PsasTuningTab] Failed to copy profile:", error);
                }
            }
        },
        () => {
            // cancelled
        },
    );
}

async function copyRateProfile() {
    // Create options for rate profiles excluding current one
    const options = [];
    for (let i = 0; i < numberOfRateProfiles.value; i++) {
        if (i !== currentRateProfile.value) {
            const name = i18n.getMessage("pidTuningRateProfileOption", [i + 1]);
            options.push({ value: i, label: name });
        }
    }

    if (options.length === 0) {
        console.warn("[PidTuningTab] No other rate profiles available to copy to");
        return;
    }

    // Show copy rate profile dialog (use same Vue dialog but only rate options)
    dialog.openCopyProfile(
        t("dialogCopyProfileTitle"),
        t("dialogCopyProfileNote"),
        [],
        options,
        async (selected: CopyProfileSelection | null) => {
            if (selected && typeof selected.rateProfile === "number") {
                const targetProfile = selected.rateProfile;

                try {
                    await sendCopyProfile(CopyProfileType.RATE, currentRateProfile.value, targetProfile);
                    pidTuningStore.markProfileUnsaved();
                    console.log(`[PidTuningTab] Copied rate profile ${currentRateProfile.value} to ${targetProfile}`);
                } catch (error) {
                    console.error("[PidTuningTab] Failed to copy rate profile:", error);
                }
            }
        },
        () => {
            // cancelled
        },
    );
}

async function resetProfile() {
    try {
        await resetPidProfile();
        // The reset rewrote the profile in RAM only, and the reload below adopts those defaults as
        // the clean value baseline — so flag the reset itself as work that still needs an EEPROM
        // write, or it would read as saved the moment the reload lands.
        pidTuningStore.markProfileUnsaved();
        await loadData();
        gui_log(t("pidTuningPidProfileReset"));
    } catch (error) {
        console.error("[PidTuningTab] Failed to reset profile:", error);
    }
}

async function resetPsasProfile() {
    if (pidTuningStore.hasEdits) {
        return;
    }
    isLoading.value = true;
    try {
        await sendResetPsasProfile();
        // The reset rewrote the profile in RAM only, and the reload below adopts those defaults as
        // the clean value baseline — so flag the reset itself as work that still needs an EEPROM
        // write, or it would read as saved the moment the reload lands.
        pidTuningStore.markProfileUnsaved();
        await loadData();
        gui_log(t("pidTuningPsasProfileReset"));
    } catch (error) {
        console.error("[PsasTuningTab] Failed to reset profile:", error);
    } finally {
        isLoading.value = false;
    }
}

function toggleShowAllPids() {
    showAllPids.value = !showAllPids.value;
}

// Save/Refresh
const { isSaving, runSave } = useSaving();
const { saveToEeprom } = useReboot();

function save() {
    if (!hasChanges.value) {
        return;
    }

    return runSave(async () => {
        // Normalize profile names before saving
        pidProfileName.value = pidProfileName.value.trim();
        rateProfileName.value = rateProfileName.value.trim();

        // Save profile names to fcStore.config (API 1.45+)
        if (fcStore.config.pidProfileNames) {
            fcStore.config.pidProfileNames[fcStore.config.profile] = pidProfileName.value;
        }
        if (fcStore.config.rateProfileNames) {
            fcStore.config.rateProfileNames[fcStore.config.rateProfile] = rateProfileName.value;
        }

        // Pin what this save is about to write. The sub-tabs are inert while it runs, but the
        // profile name inputs in the header stay live and were copied above, so an edit made to
        // them in that window is not covered — baselining on the post-save state would swallow it.

        if (hasPSAS()) {
            psasProfileName.value = psasProfileName.value.trim();
            if (fcStore.config.psasProfileNames) {
                fcStore.config.psasProfileNames[fcStore.config.psasProfile] = psasProfileName.value;
            }
        }

        const pending = pidTuningStore.takeEditsSnapshot();

        // Save PIDs, advanced tuning, rates, filters, sliders, profile names and wing config
        await writePidTuningConfig();

        // Persist to EEPROM (no reboot)
        await saveToEeprom();

        // Only after a successful persist: re-validate sliders, refresh the slider
        // displays and update the dirty baseline.
        await validateTuningSliders();

        // Force Vue components to update slider displays
        if (pidSubTab.value?.forceUpdateSliders) {
            pidSubTab.value.forceUpdateSliders();
        }
        if (filterSubTab.value?.forceUpdateSliders) {
            filterSubTab.value.forceUpdateSliders();
        }

        // Update the baselines against what was actually written. The EEPROM write persisted
        // the active profile selection, and any reset or copy, along with it.
        pidTuningStore.markEditsClean(pending);
        pidTuningStore.markProfileClean();
    });
}
registerTabSave(() => save());

async function refresh() {
    try {
        if (await loadData()) {
            gui_log(t("pidTuningDataRefreshed"));
        }
    } catch (error) {
        console.error("[PidTuningTab] Failed to refresh data:", error);
    }
}

// Mirror the lifted profile-name inputs into fcStore.config — that is what the save crunches, and
// what the store compares against its baseline.
watch(
    () => pidProfileName.value,
    (newValue) => {
        if (fcStore.config.pidProfileNames) {
            fcStore.config.pidProfileNames[fcStore.config.profile] = newValue;
        }
    },
);

watch(
    () => rateProfileName.value,
    (newValue) => {
        if (fcStore.config.rateProfileNames) {
            fcStore.config.rateProfileNames[fcStore.config.rateProfile] = newValue;
        }
    },
);

watch(
    () => psasProfileName.value,
    (newValue) => {
        if (fcStore.config.psasProfileNames) {
            fcStore.config.psasProfileNames[fcStore.config.psasProfile] = newValue;
        }
    },
);

// Keep the profile / rate-profile selectors in sync with TX-driven changes.
// The global live-status poller (serial_backend.js) refreshes fcStore.config.profile and
// fcStore.config.rateProfile via MSP_STATUS_EX every 250ms; an adjustment switch on the TX
// can therefore change the active profile out from under the UI. Reflect that here and
// reload — but never clobber unsaved edits or interrupt an in-flight load. Restores the
// checkUpdateProfile() behaviour lost in the Vue migration (issue #5230).
async function syncProfileFromFc(kind: "profile" | "rate" | "psas") {
    // Skip while loading, while our own change is applying, or when values have been edited
    // (an in-progress edit takes precedence over a switch flip, matching legacy behaviour).
    // A pending profile switch must not block this, or the selector would stay stuck on the
    // old profile after a TX flip.
    if (!isMounted.value || isLoading.value || syncingFromFc || pidTuningStore.hasEdits) {
        return;
    }

    syncingFromFc = true;
    try {
        currentProfile.value = fcStore.config.profile;
        currentRateProfile.value = fcStore.config.rateProfile;
        currentPsasProfile.value = fcStore.config.psasProfile;
        // Only announce (and adopt) the profile once the reload actually succeeded. The FC picked
        // this profile itself, so the tab is mirroring it rather than holding a pending switch —
        // but a pending reset or copy is untouched by that, and stays unsaved.
        if (await loadData()) {
            pidTuningStore.markProfileSelectionClean();
            let text, value;
            switch (kind) {
                case "rate":
                    text = "pidTuningReceivedRateProfile";
                    value = fcStore.config.rateProfile;
                    break;
                case "psas":
                    text = "pidTuningReceivedPsasProfile";
                    value = fcStore.config.psasProfile;
                    break;
                default:
                    text = "pidTuningReceivedProfile";
                    value = fcStore.config.profile;
            }
            gui_log(i18n.getMessage(text, [value + 1]));
        }
    } finally {
        syncingFromFc = false;
    }
}

watch(
    () => fcStore.config.profile,
    (newValue) => {
        if (newValue !== currentProfile.value) {
            void syncProfileFromFc("profile");
        }
    },
);

watch(
    () => fcStore.config.rateProfile,
    (newValue) => {
        if (newValue !== currentRateProfile.value) {
            void syncProfileFromFc("rate");
        }
    },
);

watch(
    () => fcStore.config.psasProfile,
    (newValue) => {
        if (newValue !== currentPsasProfile.value) {
            void syncProfileFromFc("psas");
        }
    },
);

// Cleanup callback - called from gui.js tab_switch_cleanup when switching away from this tab
function cleanup(callback?: () => void) {
    // Any cleanup needed before unmounting
    // Call the callback to signal cleanup is complete
    if (callback) {
        callback();
    }
}

function selectSubtab(subtab: string) {
    if (subtabItems.value.some((item) => item.value === subtab)) {
        activeSubtab.value = subtab;
    }
}

defineExpose({ cleanup, selectSubtab });

// Lifecycle
onMounted(async () => {
    // Baseline the profile selection on the profile the FC is running when the tab opens, so only
    // a switch made from here counts as unsaved. A failed load leaves it untracked.
    if (await loadData()) {
        pidTuningStore.markProfileClean();
    }
});
</script>

<style>
/* ====================================================================
   PID Tuning Tab — global (unscoped) styles
   Scoped under .tab-pid_tuning to avoid leaking into other tabs.
   Migrated from src/css/tabs/pid_tuning.less
   ==================================================================== */

/* ── Table base ───────────────────────────────────────────────────── */
.tab-pid_tuning table {
    float: inline-start;
    margin: 0;
    border-collapse: collapse;
    width: 100%;
    table-layout: fixed;
    padding: 1px;
    border-bottom: 0 solid var(--surface-500);
}
.tab-pid_tuning .cf tr {
    background-color: var(--surface-400);
}
.tab-pid_tuning .cf th {
    border-inline-end: solid 1px var(--surface-500);
    height: 19px;
    font-weight: normal;
    padding: 4px;
    color: var(--text);
    text-align: start;
    background: var(--surface-300);
}
.tab-pid_tuning .cf th:first-child {
    border-start-start-radius: 3px;
}
.tab-pid_tuning .cf th:last-child {
    border-inline-end: 0;
    border-start-end-radius: 3px;
}
.tab-pid_tuning .cf td:first-child {
    border-end-start-radius: 3px;
}
.tab-pid_tuning .cf td:last-child {
    border-end-end-radius: 3px;
    border-inline-end: 0;
    padding-bottom: 0;
}
.tab-pid_tuning .cf input {
    margin: 4px;
    width: calc(100% - 10px);
    border: 1px solid var(--surface-500);
    border-radius: 3px;
}
.tab-pid_tuning .cf select {
    margin: 4px;
    width: calc(100% - 10px);
    border: 1px solid var(--surface-500);
}
.tab-pid_tuning .cf .throttleCurvePreview {
    padding: 0;
}
/* ── Curves & canvas ──────────────────────────────────────────────── */
.tab-pid_tuning .throttle_curve {
    float: inline-end;
    width: 100%;
    background-size: 200%;
    height: 164px;
}
.tab-pid_tuning .curves {
    float: inline-start;
    margin-inline-end: 10px;
}
.tab-pid_tuning .rate_curve {
    height: 362px;
    min-width: 200px;
}

.tab-pid_tuning table .inputBackground {
    background: white;
}
.tab-pid_tuning table td {
    border-bottom: 0 solid var(--surface-500);
    padding: 0.5rem;
    border-inline-end: 1px solid var(--surface-500);
}
.tab-pid_tuning table th {
    padding: 0;
    border: 0;
    font-weight: normal;
    text-overflow: ellipsis;
    overflow: hidden;
    color: var(--text);
}
.tab-pid_tuning table tr td:first-child {
    text-align: start;
}
.tab-pid_tuning table tr td:last-child {
    border-inline-end: 0 solid var(--surface-500);
    text-align: start;
}
.tab-pid_tuning table .groupSwitchValue {
    display: inline-flex;
}
.tab-pid_tuning table .groupSwitchValue .inputValue {
    width: 80px;
}
.tab-pid_tuning table input {
    display: block;
    width: calc(100% - 0px);
    height: 20px;
    line-height: 20px;
    border: 1px solid var(--surface-500);
    border-radius: 3px;
}

.tab-pid_tuning .note,
.tab-pid_tuning .danger {
    margin-bottom: 0;
}

/* ── Filter sub-tab ───────────────────────────────────────────────── */
.tab-pid_tuning .subtab-filter table select {
    display: inline-block;
}
.tab-pid_tuning .subtab-filter .newFilter .helpicon {
    margin-top: 2px;
}
.tab-pid_tuning .subtab-filter .sliderLabels tr td:first-child {
    width: 10%;
}

/* ── Slider divider ───────────────────────────────────────────────── */
.tab-pid_tuning .sliderDivider {
    padding: 3px;
    border-top: 1px solid var(--surface-500);
    border-bottom: 1px solid var(--surface-500);
}

/* ── PID titlebar ─────────────────────────────────────────────────── */
.tab-pid_tuning .pid_titlebar {
    color: white;
    background-color: var(--surface-300);
    border-start-start-radius: 3px;
    border-start-end-radius: 3px;
}
.tab-pid_tuning .pid_titlebar th {
    padding: 0.5rem;
    text-align: center;
    border-inline-end: 1px solid var(--surface-500);
}
.tab-pid_tuning .pid_titlebar th:first-child {
    text-align: start;
    border-start-start-radius: 3px;
}
.tab-pid_tuning .pid_titlebar th:last-child {
    border-inline-end: none;
    border-start-end-radius: 3px;
}
.tab-pid_tuning .pid_titlebar td:first-child {
    text-align: start;
}
.tab-pid_tuning .pid_titlebar .name-helpicon-flex {
    display: flex;
    flex-flow: row wrap;
    justify-content: space-around;
}
.tab-pid_tuning .pid_titlebar .name-helpicon-flex .helpicon {
    margin-inline-end: 0;
}

/* ── Optional / accel PID sections ────────────────────────────────── */
.tab-pid_tuning #pid_optional table th,
.tab-pid_tuning .pid_optional table th,
.tab-pid_tuning #pid_optional table td,
.tab-pid_tuning .pid_optional table td {
    width: 25%;
}
.tab-pid_tuning #pid_accel table th,
.tab-pid_tuning #pid_accel table td {
    width: 33%;
}

/* ── Compensation table ───────────────────────────────────────────── */
.tab-pid_tuning table.compensation tr {
    height: 30px;
    border-bottom: 1px solid var(--surface-500);
}
.tab-pid_tuning table.compensation tr:last-child {
    border-bottom: none;
}
.tab-pid_tuning table.compensation td {
    padding: 0 0.5rem;
}
.tab-pid_tuning table.compensation td:first-child:not(.filterTable) {
    width: 110px;
    text-align: center;
    vertical-align: top;
    padding-top: 4px;
}
.tab-pid_tuning table.compensation td:last-child {
    width: 100%;
}
.tab-pid_tuning table.compensation .helpicon {
    margin-inline-start: auto;
    margin-inline-end: 0;
}
.tab-pid_tuning table.compensation .suboption {
    margin-inline-start: 2%;
    display: flex;
    flex-flow: row wrap-reverse;
    align-items: center;
    padding-bottom: 2px;
}
.tab-pid_tuning table.compensation .suboption select {
    width: 80px;
    text-align-last: right;
    font-size: 1.1em;
    box-sizing: border-box;
}
.tab-pid_tuning table.compensation .suboption input {
    width: 80px;
    box-sizing: border-box;
}
.tab-pid_tuning table.compensation .suboption label {
    margin-inline-start: 5px;
}
.tab-pid_tuning table.filterTable.compensation td:first-child {
    width: 5%;
}

/* ── TPA settings ─────────────────────────────────────────────────── */
.tab-pid_tuning table.tpa-settings tr {
    height: 30px;
}

/* ── PID tuning features ──────────────────────────────────────────── */
.tab-pid_tuning .pidTuningFeatures td {
    padding: 5px;
    width: 20%;
}
.tab-pid_tuning .pidTuningFeatures td:first-child {
    width: 20%;
    padding-bottom: 6px;
    padding-top: 5px;
}
.tab-pid_tuning .pidTuningFeatures td:last-child {
    width: 80%;
}
.tab-pid_tuning .pidTuningFeatures .slider input {
    writing-mode: horizontal-tb;
}

/* ── Rates type ───────────────────────────────────────────────────── */
.tab-pid_tuning .rates_type table select {
    text-align-last: left;
}

/* ── New rates ────────────────────────────────────────────────────── */
.tab-pid_tuning .new_rates {
    text-align: center;
}
.tab-pid_tuning .new_rates td:first-child {
    border-end-start-radius: 0;
    padding-inline-start: 10px;
}
.tab-pid_tuning .new_rates td:last-child span {
    margin-inline-end: auto;
}

/* ── Misc helpers ─────────────────────────────────────────────────── */
.tab-pid_tuning .fixed_band {
    position: absolute;
    width: 100%;
    bottom: 0;
}
.tab-pid_tuning .pid_mode .helpicon {
    margin-top: 0;
}
.tab-pid_tuning .pid_titlebar.pid_titlebar_extended {
    border-radius: 0;
}
.tab-pid_tuning .helpicon {
    margin-top: 1px;
}
.tab-pid_tuning .number .helpicon {
    margin-top: 3px;
    margin-inline-end: 0;
}
.tab-pid_tuning .number {
    margin-bottom: 5px;
    clear: inline-start;
    padding-bottom: 5px;
    border-bottom: 1px solid var(--surface-500);
    width: 100%;
    float: inline-start;
}
.tab-pid_tuning .number:last-child {
    padding-bottom: 5px;
    border-bottom: 0;
}
.tab-pid_tuning .number input {
    height: 20px;
    line-height: 20px;
    border: 1px solid var(--surface-500);
    border-radius: 3px;
    font-weight: normal;
}
.tab-pid_tuning .spacer_left {
    padding-inline-start: 0;
    float: inline-end;
    width: calc(100% - 20px);
}
.tab-pid_tuning .numberspacer {
    float: inline-start;
    width: 65px;
    height: 21px;
}
.tab-pid_tuning .right {
    float: inline-end;
}
.tab-pid_tuning .pids {
    float: inline-start;
    width: 25%;
}
.tab-pid_tuning .roll {
    border-end-start-radius: 3px;
}
.tab-pid_tuning .pidTuningLevel {
    float: inline-start;
}
.tab-pid_tuning .borderleft {
    border-start-start-radius: 3px;
    border-start-end-radius: 3px;
}
.tab-pid_tuning .textleft {
    width: 25%;
    float: inline-start;
    text-align: start;
}
.tab-pid_tuning .topspacer {
    margin-top: 5px;
}

/* ── Bracket icon ─────────────────────────────────────────────────── */
.tab-pid_tuning .bracket {
    background-image: url(../../images/icons/icon_bracket.svg);
    background-repeat: no-repeat;
    height: 35px;
    width: 14px;
    margin-top: -23px;
    margin-inline-start: 8px;
}

/* ── Rates preview ────────────────────────────────────────────────── */
.tab-pid_tuning .rates_preview_cell {
    position: relative;
    width: 100%;
    height: 362px;
}
.tab-pid_tuning .rates_preview {
    position: absolute;
    top: 0;
    inset-inline-start: 0;
    inset-inline-end: 0;
    bottom: 0;
    background-size: 100%;
}

/* ── PID tuning table ─────────────────────────────────────────────── */
.tab-pid_tuning .pidTuning td {
    padding: 5px;
    width: 40%;
}
.tab-pid_tuning .pidTuning td:first-child {
    width: 10%;
    padding-bottom: 6px;
    padding-top: 5px;
}
.tab-pid_tuning .pidTuning td:last-child {
    width: 40%;
}
.tab-pid_tuning .pidTuning tr {
    width: 100%;
    border-bottom: 1px solid var(--surface-500);
    padding: 0;
}

/* ── RC curve ─────────────────────────────────────────────────────── */
.tab-pid_tuning .rc_curve .cf tr td {
    padding: 0;
}
.tab-pid_tuning .rc_curve_bg {
    float: inline-start;
}
.tab-pid_tuning .new_rates_last-child {
    border-bottom: none;
}
.tab-pid_tuning .filter {
    padding-inline-start: 5px;
}

/* ── Dialog ───────────────────────────────────────────────────────── */
.tab-pid_tuning dialog {
    width: 40em;
    border-radius: 5px;
}
.tab-pid_tuning dialog .buttons {
    position: static;
    margin-top: 2em;
}
.tab-pid_tuning dialog h3 {
    margin-bottom: 0.5em;
}
.tab-pid_tuning dialog select {
    border: 1px solid var(--surface-500);
    margin-inline-start: 5px;
    width: 120px;
}

/* ── Tuning sliders ───────────────────────────────────────────────── */
.tab-pid_tuning .tuningSlider {
    -webkit-appearance: none;
    width: 100%;
    height: 1rem;
    border: none !important;
    outline: none !important;
    opacity: 0.8;
    transition: opacity 0.2s;
    background: var(--surface-200);
    background-color: transparent !important;
    padding: 0.25rem !important;
}
.tab-pid_tuning .tuningSlider:hover {
    opacity: 1;
}
.tab-pid_tuning .tuningSlider::-webkit-slider-runnable-track {
    -webkit-appearance: none;
    border: solid 1px var(--surface-500);
    border-radius: 4px;
    background: linear-gradient(90deg, var(--surface-300) 0%, var(--surface-400) 50%, var(--error-500) 100%);
    height: 15px;
}
.tab-pid_tuning .tuningSlider::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 23px;
    height: 23px;
    border-radius: 50%;
    background: var(--primary-500);
    border: solid 1px var(--surface-300);
    cursor: pointer;
    position: relative;
    bottom: 5px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4);
}
.tab-pid_tuning .nonExpertModeSliders .tuningSlider::-webkit-slider-runnable-track {
    background: linear-gradient(90deg, var(--surface-300) 0%, var(--surface-400) 50%, var(--error-500) 100%);
    background-size: 55%;
    background-position: 44%;
    background-repeat: no-repeat;
}
.tab-pid_tuning .disabledSliders .tuningSlider::-webkit-slider-runnable-track {
    background: linear-gradient(90deg, var(--surface-300) -50%, var(--surface-400) 50%, var(--surface-300) 150%);
    background-repeat: no-repeat;
}
.tab-pid_tuning .disabledSliders .tuningSlider::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 23px;
    height: 23px;
    border-radius: 50%;
    background: transparent;
    border: solid 1px var(--surface-300);
    cursor: pointer;
    position: relative;
    bottom: 5px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.4);
}

/* ── Slider labels ────────────────────────────────────────────────── */
.tab-pid_tuning .sliderLabels tr {
    border-bottom: 1px solid var(--surface-500);
}
.tab-pid_tuning .sliderLabels tr:last-child {
    border-bottom: none;
}
.tab-pid_tuning .sliderLabels tr td:first-child {
    text-align: end;
    width: 20%;
}
.tab-pid_tuning .sliderLabels tr td:nth-child(2) {
    text-align: center;
    width: 32px;
}
.tab-pid_tuning .sliderLabels tr td:last-child {
    width: 30px;
}
.tab-pid_tuning .sliderLabels span {
    color: var(--text);
    font-size: 12px;
}

/* ── Tuning PID sliders titlebar ──────────────────────────────────── */
.tab-pid_tuning .tuningPIDSliders .pid_titlebar th {
    text-align: center;
}
.tab-pid_tuning .tuningPIDSliders .pid_titlebar th:first-child {
    width: 20%;
    text-align: start;
}
.tab-pid_tuning .tuningPIDSliders .pid_titlebar th:first-child div {
    display: inline-block;
}
.tab-pid_tuning .tuningPIDSliders .pid_titlebar th:nth-child(2) {
    width: 32px;
}
.tab-pid_tuning .tuningPIDSliders .pid_titlebar th:last-child {
    width: 30px;
}

/* ── Tuning filter sliders titlebar ───────────────────────────────── */
.tab-pid_tuning .tuningFilterSliders .pid_titlebar th {
    text-align: center;
}
.tab-pid_tuning .tuningFilterSliders .pid_titlebar th:first-child {
    width: 10%;
    border-inline-end: none;
}
.tab-pid_tuning .tuningFilterSliders .pid_titlebar th:nth-child(2) {
    width: 30px;
}
.tab-pid_tuning .tuningFilterSliders .pid_titlebar th:last-child {
    width: 30px;
}

/* ── Notes ────────────────────────────────────────────────────────── */
.tab-pid_tuning .nonExpertModeSlidersNote,
.tab-pid_tuning .expertSettingsDetectedNote {
    text-align: center;
    padding-top: 2px;
    padding-bottom: 2px;
}
.tab-pid_tuning .dynamicNotchNyquistWarningNote {
    margin: 0;
}
.tab-pid_tuning .note-button td:nth-child(n) {
    padding-inline-start: 7px;
    padding-inline-end: 7px;
    text-align: center;
}
.tab-pid_tuning .note-button td:first-child {
    width: 75%;
    border-inline-end: none;
}
.tab-pid_tuning .note-button .regular-button {
    display: block;
    overflow-wrap: break-word;
    margin: 2px;
}

/* ── Sub-tab layouts ──────────────────────────────────────────────── */
.tab-pid_tuning .subtab-rates {
    display: flex;
    flex-flow: row wrap;
    align-items: flex-start;
    justify-content: center;
    gap: 0 10px;
}
.tab-pid_tuning .subtab-rates .cf_column {
    min-width: 380px;
    flex: 1;
}
.tab-pid_tuning .subtab-pid {
    display: flex;
    flex-flow: row wrap;
    align-items: flex-start;
    justify-content: center;
    gap: 0 10px;
}
.tab-pid_tuning .subtab-pid .cf_column {
    min-width: 450px;
    flex: 1.3;
}
.tab-pid_tuning .subtab-pid .cf_column_right {
    min-width: 300px;
    margin-inline-start: 15px;
    flex: 1;
}
.tab-pid_tuning .subtab-pid .note {
    flex: 0 0 100%;
}

/* ── Filter table ─────────────────────────────────────────────────── */
.tab-pid_tuning table.filterTable {
    table-layout: auto;
}

/* ── Rates logo ───────────────────────────────────────────────────── */
.tab-pid_tuning .cf .rates_logo_bg {
    background-color: var(--surface-300);
}
.tab-pid_tuning .rates_logo_div {
    margin-top: -10%;
    text-align: center;
}
.tab-pid_tuning .rates_logo {
    width: 80%;
    height: 80%;
}
.tab-pid_tuning .float-left {
    float: inline-start;
}

/* ── Fancy header (not under .tab-pid_tuning) ─────────────────────── */
.fancy.header {
    background-color: var(--surface-400);
    padding-top: 8px;
    font-size: 12px;
    border-bottom: 1px solid var(--surface-500);
    color: var(--surface-900);
    background-image: linear-gradient(
        315deg,
        rgba(255, 255, 255, 0.2) 10%,
        transparent 10%,
        transparent 20%,
        rgba(255, 255, 255, 0.2) 20%,
        rgba(255, 255, 255, 0.2) 30%,
        transparent 30%,
        transparent 40%,
        rgba(255, 255, 255, 0.2) 40%,
        rgba(255, 255, 255, 0.2) 50%,
        transparent 50%,
        transparent 60%,
        rgba(255, 255, 255, 0.2) 60%,
        rgba(255, 255, 255, 0.2) 70%,
        transparent 70%,
        transparent 80%,
        rgba(255, 255, 255, 0.2) 80%,
        rgba(255, 255, 255, 0.2) 90%,
        transparent 90%,
        transparent 100%,
        rgba(255, 255, 255, 0.2) 100%,
        transparent
    );
}
.fancy.header th {
    padding-bottom: 4px;
    padding-top: 4px;
    padding-inline-start: 5px;
}

/* ── pid_mode (not under .tab-pid_tuning) ─────────────────────────── */
.pid_mode {
    background-color: var(--surface-400);
    margin: 0;
    text-align: start;
    padding: 0.25rem 0.5rem;
    font-size: 12px;
    border-bottom: 1px solid var(--surface-500);
    color: var(--text);
    font-weight: normal;
    display: grid;
    grid-template-columns: auto auto;
    background-image: linear-gradient(
        315deg,
        rgba(255, 255, 255, 0.2) 10%,
        transparent 10%,
        transparent 20%,
        rgba(255, 255, 255, 0.2) 20%,
        rgba(255, 255, 255, 0.2) 30%,
        transparent 30%,
        transparent 40%,
        rgba(255, 255, 255, 0.2) 40%,
        rgba(255, 255, 255, 0.2) 50%,
        transparent 50%,
        transparent 60%,
        rgba(255, 255, 255, 0.2) 60%,
        rgba(255, 255, 255, 0.2) 70%,
        transparent 70%,
        transparent 80%,
        rgba(255, 255, 255, 0.2) 80%,
        rgba(255, 255, 255, 0.2) 90%,
        transparent 90%,
        transparent 100%,
        rgba(255, 255, 255, 0.2) 100%,
        transparent
    );
}

/* ── PID row colors (not under .tab-pid_tuning) ──────────────────── */
.pid_roll {
    background-color: var(--color-axis-roll);
}
.pid_pitch {
    background-color: var(--color-axis-pitch);
}
.pid_yaw {
    background-color: var(--color-axis-yaw);
}
.pid_roll,
.pid_pitch,
.pid_yaw {
    color: black;
}

/* ── Filter two-columns ───────────────────────────────────────────── */
.subtab-filter table tr td:first-child {
    text-align: end;
    padding-inline-start: 5px;
    width: 1%;
}
.subtab-filter .two_columns {
    display: flex;
}
.subtab-filter .two_columns .two_columns_first {
    margin-inline-end: 10px;
    height: fit-content;
}
.subtab-filter .two_columns .two_columns_second {
    margin-inline-start: 10px;
    height: fit-content;
}

/* ── Tab area ─────────────────────────────────────────────────────── */
.tabarea {
    width: calc(100% - 22px);
    position: relative;
    padding: 10px;
    border: 1px solid var(--surface-500);
    border-end-end-radius: 8px;
    border-end-start-radius: 8px;
    border-top: 0 solid var(--surface-500);
    background: transparent;
}

/* ── Responsive: 575px ────────────────────────────────────────────── */
@media all and (max-width: 575px) {
    .tab-pid_tuning dialog {
        width: calc(100% - 2em);
        border-radius: unset;
    }
    .tab-pid_tuning .subtab-pid .cf_column {
        min-width: 100%;
        width: 100%;
    }
    .tab-pid_tuning .subtab-pid .cf_column_right {
        min-width: 100%;
        margin-inline-start: 0;
    }
    .tab-pid_tuning .subtab-rates .cf_column {
        min-width: 100%;
        width: 100%;
    }
    .tab-pid_tuning .note-button td:first-child {
        width: 60%;
    }
    .tab-pid_tuning .spacer_left {
        width: 100%;
    }
    .tab-pid_tuning .sliderHeaders {
        height: 18px;
        background-color: var(--surface-400);
        line-height: 13px;
        font-size: 12px;
        border-bottom: 1px solid var(--surface-500);
        color: var(--surface-900);
        font-weight: normal;
        background-image: linear-gradient(
            315deg,
            rgba(255, 255, 255, 0.2) 10%,
            transparent 10%,
            transparent 20%,
            rgba(255, 255, 255, 0.2) 20%,
            rgba(255, 255, 255, 0.2) 30%,
            transparent 30%,
            transparent 40%,
            rgba(255, 255, 255, 0.2) 40%,
            rgba(255, 255, 255, 0.2) 50%,
            transparent 50%,
            transparent 60%,
            rgba(255, 255, 255, 0.2) 60%,
            rgba(255, 255, 255, 0.2) 70%,
            transparent 70%,
            transparent 80%,
            rgba(255, 255, 255, 0.2) 80%,
            rgba(255, 255, 255, 0.2) 90%,
            transparent 90%,
            transparent 100%,
            rgba(255, 255, 255, 0.2) 100%,
            transparent
        );
    }
    .tab-pid_tuning .sliderHeaders span {
        color: var(--surface-900);
    }
    .tab-pid_tuning .sliderLabels tr.sliderHeaders td:first-child {
        text-align: start;
    }
    .tab-pid_tuning .tuningPIDSliders .pid_titlebar th:last-child,
    .tab-pid_tuning .tuningPIDSliders .pid_titlebar th:nth-child(2) {
        width: 20%;
    }
    .tab-pid_tuning .tuningFilterSliders .pid_titlebar th:last-child,
    .tab-pid_tuning .tuningFilterSliders .pid_titlebar th:nth-child(2) {
        width: 20%;
    }
    .tab-pid_tuning .pid_titlebar th div .xs {
        text-overflow: ellipsis;
        overflow: hidden;
        white-space: nowrap;
    }
    .subtab-filter .two_columns {
        flex-wrap: wrap;
    }
    .subtab-filter .two_columns .two_columns_first {
        margin-inline-end: 0;
    }
    .subtab-filter .two_columns .two_columns_second {
        margin-inline-start: 0;
    }
}

/* ── Responsive: 900px (rates column stacking) ────────────────────── */
@media all and (max-width: 900px) {
    .tab-pid_tuning .subtab-rates {
        flex-direction: column;
    }
}

/* ── Responsive: 1205px ───────────────────────────────────────────── */
@media only screen and (max-width: 1205px) {
    .tab-pid_tuning .subtab-pid .spacer_left {
        width: 100%;
    }
}

/* ── Responsive: 1405px ───────────────────────────────────────────── */
@media only screen and (max-width: 1405px) {
    .tab-pid_tuning .subtab-rates .ratePreview.spacer_left {
        width: 100%;
    }
}
</style>
