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
    <fieldset v-if="hour" class="wind-forecast-chart" :aria-label="$t('preflightWindForecast')">
        <div class="wf-plot">
            <span class="wf-axis-title wf-axis-title-wind">{{ $t("preflightCheckWind") }} {{ windUnit }}</span>
            <div class="wf-labels">
                <div v-for="line in lines" :key="line.key">
                    <div :style="{ top: `clamp(8px, ${line.startY ?? 50}%, calc(100% - 8px))` }">
                        <span>{{ seriesLabel(line) }}</span>
                        <strong :style="{ color: severity(hour[line.key]) }">{{ formatWind(hour[line.key]) }}</strong>
                    </div>
                </div>
            </div>
            <div class="wf-track" @pointermove="inspect" @pointerdown="inspect">
                <div v-for="line in lines" :key="line.key" class="wf-lane">
                    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                        <defs>
                            <linearGradient
                                :id="line.gradientId"
                                gradientUnits="userSpaceOnUse"
                                x1="0"
                                x2="100"
                                y1="0"
                                y2="0"
                            >
                                <stop
                                    v-for="stop in line.stops"
                                    :key="stop.offset"
                                    :offset="`${stop.offset}%`"
                                    :style="{ stopColor: stop.color }"
                                />
                            </linearGradient>
                        </defs>
                        <path :d="line.path" :stroke="`url(#${line.gradientId})`" :stroke-dasharray="line.dash" />
                    </svg>
                    <span
                        v-if="Number.isFinite(hour[line.key])"
                        class="wf-dot"
                        :style="{ left: `${x(index)}%`, top: `${y(hour[line.key])}%` }"
                    />
                </div>
                <svg class="wf-rain" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                    <path :d="rainArea" />
                    <path :d="rainPath" class="wf-rain-line" />
                </svg>
                <span
                    v-if="rain !== null && rain > 0"
                    class="wf-rain-dot"
                    :style="{ left: `${x(index)}%`, top: `${rainY(rain)}%` }"
                    aria-hidden="true"
                />
                <span
                    v-if="rain !== null && !dryForecast"
                    class="wf-rain-label"
                    :class="{ 'wf-rain-label-flip': x(index) > 70 }"
                    :style="{ left: `${x(index)}%`, top: `clamp(9px, ${rainY(rain)}%, calc(100% - 9px))` }"
                    aria-hidden="true"
                    >{{ $t("preflightRainLabel", { probability: rain }) }}</span
                >
                <time
                    v-if="nowPosition !== null"
                    class="wf-now-marker"
                    :class="{
                        'wf-now-near-start': labelLayout.now === 'start',
                        'wf-now-near-end': labelLayout.now === 'end',
                        'wf-now-lowered': labelLayout.nowLowered,
                    }"
                    :style="{ left: `${nowPosition}%` }"
                    :datetime="new Date(now).toISOString()"
                >
                    <span class="wf-now-label" aria-hidden="true">{{ $t("preflightNow") }}</span>
                </time>
                <span class="wf-cursor" :style="{ left: `${x(index)}%` }" aria-hidden="true">
                    <span
                        class="wf-cursor-label"
                        :class="{
                            'wf-cursor-near-start': labelLayout.cursor === 'start',
                            'wf-cursor-near-end': labelLayout.cursor === 'end',
                        }"
                        >{{ formatTime(hour.time) }}</span
                    >
                </span>
                <input
                    type="range"
                    min="0"
                    :max="hours.length - 1"
                    :value="index"
                    :aria-label="$t('preflightWindForecast')"
                    :aria-valuetext="description"
                    @input="selected = Number(($event.target as HTMLInputElement).value)"
                />
                <span class="wf-focus-ring" aria-hidden="true" />
            </div>
            <div ref="timeAxis" class="wf-time-axis" aria-hidden="true">
                <span
                    v-for="tick in ticks"
                    :key="tick.index"
                    :class="{
                        'wf-time-start': tick.index === 0,
                        'wf-time-end': tick.index === hours.length - 1,
                        'wf-time-tick-minor': !tick.major,
                    }"
                    :style="{ left: `${x(tick.index)}%` }"
                    >{{ tick.major ? formatTime(hours[tick.index].time) : "" }}</span
                >
            </div>
            <div class="wf-chart-footer">
                <span v-if="dryForecast" class="wf-dry-note">
                    <UIcon name="i-lucide-sun" class="size-3.5" aria-hidden="true" />
                    {{ $t("preflightNoRainExpected") }}
                </span>
                <span class="wf-chart-hint">
                    <UIcon name="i-lucide-mouse-pointer-click" class="size-3.5" aria-hidden="true" />
                    {{ $t("preflightWindChartHint") }}
                </span>
            </div>
        </div>
    </fieldset>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useId, useTemplateRef } from "vue";
