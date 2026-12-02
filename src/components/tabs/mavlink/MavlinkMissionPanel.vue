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
    <UiBox type="neutral" :title="$t('mavlinkMissionTitle')" :help="$t('mavlinkMissionHelp')">
        <p v-if="!mavlink.vehicle" class="text-sm text-muted">{{ $t("mavlinkNotConnected") }}</p>
        <template v-else>
            <UiBox v-if="mission.stale" role="alert" data-testid="mavlink-mission-stale" highlight>
                <p class="text-sm">
                    {{ $t("mavlinkMissionStale") }}
                </p>
            </UiBox>

            <p v-if="mission.items === null" class="text-sm text-muted">{{ $t("mavlinkMissionNotRead") }}</p>
            <p v-else-if="mission.items.length === 0" class="text-sm text-muted">{{ $t("mavlinkMissionEmpty") }}</p>
            <table v-else class="text-sm w-full" data-testid="mavlink-mission-items">
                <thead>
                    <tr class="text-left text-muted">
                        <th class="pr-2">#</th>
                        <th class="pr-2">{{ $t("mavlinkMissionItem") }}</th>
                        <th class="text-right">{{ $t("mavlinkMissionValue") }}</th>
                    </tr>
                </thead>
                <tbody>
                    <tr
                        v-for="(item, seq) in mission.items"
                        :key="seq"
                        :class="{ 'font-semibold': seq === mission.currentSeq }"
                        :aria-current="seq === mission.currentSeq ? 'step' : undefined"
                    >
                        <td class="pr-2">{{ seq + 1 }}</td>
                        <td class="pr-2">{{ itemLabel(item) }}</td>
                        <td class="text-right">{{ itemValue(item) }}</td>
                    </tr>
                </tbody>
            </table>

            <div v-if="report" class="text-sm flex flex-col gap-1" data-testid="mavlink-mission-report">
                <output :class="['block', report.result === ACCEPTED ? 'text-muted' : 'text-error']">
                    {{ resultText(report.result) }}
                </output>
                <UiBox v-if="(report.result === ACCEPTED && !report.verified) || notes.length" highlight>
                    <p v-if="report.result === ACCEPTED && !report.verified">{{ $t("mavlinkMissionUnverified") }}</p>
                    <ul v-if="notes.length" class="list-disc ps-5">
                        <li v-for="note in notes" :key="note">{{ note }}</li>
                    </ul>
                </UiBox>
            </div>

            <div class="flex flex-wrap gap-2 justify-end">
                <UButton
                    variant="soft"
                    :loading="mission.busy"
                    :disabled="mission.busy"
                    data-testid="mavlink-mission-read"
                    @click="mission.download()"
                >
                    {{ $t("mavlinkMissionRead") }}
                </UButton>
                <UButton
                    :disabled="mission.busy || plan.length === 0"
                    data-testid="mavlink-mission-upload"
                    @click="confirming = 'upload'"
                >
                    {{ $t("mavlinkMissionUpload", { count: plan.length }) }}
                </UButton>
                <UButton
                    color="error"
                    variant="soft"
                    :disabled="mission.busy"
                    data-testid="mavlink-mission-clear"
                    @click="confirming = 'clear'"
                >
                    {{ $t("mavlinkMissionClear") }}
                </UButton>
            </div>
        </template>

        <Dialog :model-value="confirming !== null" :title="confirmTitle" @update:model-value="confirming = null">
            <p>{{ confirming === "upload" ? $t("mavlinkMissionUploadConfirm") : $t("mavlinkMissionClearConfirm") }}</p>
            <template #footer>
                <div class="flex gap-2 justify-end">
                    <UButton variant="soft" color="neutral" @click="confirming = null">{{ $t("cancel") }}</UButton>
                    <UButton color="warning" data-testid="mavlink-mission-confirm" @click="confirm">
                        {{ confirmTitle }}
                    </UButton>
                </div>
            </template>
        </Dialog>
    </UiBox>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useTranslation } from "i18next-vue";
import UiBox from "@/components/elements/UiBox.vue";
import Dialog from "@/components/elements/Dialog.vue";
import { useFlightPlan } from "@/composables/useFlightPlan";
import { MAV_CMD, MAV_MISSION_RESULT } from "@/js/protocols/mavlink/definitions";
import { mavlinkEnumName } from "@/js/protocols/mavlink/enumName";
import type { MissionItem } from "@/js/protocols/mavlink/missionItems";
import { useMavlinkStore } from "@/stores/mavlink";
import { useMavlinkMissionStore } from "@/stores/mavlinkMission";

