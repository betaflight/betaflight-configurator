<template>
    <UiBox type="neutral" :title="$t('mavlinkTelemetryTitle')">
        <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt>{{ $t("mavlinkAttitude") }}</dt>
            <dd data-testid="mavlink-attitude">
                <template v-if="telemetry.attitude">
                    {{ deg(telemetry.attitude.roll) }} / {{ deg(telemetry.attitude.pitch) }} /
                    {{ deg(telemetry.attitude.yaw) }}
                </template>
                <template v-else>{{ $t("mavlinkNoData") }}</template>
            </dd>
            <dt>{{ $t("mavlinkBattery") }}</dt>
            <dd data-testid="mavlink-battery">
                {{ battery }}
            </dd>
            <dt>{{ $t("mavlinkGps") }}</dt>
            <dd>
                <template v-if="telemetry.gps">
                    {{
                        $t("mavlinkGpsFix", {
                            fix: fixName,
                            sats: telemetry.gps.satellites ?? $t("mavlinkNoData"),
                        })
                    }}
                    <span v-if="telemetry.gps.fixType >= 2" class="text-muted">
                        {{ telemetry.gps.lat.toFixed(6) }}, {{ telemetry.gps.lon.toFixed(6) }}
                    </span>
                </template>
                <template v-else>{{ $t("mavlinkNoData") }}</template>
            </dd>
            <dt>{{ $t("mavlinkHud") }}</dt>
            <dd>
                <template v-if="telemetry.hud">
                    {{
                        $t("mavlinkHudValues", {
                            alt: telemetry.hud.alt.toFixed(1),
                            speed: telemetry.hud.groundspeed.toFixed(1),
                            heading: telemetry.hud.heading,
                            throttle: telemetry.hud.throttle,
                        })
                    }}
                </template>
                <template v-else>{{ $t("mavlinkNoData") }}</template>
            </dd>
        </dl>

        <UiBox type="neutral" :title="$t('mavlinkRatesTitle')" :help="$t('mavlinkRatesHelp')" collapsible>
            <p v-if="rates.length === 0" class="text-sm text-muted">{{ $t("mavlinkNoData") }}</p>
            <table v-else class="text-sm w-full">
                <thead>
                    <tr class="text-muted">
                        <th scope="col" class="font-normal text-left pr-4">{{ $t("mavlinkRatesMessage") }}</th>
                        <th scope="col" class="font-normal text-right">{{ $t("mavlinkRatesRate") }}</th>
                    </tr>
                </thead>
                <tbody>
                    <tr v-for="[name, rate] in rates" :key="name">
                        <td class="font-mono pr-4">{{ name }}</td>
                        <td class="text-right">{{ $t("mavlinkRateHz", { rate: rate.toFixed(1) }) }}</td>
                    </tr>
                </tbody>
            </table>
        </UiBox>

        <UiBox type="neutral" :title="$t('mavlinkStatusTextTitle')" collapsible>
            <p v-if="telemetry.statusTexts.length === 0" class="text-sm text-muted">{{ $t("mavlinkNoData") }}</p>
            <ul v-else class="text-sm font-mono" aria-live="polite">
                <li v-for="entry in telemetry.statusTexts" :key="entry.at + entry.text">
                    <span class="text-muted">{{ severityName(entry.severity) }}</span> {{ entry.text }}
                </li>
            </ul>
        </UiBox>
    </UiBox>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useTranslation } from "i18next-vue";
import UiBox from "@/components/elements/UiBox.vue";
import { GPS_FIX_TYPE, MAV_SEVERITY } from "@/js/protocols/mavlink/definitions";
import { mavlinkEnumName } from "@/js/protocols/mavlink/enumName";
import { useMavlinkTelemetryStore } from "@/stores/mavlinkTelemetry";

const { t } = useTranslation();
const telemetry = useMavlinkTelemetryStore();

const deg = (value: number) => `${value.toFixed(1)}°`;
const severityName = (severity: number) => mavlinkEnumName(MAV_SEVERITY, severity);
const fixName = computed(() => mavlinkEnumName(GPS_FIX_TYPE, telemetry.gps?.fixType ?? -1, "GPS_FIX_TYPE_"));

const battery = computed(() => {
    const b = telemetry.battery;
    if (!b) {
        return t("mavlinkNoData");
    }
    const none = t("mavlinkNoData");
    return t("mavlinkBatteryValues", {
        voltage: b.voltage === null ? none : b.voltage.toFixed(2),
        current: b.current === null ? none : b.current.toFixed(1),
        remaining: b.remaining === null ? none : b.remaining,
    });
});

const rates = computed(() => Object.entries(telemetry.rates).sort(([a], [b]) => a.localeCompare(b)));
</script>
