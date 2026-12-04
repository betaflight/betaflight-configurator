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
    <UiBox type="neutral" :title="$t('mavlinkGuidedTitle')" :help="$t('mavlinkGuidedHelp')" class="mavlink-guided">
        <div class="grid grid-cols-1 xl:grid-cols-[2fr_1fr] gap-4">
            <div ref="mapContainerRef" class="map-container">
                <div ref="mapRef" class="map" data-testid="mavlink-guided-map"></div>
                <div v-if="isLoading" class="map-loading">{{ $t("flightPlanLoading") }}</div>
            </div>

            <div class="flex flex-col gap-2">
                <p class="text-sm text-muted">
                    {{
                        target
                            ? $t("mavlinkGuidedTarget", { lat: target.lat.toFixed(6), lon: target.lon.toFixed(6) })
                            : $t("mavlinkGuidedPickTarget")
                    }}
                </p>
                <SettingRow :label="$t('mavlinkGuidedLatitude')">
                    <UInputNumber
                        v-model="targetLat"
                        :min="-90"
                        :max="90"
                        :step="0.000001"
                        :format-options="COORDINATE_FORMAT"
                        size="xs"
                        orientation="vertical"
                        class="w-40"
                        :aria-label="$t('mavlinkGuidedLatitude')"
                        data-testid="mavlink-guided-lat"
                    />
                </SettingRow>
                <SettingRow :label="$t('mavlinkGuidedLongitude')">
                    <UInputNumber
                        v-model="targetLon"
                        :min="-180"
                        :max="180"
                        :step="0.000001"
                        :format-options="COORDINATE_FORMAT"
                        size="xs"
                        orientation="vertical"
                        class="w-40"
                        :aria-label="$t('mavlinkGuidedLongitude')"
                        data-testid="mavlink-guided-lon"
                    />
                </SettingRow>
                <SettingRow :label="$t('mavlinkGuidedAltitude')" :help="$t('mavlinkGuidedAltitudeHelp')">
                    <UInputNumber
                        v-model="altitude"
                        :min="0"
                        :max="500"
                        size="xs"
                        orientation="vertical"
                        class="w-40"
                        :aria-label="$t('mavlinkGuidedAltitude')"
                    />
                </SettingRow>
                <SettingRow :label="$t('mavlinkGuidedSpeed')" :help="$t('mavlinkGuidedSpeedHelp')">
                    <UInputNumber
                        v-model="speed"
                        :min="0"
                        :max="30"
                        :step="0.5"
                        size="xs"
                        orientation="vertical"
                        class="w-40"
                        :aria-label="$t('mavlinkGuidedSpeed')"
                    />
                </SettingRow>
                <SettingRow :label="$t('mavlinkGuidedOrbitRadius')">
                    <UInputNumber
                        v-model="radius"
                        :min="1"
                        :max="500"
                        size="xs"
                        orientation="vertical"
                        class="w-40"
                        :aria-label="$t('mavlinkGuidedOrbitRadius')"
                    />
                </SettingRow>

                <div class="grid grid-cols-2 gap-2">
                    <UButton
                        :disabled="!ready || altitude === null"
                        data-testid="mavlink-takeoff"
                        @click="ask('takeoff')"
                    >
                        {{ $t("mavlinkGuidedTakeoff") }}
                    </UButton>
                    <UButton :disabled="!ready" color="warning" data-testid="mavlink-land" @click="ask('land')">
                        {{ $t("mavlinkGuidedLand") }}
                    </UButton>
                    <UButton :disabled="!ready || !target" data-testid="mavlink-goto" @click="ask('goTo')">
                        {{ $t("mavlinkGuidedGoTo") }}
                    </UButton>
                    <UButton :disabled="!ready || !target" data-testid="mavlink-orbit" @click="ask('orbit')">
                        {{ $t("mavlinkGuidedOrbit") }}
                    </UButton>
                    <UButton :disabled="!ready" variant="soft" data-testid="mavlink-pause" @click="run(control.pause)">
                        {{ $t("mavlinkGuidedPause") }}
                    </UButton>
                    <UButton
                        :disabled="!ready || !control.missionPaused"
                        variant="soft"
                        data-testid="mavlink-resume"
                        @click="ask('resume')"
                    >
                        {{ $t("mavlinkGuidedResume") }}
                    </UButton>
                    <UButton
                        :disabled="!ready || !mission.vehicleTotal"
                        variant="soft"
                        data-testid="mavlink-mission"
                        @click="ask('startMission')"
                    >
                        {{ $t("mavlinkGuidedStartMission") }}
                    </UButton>
                    <UButton
                        :disabled="!ready"
                        variant="soft"
                        data-testid="mavlink-speed"
                        @click="run(() => control.changeSpeed(speed))"
                    >
                        {{ speed === null ? $t("mavlinkGuidedResetSpeed") : $t("mavlinkGuidedSetSpeed") }}
                    </UButton>
                </div>

                <output v-if="outcome" :class="['block text-sm', outcome.ok ? 'text-muted' : 'text-error']">
                    {{ outcome.text }}
                </output>
            </div>
        </div>

        <Dialog :model-value="confirming !== null" :title="confirmTitle" @update:model-value="cancel()">
            <p>{{ confirmBody }}</p>
            <template #footer>
                <div class="flex gap-2 justify-end">
                    <UButton variant="soft" color="neutral" @click="cancel()">{{ $t("cancel") }}</UButton>
                    <UButton color="warning" data-testid="mavlink-guided-confirm" @click="confirm">
                        {{ confirmTitle }}
                    </UButton>
                </div>
            </template>
        </Dialog>
    </UiBox>
