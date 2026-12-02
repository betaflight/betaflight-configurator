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
    <UiBox type="neutral" :title="$t('mavlinkStatusTitle')">
        <p v-if="mavlink.status !== 'connected'" class="text-sm text-muted">{{ $t("mavlinkNotConnected") }}</p>
        <p v-else-if="!vehicle" class="text-sm text-muted" data-testid="mavlink-waiting">
            {{ $t("mavlinkNoVehicle") }}
        </p>
        <template v-else>
            <UiBox v-if="!mavlink.vehicleAlive" role="alert" highlight>
                <p class="text-sm">
                    {{ $t("mavlinkVehicleLost") }}
                </p>
            </UiBox>
            <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                <dt>{{ $t("mavlinkAutopilot") }}</dt>
                <dd data-testid="mavlink-autopilot">
                    {{
                        mavlink.isBetaflight
                            ? $t("mavlinkAutopilotBetaflight")
                            : $t("mavlinkAutopilotOther", { id: autopilotName })
                    }}
                </dd>
                <dt>{{ $t("mavlinkFirmwareVersion") }}</dt>
                <dd>{{ firmwareVersion ?? $t("mavlinkNoData") }}</dd>
                <dt>{{ $t("mavlinkSystemId") }}</dt>
                <dd>{{ vehicle.sysid }} / {{ vehicle.compid }}</dd>
                <dt>{{ $t("mavlinkSystemStatus") }}</dt>
                <dd>{{ systemStatus }}</dd>
                <dt>{{ $t("mavlinkArmState") }}</dt>
                <dd>
                    <UBadge :color="vehicleArmed ? 'error' : 'neutral'" variant="soft" size="sm">
                        {{ vehicleArmed ? $t("mavlinkArmed") : $t("mavlinkDisarmed") }}
                    </UBadge>
                </dd>
                <dt>{{ $t("mavlinkParamsProtocol") }}</dt>
                <dd>{{ mavlink.supportsParams ? $t("mavlinkYes") : $t("mavlinkNo") }}</dd>
            </dl>
        </template>
        <p v-if="stats" class="text-xs text-muted">
            {{ $t("mavlinkLinkStats", stats) }}
        </p>
    </UiBox>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";
import UiBox from "@/components/elements/UiBox.vue";
import { MAV_AUTOPILOT, MAV_STATE } from "@/js/protocols/mavlink/definitions";
import { mavlinkEnumName } from "@/js/protocols/mavlink/enumName";
import { useMavlinkStore } from "@/stores/mavlink";
import { useMavlinkGcsFailsafe } from "@/composables/useMavlinkGcsFailsafe";

const mavlink = useMavlinkStore();
const { vehicleArmed } = useMavlinkGcsFailsafe();

const vehicle = computed(() => mavlink.vehicle);
const autopilotName = computed(() => mavlinkEnumName(MAV_AUTOPILOT, vehicle.value?.autopilot ?? -1));
const systemStatus = computed(() => mavlinkEnumName(MAV_STATE, vehicle.value?.systemStatus ?? -1));

/** flight_sw_version packs major, minor and patch in its top three bytes. */
const firmwareVersion = computed(() => {
    const version = mavlink.autopilotVersion?.flightSwVersion;
    if (!version) {
        return null;
    }
    return `${(version >>> 24) & 0xff}.${(version >>> 16) & 0xff}.${(version >>> 8) & 0xff}`;
});

// The link's counters aren't reactive; sample them once a second.
const stats = ref<{ frames: number; crcErrors: number; bytesReceived: number } | null>(null);
const timer = setInterval(() => {
    const link = mavlink.getLink();
    stats.value = link ? link.stats : null;
}, 1000);
onUnmounted(() => clearInterval(timer));
</script>
