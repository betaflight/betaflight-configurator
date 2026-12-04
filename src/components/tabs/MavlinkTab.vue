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

// Read the settings for each vehicle once it says it serves them; a new vehicle has its own.
watch(
    () => ({
        vehicle: mavlink.vehicle ? mavlink.vehicleId : null,
        ready: mavlink.supportsParams && mavlink.vehicleAlive,
    }),
    ({ ready }) => {
        if (ready && params.loadedFrom !== "mavlink" && !params.loading) {
            void params.load();
        }
    },
    { immediate: true },
);
</script>
