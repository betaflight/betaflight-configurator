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
    <UiBox type="neutral" :title="$t('mavlinkParamsTitle')" :help="$t('mavlinkParamsHelp')">
        <template #title>
            <UBadge v-if="params.loadedFrom" variant="soft" size="sm" color="neutral">
                {{ params.loadedFrom === "mavlink" ? $t("mavlinkParamsViaMavlink") : $t("mavlinkParamsViaCli") }}
            </UBadge>
        </template>

        <p v-if="!params.backend" class="text-sm text-muted">{{ $t("mavlinkParamsUnavailable") }}</p>
        <UiBox v-else-if="params.loadedFrom && params.loadedFrom !== params.backend" highlight>
            <p class="text-sm">
                {{ $t("mavlinkParamsBackendChanged") }}
            </p>
        </UiBox>
        <UiBox v-if="params.loadedFrom === 'mavlink' && !params.complete" role="alert" highlight>
            <p class="text-sm">
                {{ $t("mavlinkParamsIncomplete") }}
            </p>
        </UiBox>
        <p v-if="params.loadedFrom && params.params.length === 0" class="text-sm text-muted">
            {{ $t("mavlinkParamsNone") }}
        </p>

        <div v-for="group in groups" :key="group.key" class="flex flex-col gap-1">
            <h3 class="text-sm font-semibold mt-2">{{ $t(group.label) }}</h3>
            <SettingRow
                v-for="param in group.params"
                :key="param.id"
                :label="label(param.id)"
                :help="param.cliName ? $t('mavlinkParamCliName', { name: param.cliName }) : ''"
            >
                <div class="flex items-center gap-2">
                    <USelect
                        v-if="param.options"
                        :model-value="param.value"
                        :items="param.options.map((name, value) => ({ label: name, value }))"
                        :disabled="busy"
                        size="xs"
                        class="min-w-40"
                        :aria-label="label(param.id)"
                        @update:model-value="write(param.id, Number($event))"
                    />
                    <UInputNumber
                        v-else
                        :model-value="param.value"
                        :min="param.min ?? undefined"
                        :max="param.max ?? undefined"
                        :disabled="busy"
                        size="xs"
                        orientation="vertical"
                        class="w-40"
                        :aria-label="label(param.id)"
                        :data-testid="`mavlink-param-${param.id}`"
                        @update:model-value="$event !== null && $event !== undefined && write(param.id, $event)"
                    />
                    <span v-if="rowErrors[param.id]" class="text-xs text-error" role="alert">
                        {{ rowErrors[param.id] }}
                    </span>
                </div>
            </SettingRow>
        </div>

        <div class="flex gap-2 justify-end items-center">
            <span v-if="params.unsaved" class="text-sm text-muted">{{ $t("mavlinkParamsUnsaved") }}</span>
            <UButton
                variant="soft"
                :disabled="!params.backend"
                :loading="params.loading"
                data-testid="mavlink-params-load"
                @click="params.load()"
            >
                {{ params.loadedFrom ? $t("mavlinkParamsReload") : $t("mavlinkParamsLoad") }}
            </UButton>
            <UButton
                :disabled="!params.unsaved || busy"
                :loading="saving"
                data-testid="mavlink-params-save"
                @click="save"
            >
                {{ $t("save") }}
            </UButton>
        </div>
    </UiBox>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import { useTranslation } from "i18next-vue";
import UiBox from "@/components/elements/UiBox.vue";
import SettingRow from "@/components/elements/SettingRow.vue";
import { gui_log } from "@/js/gui_log";
import { useMavlinkParamsStore, type MavlinkParamEntry, type ParamWriteResult } from "@/stores/mavlinkParams";

const { t, i18next } = useTranslation();
const params = useMavlinkParamsStore();

const GROUPS = [
    { key: "GCS_", label: "mavlinkParamGroupGcs" },
    { key: "AP_", label: "mavlinkParamGroupAutopilot" },
    { key: "WP_", label: "mavlinkParamGroupWaypoint" },
    { key: "SR_", label: "mavlinkParamGroupStreamRate" },
];

const groups = computed(() => {
    const result = GROUPS.map((g) => ({ ...g, params: [] as MavlinkParamEntry[] }));
    const other = { key: "", label: "mavlinkParamGroupOther", params: [] as MavlinkParamEntry[] };
    for (const param of params.params) {
        (result.find((g) => param.id.startsWith(g.key)) ?? other).params.push(param);
    }
    return [...result, other].filter((g) => g.params.length > 0);
});

const pending = ref(0);
const saving = ref(false);
const busy = computed(() => pending.value > 0 || saving.value || params.loading);
const rowErrors = reactive<Record<string, string>>({});

/** A setting's translated label, or its MAVLink id for one this version doesn't know. */
function label(id: string): string {
    const key = `mavlinkParam_${id}`;
    return i18next.exists(key) ? t(key) : id;
}

function failure(id: string, result: ParamWriteResult): string {
    if (result.ok) {
        return "";
    }
    if (result.reason === "timeout") {
        return t("mavlinkParamTimeout", { id });
    }
    return result.reason === "unavailable" ? t("mavlinkParamsBackendChanged") : t("mavlinkParamRejected", { id });
}

async function write(id: string, value: number): Promise<void> {
    delete rowErrors[id];
    pending.value++;
    try {
        const result = await params.set(id, value);
        if (!result.ok) {
            rowErrors[id] = failure(id, result);
        }
    } finally {
        pending.value--;
    }
}

async function save(): Promise<void> {
    saving.value = true;
    try {
        const result = await params.save();
        gui_log(result.ok ? t("mavlinkParamsSaved") : t("mavlinkParamsSaveFailed"));
    } finally {
        saving.value = false;
    }
}
</script>
