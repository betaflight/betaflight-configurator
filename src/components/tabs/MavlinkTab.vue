<template>
    <BaseTab tab-name="mavlink">
        <div class="content_wrapper tab-mavlink">
            <div class="tab_title">{{ $t("tabMavlink") }}</div>
            <p class="text-sm text-muted mb-2">{{ $t("mavlinkIntro") }}</p>

            <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div class="flex flex-col gap-4">
                    <MavlinkLinkPanel />
                    <MavlinkStatusPanel />
                    <MavlinkControlPanel />
                </div>
                <MavlinkTelemetryPanel />
            </div>

            <MavlinkGuidedPanel class="mt-4" />
            <MavlinkMissionPanel class="mt-4" />
            <MavlinkParamsPanel class="mt-4" />
        </div>
    </BaseTab>
</template>

<script setup lang="ts">
import { watch } from "vue";
import BaseTab from "./BaseTab.vue";
import MavlinkLinkPanel from "./mavlink/MavlinkLinkPanel.vue";
import MavlinkStatusPanel from "./mavlink/MavlinkStatusPanel.vue";
import MavlinkControlPanel from "./mavlink/MavlinkControlPanel.vue";
import MavlinkTelemetryPanel from "./mavlink/MavlinkTelemetryPanel.vue";
import MavlinkParamsPanel from "./mavlink/MavlinkParamsPanel.vue";
import MavlinkGuidedPanel from "./mavlink/MavlinkGuidedPanel.vue";
import MavlinkMissionPanel from "./mavlink/MavlinkMissionPanel.vue";
import { useMavlinkStore } from "@/stores/mavlink";
import { useMavlinkParamsStore } from "@/stores/mavlinkParams";

const mavlink = useMavlinkStore();
const params = useMavlinkParamsStore();

// Read the settings once the vehicle says it serves them, so the failsafe warning and the list are current.
watch(
    () => mavlink.supportsParams && mavlink.vehicleAlive,
    (ready) => {
        if (ready && params.loadedFrom !== "mavlink" && !params.loading) {
            void params.load();
        }
    },
    { immediate: true },
);
</script>