const { t } = useTranslation();
const mavlink = useMavlinkStore();
const mission = useMavlinkMissionStore();
const { sortedWaypoints, loadPlan } = useFlightPlan();

const ACCEPTED = MAV_MISSION_RESULT.MAV_MISSION_ACCEPTED;
const confirming = ref<"upload" | "clear" | null>(null);
const plan = computed(() => sortedWaypoints.value);
const report = computed(() => mission.lastUpload);

const confirmTitle = computed(() =>
    confirming.value === "upload" ? t("mavlinkMissionUpload", { count: plan.value.length }) : t("mavlinkMissionClear"),
);

const LABELS: Record<number, string> = {
    [MAV_CMD.NAV_LOITER_TIME]: "flightPlanTypeHold",
    [MAV_CMD.NAV_LOITER_TURNS]: "mavlinkMissionOrbit",
    [MAV_CMD.NAV_LOITER_UNLIM]: "flightPlanTypeHold",
    [MAV_CMD.NAV_LAND]: "flightPlanTypeLand",
    [MAV_CMD.NAV_TAKEOFF]: "flightPlanTypeTakeoff",
    [MAV_CMD.NAV_CONTINUE_AND_CHANGE_ALT]: "flightPlanTypeAltChange",
    [MAV_CMD.NAV_DELAY]: "flightPlanTypeDelay",
    [MAV_CMD.NAV_SET_YAW_SPEED]: "flightPlanTypeYawRate",
    [MAV_CMD.DO_CHANGE_SPEED]: "mavlinkMissionSpeed",
};

function itemLabel(item: MissionItem): string {
    if (item.command === MAV_CMD.NAV_WAYPOINT) {
        // Firmware without mission ids reads every waypoint back as flyover, so it can't be told apart.
        if (mission.loadedMissionId === 0) {
            return t("mavlinkMissionWaypoint");
        }
        return t(item.param3 > 0 ? "flightPlanTypeFlyby" : "flightPlanTypeFlyover");
    }
    const key = LABELS[item.command];
    return key ? t(key) : mavlinkEnumName(MAV_CMD, item.command);
}

function itemValue(item: MissionItem): string {
    switch (item.command) {
        case MAV_CMD.DO_CHANGE_SPEED:
            return t("mavlinkMissionSpeedValue", { speed: item.param2.toFixed(1) });
        case MAV_CMD.NAV_DELAY:
            return t("mavlinkMissionSeconds", { seconds: item.param1.toFixed(0) });
        case MAV_CMD.NAV_SET_YAW_SPEED:
            return t("mavlinkMissionYawRate", { rate: item.param2.toFixed(0) });
        default:
            return t("mavlinkMissionAltitude", { altitude: item.z.toFixed(1) });
    }
}

function resultText(result: number | null): string {
    switch (result) {
        case MAV_MISSION_RESULT.MAV_MISSION_ACCEPTED:
            return t("mavlinkMissionUploaded");
        case MAV_MISSION_RESULT.MAV_MISSION_DENIED:
            return t("mavlinkMissionDenied");
        case MAV_MISSION_RESULT.MAV_MISSION_NO_SPACE:
            return t("mavlinkMissionNoSpace");
        case null:
            return t("mavlinkResultNoAnswer");
        default:
            return t("mavlinkMissionRefused", { reason: mavlinkEnumName(MAV_MISSION_RESULT, result, "MAV_MISSION_") });
    }
}

const NOTE_KEYS: Record<string, string> = {
    figure8: "mavlinkMissionLossFigure8",
    flyover: "mavlinkMissionLossFlyover",
    speed: "mavlinkMissionDiffSpeed",
    duration: "mavlinkMissionDiffDuration",
    missing: "mavlinkMissionDiffMissing",
    position: "mavlinkMissionDiffPosition",
    altitude: "mavlinkMissionDiffAltitude",
    value: "mavlinkMissionDiffValue",
    extra: "mavlinkMissionDiffExtra",
};

/** What the vehicle didn't keep, one line per waypoint and kind, numbered as in the Flight Plan tab. */
const notes = computed(() => {
    const value = report.value;
    if (!value) {
        return [];
    }
    return [...value.losses, ...value.differences].map((entry) =>
        t(NOTE_KEYS[entry.kind], { waypoint: entry.waypoint + 1 }),
    );
});

function confirm(): void {
    const action = confirming.value;
    confirming.value = null;
    if (action === "upload") {
        void mission.uploadPlan(plan.value);
    } else if (action === "clear") {
        void mission.clear();
    }
}

onMounted(() => {
    // The Flight Plan tab keeps its plan in local storage; read it when that tab hasn't been opened.
    if (plan.value.length === 0) {
        loadPlan();
    }
});
</script>
