<!--
This file is part of Betaflight.

Betaflight is free software. You can redistribute this software
and/or modify this software under the terms of the GNU General
Public License as published by the Free Software Foundation,
either version 3 of the License, or (at your option) any later
version.

Betaflight is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.

See the GNU General Public License for more details.

You should have received a copy of the GNU General Public
License along with this software.

If not, see <http://www.gnu.org/licenses/>.
-->
<template>
    <UiBox type="neutral" :title="$t('mavlinkControlTitle')" :help="$t('mavlinkControlHelp')">
        <p v-if="!mavlink.vehicle" class="text-sm text-muted">{{ $t("mavlinkNotConnected") }}</p>
        <template v-else>
            <SettingRow :label="$t('mavlinkFlightMode')">
                <div class="flex items-center gap-2">
                    <USelect
                        :model-value="control.currentMode?.customMode"
                        :items="modeItems"
                        :placeholder="control.currentMode ? undefined : $t('mavlinkModeUnknown')"
                        :disabled="busy || modeItems.length === 0"
                        :loading="!control.modesComplete"
                        size="xs"
                        class="min-w-40"
                        :aria-label="$t('mavlinkFlightMode')"
                        data-testid="mavlink-mode"
                        @update:model-value="selectMode(Number($event))"
                    />
                    <UBadge v-if="control.currentMode" variant="soft" size="sm" data-testid="mavlink-current-mode">
                        {{ control.currentMode.name }}
                    </UBadge>
                </div>
            </SettingRow>

            <div class="flex gap-2 justify-end">
                <UButton
                    v-if="!mavlink.armed"
                    variant="soft"
                    :disabled="busy"
                    data-testid="mavlink-arm"
                    @click="ask('arm')"
                >
                    {{ $t("mavlinkArm") }}
                </UButton>
                <UButton v-else color="error" :disabled="busy" data-testid="mavlink-disarm" @click="ask('disarm')">
                    {{ $t("mavlinkDisarm") }}
                </UButton>
                <UButton
                    variant="soft"
                    color="warning"
                    :disabled="busy || !mavlink.armed"
                    data-testid="mavlink-rtl"
                    @click="ask('rtl')"
                >
                    {{ $t("mavlinkReturnToLaunch") }}
                </UButton>
            </div>

            <output v-if="outcome" :class="['block text-sm', outcome.ok ? 'text-muted' : 'text-error']">
                {{ outcome.text }}
            </output>
        </template>

        <Dialog :model-value="confirming !== null" :title="confirmTitle" @update:model-value="cancel()">
            <p>{{ confirmBody }}</p>
            <template #footer>
                <div class="flex gap-2 justify-end">
                    <UButton variant="soft" color="neutral" @click="cancel()">{{ $t("cancel") }}</UButton>
                    <UButton color="error" data-testid="mavlink-confirm" @click="confirm">{{ confirmTitle }}</UButton>
                </div>
            </template>
        </Dialog>
    </UiBox>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useTranslation } from "i18next-vue";
import UiBox from "@/components/elements/UiBox.vue";
import SettingRow from "@/components/elements/SettingRow.vue";
import Dialog from "@/components/elements/Dialog.vue";
import { useMavlinkConfirmation } from "@/composables/useMavlinkConfirmation";
import type { CommandResult } from "@/js/protocols/mavlink/commands";
import { MAV_RESULT } from "@/js/protocols/mavlink/definitions";
import { useMavlinkStore } from "@/stores/mavlink";
import { useMavlinkControlStore } from "@/stores/mavlinkControl";

type Action = "arm" | "disarm" | "rtl";

const { t } = useTranslation();
const mavlink = useMavlinkStore();
const control = useMavlinkControlStore();

const busy = ref(false);
const { confirming, ask, cancel, take } = useMavlinkConfirmation<Action>();
const outcome = ref<{ ok: boolean; text: string } | null>(null);

const modeItems = computed(() => control.selectableModes.map((m) => ({ label: m.name, value: m.customMode })));

const ACTION_KEYS: Record<Action, { title: string; body: string }> = {
    arm: { title: "mavlinkArm", body: "mavlinkArmConfirm" },
    disarm: { title: "mavlinkDisarm", body: "mavlinkDisarmConfirm" },
    rtl: { title: "mavlinkReturnToLaunch", body: "mavlinkReturnToLaunchConfirm" },
};
const confirmTitle = computed(() => (confirming.value ? t(ACTION_KEYS[confirming.value].title) : ""));
const confirmBody = computed(() => (confirming.value ? t(ACTION_KEYS[confirming.value].body) : ""));

function describe(result: CommandResult, unsupportedKey = "mavlinkResultUnsupported"): { ok: boolean; text: string } {
    switch (result.result) {
        case MAV_RESULT.ACCEPTED:
            return { ok: true, text: t("mavlinkResultAccepted") };
        case MAV_RESULT.TEMPORARILY_REJECTED:
            return { ok: false, text: t("mavlinkResultTemporarilyRejected") };
        case MAV_RESULT.UNSUPPORTED:
            return { ok: false, text: t(unsupportedKey) };
        case null:
            return { ok: false, text: t("mavlinkResultNoAnswer") };
        default:
            return { ok: false, text: t("mavlinkResultRefused") };
    }
}

// An outcome belongs to the vehicle the command went to; another vehicle taking over clears it.
watch(
    () => mavlink.vehicleId,
    () => (outcome.value = null),
);

async function run(task: () => Promise<CommandResult>, unsupportedKey?: string): Promise<void> {
    busy.value = true;
    outcome.value = null;
    const vehicleId = mavlink.vehicleId;
    try {
        const result = await task();
        // A command cancelled by a vehicle change says nothing about the vehicle now shown.
        if (mavlink.vehicleId === vehicleId) {
            outcome.value = describe(result, unsupportedKey);
        }
    } finally {
        busy.value = false;
    }
}

function selectMode(customMode: number): void {
    const mode = control.modes.find((m) => m.customMode === customMode);
    if (mode && mode.customMode !== control.currentMode?.customMode) {
        void run(() => control.setMode(mode));
    }
}

function confirm(): void {
    const action = take();
    if (action === "arm") {
        void run(control.arm, "mavlinkArmUnsupported");
    } else if (action === "disarm") {
        void run(control.disarm);
    } else if (action === "rtl") {
        void run(control.returnToLaunch);
    }
}
</script>