</template>

<script setup lang="ts">
import { computed, ref, watch, type Ref } from "vue";
import { useTranslation } from "i18next-vue";
import { Feature } from "ol";
import type MapBrowserEvent from "ol/MapBrowserEvent";
import { LineString, Point } from "ol/geom";
import { Vector as LayerVector } from "ol/layer";
import { fromLonLat, toLonLat } from "ol/proj";
import { Vector as SourceVector } from "ol/source";
import { Circle, Fill, Stroke, Style, Text } from "ol/style";
import UiBox from "@/components/elements/UiBox.vue";
import SettingRow from "@/components/elements/SettingRow.vue";
import Dialog from "@/components/elements/Dialog.vue";
import { useLocatedMap, type LocatedMapInstance } from "@/composables/useLocatedMap";
import { useMavlinkCommandOutcome } from "@/composables/useMavlinkCommandOutcome";
import { useMavlinkConfirmation } from "@/composables/useMavlinkConfirmation";
import { getCssVar } from "@/js/utils/cssVar";
import { useMavlinkStore } from "@/stores/mavlink";
import { useMavlinkControlStore, type GuidedTarget } from "@/stores/mavlinkControl";
import { useMavlinkTelemetryStore } from "@/stores/mavlinkTelemetry";
import { useMavlinkMissionStore } from "@/stores/mavlinkMission";
import { isPositionalItem } from "@/js/protocols/mavlink/missionItems";

type Action = "takeoff" | "land" | "goTo" | "orbit" | "resume" | "startMission";

const { t } = useTranslation();
const mavlink = useMavlinkStore();
const control = useMavlinkControlStore();
const telemetry = useMavlinkTelemetryStore();
const mission = useMavlinkMissionStore();
const { busy, outcome, run } = useMavlinkCommandOutcome();

/** A number field's value. A cleared field emits undefined; it is kept as null, "no value". */
function numberField(initial: number | null) {
    const value = ref<number | null>(initial);
    return computed<number | null, number | null | undefined>({
        get: () => value.value,
        set: (next) => (value.value = next ?? null),
    });
}