import { getWindStatus, type HourlyWeather } from "@/composables/usePreflight";
import { useDisplayUnits } from "@/composables/useDisplayUnits";
import { i18n } from "@/js/localization";
import { currentHourPosition, markerLabelLayout, timeAxisMajorTicks } from "@/js/utils/windForecast";

const props = defineProps<{
    hours: HourlyWeather[];
    formatTime: (time: string) => string;
    timezone: string | null;
    now: number;
}>();
const { formatWind, windUnit, formatElevation } = useDisplayUnits();
const series = [
    { key: "windSpeed120m", height: 120, dash: "" },
    { key: "windSpeed80m", height: 80, dash: "" },
    { key: "windSpeed10m", height: 10, dash: "" },
    { key: "windGusts", height: null, dash: "4 3" },
] as const;
// Forecast heights are metres above ground; show them in the user's length unit. Gusts have no fixed height.
const seriesLabel = (s: (typeof series)[number]) =>
    s.height === null ? i18n.getMessage("preflightGustsShort") : formatElevation(s.height);

const current = computed(() =>
    props.timezone
        ? currentHourPosition(
              props.hours.map((row) => row.time),
              props.now,
              props.timezone,
          )
        : null,
);

// Until the user picks an hour, follow the current one (the forecast starts an hour in the past).
const selected = ref<number | null>(null);
const index = computed(() => Math.min(selected.value ?? current.value?.index ?? 0, props.hours.length - 1));
const hour = computed(() => props.hours[index.value]);

const x = (i: number) => (100 * i) / Math.max(1, props.hours.length - 1);
const nowPosition = computed(() =>
    current.value ? Math.min(100, x(current.value.index + current.value.fraction)) : null,
);

const values = computed(() => props.hours.flatMap((row) => series.map((s) => row[s.key])).filter(Number.isFinite));
const floor = computed(() => Math.max(0, Math.floor(values.value.length ? Math.min(...values.value) : 0)));
const ceiling = computed(() => Math.max(floor.value + 2, Math.ceil(Math.max(0, ...values.value))));
// Leave 8% headroom top and bottom so the line and its dot don't touch the next lane.
const y = (speed: number) => 92 - (84 * (speed - floor.value)) / (ceiling.value - floor.value);
// Same rating as the hourly table: each height counts the hour's gusts too.
const severity = (speed: number, gusts = hour.value.windGusts) =>
    `var(--severity-${getWindStatus(speed, gusts).level})`;
const gradientPrefix = `wf-${useId().replaceAll(/\W/g, "")}`;
const lines = computed(() =>
    series.map((s) => {
        let path = "";
        let connected = false;
        for (const [i, row] of props.hours.entries()) {
            const speed = row[s.key];
            if (Number.isFinite(speed)) path += `${connected ? "L" : "M"}${x(i)} ${y(speed)} `;
            connected = Number.isFinite(speed);
        }
        const first = props.hours.find((row) => Number.isFinite(row[s.key]));
        const stops = props.hours.flatMap((row, i) =>
            Number.isFinite(row[s.key]) ? [{ offset: x(i), color: severity(row[s.key], row.windGusts) }] : [],
        );
        return { ...s, path, stops, gradientId: `${gradientPrefix}-${s.key}`, startY: first ? y(first[s.key]) : null };
    }),
);