/** Metres above home; null keeps the current altitude for Go to and Orbit. */
const altitude = numberField(10);
/** m/s; null uses the vehicle's default. */
const speed = numberField(null);
const radius = numberField(10);
/** The target, picked on the map or typed in (degrees). */
const targetLat = numberField(null);
const targetLon = numberField(null);
const target = computed(() =>
    targetLat.value === null || targetLon.value === null ? null : { lat: targetLat.value, lon: targetLon.value },
);
/** Enough decimals for a position to about a centimetre. */
const COORDINATE_FORMAT = { maximumFractionDigits: 7, useGrouping: false };
// A confirmation belongs to the vehicle it was asked about; another vehicle taking over withdraws it.
const { confirming, ask, cancel, take } = useMavlinkConfirmation<Action>();

const ready = computed(() => mavlink.vehicleAlive && !busy.value);

const ACTIONS: Record<Action, { title: string; body: string; send: () => Promise<unknown> }> = {
    takeoff: {
        title: "mavlinkGuidedTakeoff",
        body: "mavlinkGuidedTakeoffConfirm",
        send: () => run(() => control.takeoff(altitude.value ?? 0), "mavlinkTakeoffUnsupported"),
    },
    land: { title: "mavlinkGuidedLand", body: "mavlinkGuidedLandConfirm", send: () => run(control.land) },
    goTo: {
        title: "mavlinkGuidedGoTo",
        body: "mavlinkGuidedGoToConfirm",
        send: () => run(() => control.goTo(guidedTarget(), speed.value)),
    },
    orbit: {
        title: "mavlinkGuidedOrbit",
        body: "mavlinkGuidedOrbitConfirm",
        send: () => run(() => control.orbit(guidedTarget(), radius.value, speed.value)),
    },
    resume: { title: "mavlinkGuidedResume", body: "mavlinkGuidedResumeConfirm", send: () => run(control.resume) },
    startMission: {
        title: "mavlinkGuidedStartMission",
        body: "mavlinkGuidedStartMissionConfirm",
        send: () => {
            // The count may have changed while the confirmation was open.
            const total = mission.vehicleTotal;
            if (!total) {
                outcome.value = { ok: false, text: t("mavlinkGuidedNoMission") };
                return Promise.resolve();
            }
            // The whole mission: MISSION_START's last item is the last one run.
            return run(() => control.startMission(total - 1));
        },
    },
};

const confirmTitle = computed(() => (confirming.value ? t(ACTIONS[confirming.value].title) : ""));
const confirmBody = computed(() =>
    confirming.value
        ? t(ACTIONS[confirming.value].body, { altitude: altitude.value ?? t("mavlinkGuidedCurrentAltitude") })
        : "",
);

function guidedTarget(): GuidedTarget {
    return { lat: target.value!.lat, lon: target.value!.lon, alt: altitude.value };
}

function confirm(): void {
    const action = take();
    if (action) {
        void ACTIONS[action].send();
    }
}

// Map: the craft (the GPS tab's icon, from initMap), home, and the picked target.
const markers = new SourceVector<Feature<Point>>();
const homeFeature = new Feature<Point>();
const targetFeature = new Feature<Point>();
const instance = ref(null) as Ref<LocatedMapInstance | null>;
let centredOnVehicle = false;

function setupLayers(map: LocatedMapInstance): void {
    instance.value = map;
    homeFeature.setStyle(markerStyle("--map-waypoint"));
    targetFeature.setStyle(markerStyle("--map-waypoint-selected"));
    markers.addFeatures([homeFeature, targetFeature]);
    // The mission renders under the markers.
    map.map.addLayer(new LayerVector({ source: missionSource }));
    map.map.addLayer(new LayerVector({ source: markers }));
    map.map.on("click", (event: MapBrowserEvent) => {
        const [lon, lat] = toLonLat(event.coordinate);
        targetLat.value = lat;
        targetLon.value = lon;
    });
    // initMap puts the craft at the map centre; this hides it until the vehicle reports a position.
    updateVehicle();
    updateHome();
    updateMission();
}