const rainY = (probability: number) => 100 - probability;
const rain = computed(() => {
    const probability = hour.value.precipitationProbability;
    return Number.isFinite(probability) ? probability : null;
});
const dryForecast = computed(() => {
    const probabilities = props.hours.map((row) => row.precipitationProbability).filter(Number.isFinite);
    return probabilities.length > 0 && probabilities.every((probability) => probability === 0);
});
const rainPath = computed(() => {
    let path = "";
    for (let i = 1; i < props.hours.length; i++) {
        const previous = props.hours[i - 1].precipitationProbability;
        const next = props.hours[i].precipitationProbability;
        // Skip dry stretches so the outline doesn't run along the bottom edge.
        if (Number.isFinite(previous) && Number.isFinite(next) && (previous > 0 || next > 0)) {
            path += `M${x(i - 1)} ${rainY(previous)} L${x(i)} ${rainY(next)} `;
        }
    }
    return path;
});
const rainArea = computed(() => {
    const segments: string[] = [];
    let points: string[] = [];
    let start = 0;
    let last = 0;
    const close = () => {
        if (points.length) segments.push(`M${start} 100 ${points.join(" ")} L${last} 100 Z`);
        points = [];
    };
    for (const [i, row] of props.hours.entries()) {
        const probability = row.precipitationProbability;
        if (!Number.isFinite(probability)) {
            close();
            continue;
        }
        if (!points.length) start = x(i);
        last = x(i);
        points.push(`L${last} ${rainY(probability)}`);
    }
    close();
    return segments.join(" ");
});

const timeAxis = useTemplateRef<HTMLElement>("timeAxis");
const axisWidth = ref(0);
const resizeObserver = new ResizeObserver(([entry]) => (axisWidth.value = entry.contentRect.width));
onMounted(() => timeAxis.value && resizeObserver.observe(timeAxis.value));
onUnmounted(() => resizeObserver.disconnect());

const labelLayout = computed(() => {
    const px = (percent: number) => (percent * axisWidth.value) / 100;
    // Rough width of an 11px semibold label; the layout only needs it to be close.
    const width = (text: string) => text.length * 8;
    return markerLabelLayout(
        axisWidth.value,
        { px: px(x(index.value)), width: width(props.formatTime(hour.value.time)) },
        nowPosition.value === null
            ? null
            : { px: px(nowPosition.value), width: width(i18n.getMessage("preflightNow")) },
    );
});
const ticks = computed(() => {
    const labelWidth = Math.max(...props.hours.map((row) => props.formatTime(row.time).length)) * 6;
    return timeAxisMajorTicks(props.hours.length, axisWidth.value, labelWidth).map((major, index) => ({
        index,
        major,
    }));
});

const description = computed(() =>
    [
        props.formatTime(hour.value.time),
        `${i18n.getMessage("preflightRainProb")} ${Number.isFinite(hour.value.precipitationProbability) ? `${hour.value.precipitationProbability}%` : "–"}`,
        ...series.map((s) => `${seriesLabel(s)} ${formatWind(hour.value[s.key])} ${windUnit.value}`),
    ].join(", "),
);

function inspect(event: PointerEvent) {
    // Touch and pen only select on press, so dragging still scrolls the page.
    if (event.pointerType !== "mouse" && event.type === "pointermove") return;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    selected.value = Math.round(fraction * (props.hours.length - 1));
}
</script>

<style lang="less">
.wind-forecast-chart {
    --wf-lane-height: 50px;

    width: 100%;
    min-width: 0;
    margin: 0;
    border: 0;
    padding: 8px 0 0;
    font-variant-numeric: tabular-nums;

    .wf-plot {
        display: grid;
        grid-template-columns: max-content minmax(0, 1fr);
        gap: 0 12px;
    }

    .wf-axis-title {
        padding-bottom: 12px;
        color: var(--surface-600);
        font-size: 11px;
    }

    .wf-axis-title-wind {
        grid-column: 1;
        text-align: end;
    }

    .wf-labels,
    .wf-track {
        display: grid;
        gap: 3px;
    }

    .wf-labels {
        grid-column: 1;

        > div {
            height: var(--wf-lane-height);
            font-size: 12px;

            // Relative rather than absolute so the label still sizes the grid column.
            > div {
                position: relative;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 4px;
                transform: translateY(-50%);
            }
        }

        strong {
            min-width: 3.5ch;
            text-align: end;
            white-space: nowrap;
        }
    }

    .wf-track {
        position: relative;
        grid-column: 2;

        // Keyboard focus only, so clicking or tapping the plot doesn't outline it.
        input:focus-visible + .wf-focus-ring {
            outline: 2px solid var(--primary-500);
            outline-offset: 3px;
        }

        input {
            position: absolute;
            inset: 0;
            z-index: 4;
            width: 100%;
            height: 100%;
            margin: 0;
            opacity: 0;
            cursor: crosshair;
        }
    }

    .wf-focus-ring {
        position: absolute;
        inset: 0;
        pointer-events: none;
    }

    .wf-lane {
        position: relative;
        z-index: 3;
        height: var(--wf-lane-height);
        pointer-events: none;

        svg {
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            overflow: visible;
        }

        path {
            fill: none;
            stroke-width: 2;
            vector-effect: non-scaling-stroke;
        }
    }

    .wf-dot,
    .wf-rain-dot {
        position: absolute;
        width: 6px;
        height: 6px;
        border-radius: 50%;
        transform: translate(-50%, -50%);
        pointer-events: none;
    }

    .wf-dot {
        z-index: 1;
        background: var(--text);
    }

    .wf-rain {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        pointer-events: none;

        path {
            fill: var(--color-blue-500);
            fill-opacity: 0.18;
            stroke: none;
        }

        .wf-rain-line {
            fill: none;
            stroke: var(--color-blue-500);
            stroke-opacity: 0.65;
            stroke-width: 1;
            vector-effect: non-scaling-stroke;
        }
    }

    .wf-rain-dot {
        z-index: 3;
        background: var(--color-blue-500);
    }

    .wf-rain-label {
        position: absolute;
        z-index: 3;
        margin-left: 7px;
        padding: 0 3px;
        border-radius: 3px;
        background: var(--surface-50);
        color: var(--color-blue-500);
        font-size: 11px;
        font-weight: 600;
        line-height: 1.4;
        white-space: nowrap;
        transform: translateY(-50%);
        pointer-events: none;
    }

    .wf-rain-label-flip {
        margin-left: 0;
        transform: translate(calc(-100% - 7px), -50%);
    }

    .wf-now-marker,
    .wf-cursor {
        position: absolute;
        top: 0;
        bottom: 0;
        pointer-events: none;

        // Centre the 2px line on the marker's x, where the dots are centred.
        &::after {
            position: absolute;
            top: 0;
            bottom: 0;
            left: -1px;
            content: "";
            filter: drop-shadow(0 0 1px var(--surface-50));
        }
    }

    .wf-now-marker {
        z-index: 1;

        &::after {
            border-inline-start: 2px solid var(--surface-500);
        }
    }

    .wf-cursor {
        z-index: 2;

        &::after {
            border-inline-start: 2px solid var(--text);
        }
    }

    .wf-now-label,
    .wf-cursor-label {
        position: absolute;
        top: 100%;
        left: 0;
        transform: translateX(-50%);
        padding-top: 2px;
        font-size: 11px;
        font-weight: 600;
        white-space: nowrap;
    }

    .wf-now-label {
        color: var(--surface-600);
    }

    .wf-cursor-label {
        color: var(--text);
    }

    // Drop "Now" below the cursor label when the two markers are close.
    .wf-now-lowered .wf-now-label {
        padding-top: 16px;
    }

    .wf-now-near-start .wf-now-label,
    .wf-cursor-near-start {
        transform: none;
    }

    .wf-now-near-end .wf-now-label,
    .wf-cursor-near-end {
        transform: translateX(-100%);
    }

    .wf-time-axis {
        position: relative;
        grid-column: 2;
        height: 32px;
        margin-top: 38px;
        color: var(--surface-600);
        font-size: 10px;

        span {
            position: absolute;
            top: 6px;
            transform: translateX(-50%);
            white-space: nowrap;

            &::before {
                position: absolute;
                top: -7px;
                left: 50%;
                height: 5px;
                content: "";
                border-inline-start: 1px solid var(--surface-500);
            }

            &.wf-time-start {
                transform: none;
            }

            &.wf-time-end {
                transform: translateX(-100%);
            }

            &.wf-time-start::before {
                left: 0;
            }

            &.wf-time-end::before {
                left: 100%;
            }
        }

        .wf-time-tick-minor::before {
            top: -5px;
            height: 3px;
        }
    }

    .wf-chart-footer {
        grid-column: 2;
        display: flex;
        flex-wrap: wrap;
        gap: 4px 16px;
        min-height: 24px;
        font-size: 11px;
    }

    .wf-dry-note {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        color: var(--surface-600);
    }

    .wf-chart-hint {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        margin-inline-start: auto;
        color: var(--surface-500);
    }
}
</style>