// The vehicle's mission as last read: its positional items, numbered by item, joined by the route.
const missionSource = new SourceVector();

function updateMission(): void {
    missionSource.clear();
    const items = mission.items ?? [];
    const points = items
        .map((item, seq) => ({ item, seq }))
        .filter(({ item }) => isPositionalItem(item.command) && (item.x !== 0 || item.y !== 0));
    if (points.length > 1) {
        const route = new Feature(new LineString(points.map(({ item }) => fromLonLat([item.y / 1e7, item.x / 1e7]))));
        route.setStyle(new Style({ stroke: new Stroke({ color: getCssVar("--map-route"), width: 3 }) }));
        missionSource.addFeature(route);
    }
    for (const { item, seq } of points) {
        const feature = new Feature(new Point(fromLonLat([item.y / 1e7, item.x / 1e7])));
        const current = seq === mission.currentSeq;
        feature.setStyle(
            new Style({
                image: new Circle({
                    radius: current ? 11 : 9,
                    fill: new Fill({ color: getCssVar(current ? "--map-waypoint-selected" : "--map-waypoint") }),
                    stroke: new Stroke({ color: getCssVar("--map-waypoint-text"), width: 2 }),
                }),
                text: new Text({
                    text: String(seq + 1),
                    fill: new Fill({ color: getCssVar("--map-waypoint-text") }),
                    font: "bold 11px sans-serif",
                }),
            }),
        );
        missionSource.addFeature(feature);
    }
}

function markerStyle(colourVar: string): Style {
    return new Style({
        image: new Circle({
            radius: 8,
            fill: new Fill({ color: getCssVar(colourVar) }),
            stroke: new Stroke({ color: getCssVar("--map-waypoint-text"), width: 2 }),
        }),
    });
}

function place(feature: Feature<Point>, point: { lat: number; lon: number } | null): void {
    feature.setGeometry(point ? new Point(fromLonLat([point.lon, point.lat])) : undefined);
}

function updateVehicle(): void {
    const map = instance.value;
    const position = telemetry.position;
    if (!map) {
        return;
    }
    // No position (the link dropped, or another vehicle has yet to report one): hide the craft, and
    // centre on the next position reported.
    if (!position) {
        map.iconFeature.setStyle(new Style());
        centredOnVehicle = false;
        return;
    }
    const coordinate = fromLonLat([position.lon, position.lat]);
    map.iconGeometry.setCoordinates(coordinate);
    map.iconFeature.setStyle(map.iconStyleGPS);
    if (!centredOnVehicle) {
        centredOnVehicle = true;
        map.mapView.setCenter(coordinate);
    }
}

function updateHome(): void {
    place(homeFeature, telemetry.home);
}

const { mapRef, mapContainerRef, isLoading } = useLocatedMap({ zoom: 17, onReady: setupLayers });

// Another vehicle is centred on when it first reports a position. Synchronous, so a heartbeat and a first
// position in the same chunk, which the position watcher sees as one change, still recentre.
watch(
    () => mavlink.vehicleId,
    () => (centredOnVehicle = false),
    { flush: "sync" },
);
watch(() => telemetry.position, updateVehicle);
watch(() => telemetry.home, updateHome);
watch(target, () => place(targetFeature, target.value));
watch(() => [mission.items, mission.currentSeq], updateMission);
</script>

<style lang="less">
.mavlink-guided {
    .map-container {
        min-height: 360px;
        border-radius: 4px;
        overflow: hidden;
        border: 1px solid var(--surface-500);
        background: var(--surface-100);
        position: relative;
    }

    .map {
        width: 100%;
        height: 100%;
        min-height: 360px;
    }

    .map-loading {
        position: absolute;
        inset: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        background: var(--surface-100);
        color: var(--text);
        z-index: 1000;
    }
}
</style>
