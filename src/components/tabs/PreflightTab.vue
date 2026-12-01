<template>
    <BaseTab tab-name="preflight">
        <div class="content_wrapper preflight-tab">
            <div class="tab_title">{{ $t("preflightTitle") }}</div>
            <WikiButton docUrl="preflight" />

            <!-- Location Bar -->
            <UiBox :title="$t('preflightLocation')" type="neutral" collapsible>
                <div class="location-bar">
                    <div class="location-inputs">
                        <div class="default_btn">
                            <a href="#" @click.prevent="detectLocation" :class="{ disabled: detectingLocation }">
                                <UIcon name="i-lucide-crosshair" class="size-4" />
                                {{ detectingLocation ? $t("preflightDetecting") : $t("preflightUseMyLocation") }}
                            </a>
                        </div>
                        <span class="location-or">{{ $t("preflightOr") }}</span>
                        <div class="manual-entry-group">
                            <input
                                type="text"
                                inputmode="decimal"
                                v-model="manualLat"
                                :placeholder="$t('preflightLatitude')"
                                :aria-label="$t('preflightLatitude')"
                                class="location-input"
                            />
                            <input
                                type="text"
                                inputmode="decimal"
                                v-model="manualLon"
                                :placeholder="$t('preflightLongitude')"
                                :aria-label="$t('preflightLongitude')"
                                class="location-input"
                            />
                            <div class="default_btn">
                                <a
                                    href="#"
                                    @click.prevent="applyManualLocation"
                                    :class="{ disabled: !isManualLocationValid }"
                                >
                                    {{ $t("preflightApply") }}
                                </a>
                            </div>
                        </div>
                        <div
                            v-if="
                                preflight.location.latitude !== null &&
                                preflight.savedLocations.length === 0 &&
                                !locationEditMode
                            "
                            class="default_btn"
                        >
                            <a href="#" @click.prevent="showSaveDialog" :title="$t('preflightSaveLocation')">
                                <UIcon name="i-lucide-bookmark" class="size-4" />
                                {{ $t("preflightSaveLocation") }}
                            </a>
                        </div>
                    </div>
                    <!-- Saved Locations -->
                    <div class="saved-locations-row" v-if="preflight.savedLocations.length > 0 || locationEditMode">
                        <template v-if="!locationEditMode">
                            <USelect
                                v-model="selectedSavedIndex"
                                :items="savedLocationOptions"
                                :placeholder="$t('preflightSavedLocationsPlaceholder')"
                                class="min-w-44 max-w-72"
                                @update:model-value="loadSavedLocation"
                            />
                            <div class="default_btn saved-loc-btn">
                                <a
                                    href="#"
                                    @click.prevent="showRenameDialog"
                                    :class="{ disabled: selectedSavedIndex < 0 }"
                                    :title="$t('preflightRenameLocation')"
                                >
                                    <UIcon name="i-lucide-pencil" class="size-4" />
                                </a>
                            </div>
                            <div class="default_btn saved-loc-btn">
                                <a
                                    href="#"
                                    @click.prevent="deleteSelectedLocation"
                                    :class="{ disabled: selectedSavedIndex < 0 }"
                                    :title="$t('preflightDeleteLocation')"
                                >
                                    <UIcon name="i-lucide-trash-2" class="size-4" />
                                </a>
                            </div>
                            <div class="default_btn saved-loc-btn">
                                <a
                                    href="#"
                                    @click.prevent="showSaveDialog"
                                    :class="{
                                        disabled:
                                            preflight.location.latitude === null ||
                                            preflight.savedLocations.length >= preflight.MAX_SAVED_LOCATIONS,
                                    }"
                                    :title="
                                        preflight.savedLocations.length >= preflight.MAX_SAVED_LOCATIONS
                                            ? $t('preflightSavedLocationsFull')
                                            : $t('preflightSaveLocation')
                                    "
                                >
                                    <UIcon name="i-lucide-bookmark" class="size-4" />
                                </a>
                            </div>
                        </template>
                        <template v-else>
                            <div class="save-entry-group">
                                <input
                                    type="text"
                                    v-model="saveLocationLabel"
                                    :placeholder="$t('preflightLocationLabel')"
                                    :aria-label="$t('preflightLocationLabel')"
                                    :maxlength="preflight.MAX_LABEL_LENGTH"
                                    class="location-input save-label-input"
                                    @keyup.enter="
                                        locationEditMode === 'rename' ? confirmRenameLocation() : confirmSaveLocation()
                                    "
                                />
                                <div class="default_btn">
                                    <a
                                        v-if="locationEditMode === 'rename'"
                                        href="#"
                                        @click.prevent="confirmRenameLocation"
                                        :class="{ disabled: !saveLocationLabel.trim() }"
                                    >
                                        {{ $t("preflightRenameLocationBtn") }}
                                    </a>
                                    <a
                                        v-else
                                        href="#"
                                        @click.prevent="confirmSaveLocation"
                                        :class="{ disabled: !saveLocationLabel.trim() }"
                                    >
                                        {{ $t("preflightSaveLocationBtn") }}
                                    </a>
                                </div>
                                <div class="default_btn saved-loc-btn">
                                    <a href="#" @click.prevent="cancelEditMode">
                                        <UIcon name="i-lucide-x" class="size-4" />
                                    </a>
                                </div>
                            </div>
                        </template>
                    </div>

                    <div class="location-status" v-if="preflight.location.latitude !== null">
                        <UIcon name="i-lucide-map-pin" class="size-4" />
                        {{ preflight.location.name }}
                        <span v-if="preflight.location.source" class="location-source"
                            >({{ preflight.location.source }})</span
                        >
                    </div>
                    <div class="location-error" v-if="locationError">
                        <UIcon name="i-lucide-triangle-alert" class="size-4" /> {{ locationError }}
                    </div>
                    <div class="ip-consent-prompt" v-if="showIpConsent">
                        <UIcon name="i-lucide-shield" class="size-4" />
                        <span>{{ $t("preflightIpConsentMessage") }}</span>
                        <div class="ip-consent-actions">
                            <div class="default_btn">
                                <a href="#" @click.prevent="allowIpGeolocation">
                                    {{ $t("preflightIpConsentAllow") }}
                                </a>
                            </div>
                            <div class="default_btn">
                                <a href="#" @click.prevent="denyIpGeolocation">
                                    {{ $t("preflightIpConsentDeny") }}
                                </a>
                            </div>
                        </div>
                    </div>
                </div>
            </UiBox>

            <!-- Launch Status Banner -->
            <div
                v-if="preflight.location.latitude !== null"
                class="launch-status-banner"
                :class="preflight.launchStatus.cssClass"
            >
                <div class="launch-status-label">{{ $t("preflightLaunchStatus") }}</div>
                <div class="launch-status-value">{{ $t(preflight.launchStatus.label) }}</div>
                <div class="default_btn refresh-btn">
                    <a href="#" @click.prevent="refreshData" :class="{ disabled: preflight.isLoading }">
                        <UIcon
                            name="i-lucide-refresh-cw"
                            class="size-4"
                            :class="{ 'animate-spin': preflight.isLoading }"
                        />
                        {{ $t("preflightRefresh") }}
                    </a>
                </div>
            </div>

            <!-- Launch Checks Breakdown -->
            <div class="launch-checks" v-if="preflight.launchStatus.checks.length > 0">
                <span
                    v-for="(chk, idx) in preflight.launchStatus.checks"
                    :key="idx"
                    class="launch-check-item"
                    :class="chk.cssClass"
                    :title="$t(chk.label)"
                >
                    <UIcon class="size-4" aria-hidden="true" :name="LAUNCH_CHECK_ICONS[chk.level]" />
                    {{ $t(chk.nameKey) }}
                    <!-- The result, for screen readers; sighted users get the colour, icon and tooltip. -->
                    <span class="sr-only">: {{ $t(chk.label) }}</span>
                </span>
            </div>
            <!-- Every result as visible text, reachable by keyboard with a single tab stop. -->
            <details v-if="preflight.launchStatus.checks.length > 0" class="launch-check-details">
                <summary>{{ $t("preflightLaunchCheckDetails") }}</summary>
                <ul>
                    <li v-for="(chk, idx) in preflight.launchStatus.checks" :key="idx">
                        {{ $t(chk.nameKey) }}: <span :class="chk.cssClass">{{ $t(chk.label) }}</span>
                    </li>
                </ul>
            </details>

            <!-- Main Content Grid -->
            <div v-if="preflight.location.latitude !== null" class="grid grid-cols-1 md:grid-cols-5 gap-4">
                <!-- Left Column: Weather -->
                <div class="flex flex-col gap-4 md:col-span-3">
                    <!-- Current Weather -->
                    <UiBox :title="$t('preflightCurrentWeather')" type="neutral" collapsible>
                        <template #title>
                            <UIcon name="i-lucide-cloud-sun" class="size-4" />
                            <div v-if="preflight.weather.loading" class="text-primary">
                                <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin" />
                            </div>
                        </template>
                        <div v-if="preflight.weather.error" class="error-message">
                            <UIcon name="i-lucide-circle-alert" class="size-4" /> {{ preflight.weather.error }}
                        </div>
                        <div v-else-if="preflight.weather.current" class="weather-grid">
                            <div class="weather-main">
                                <div class="weather-condition">
                                    <span class="weather-icon">{{
                                        getWeatherEmoji(preflight.weather.current.weatherCode)
                                    }}</span>
                                    <span class="weather-desc">{{
                                        $t(preflight.weather.current.weatherDescription)
                                    }}</span>
                                </div>
                                <div class="weather-temp">
                                    {{ formatTemperature(preflight.weather.current.temperature) }}
                                </div>
                            </div>
                            <UTable
                                :data="weatherDetailsData"
                                :columns="weatherDetailsColumns"
                                :ui="{ thead: 'hidden', td: 'border-none py-0.5 text-xs' }"
                            >
                                <template #value-cell="{ row }">
                                    <template v-if="row.original.key === 'wind'">
                                        <span
                                            :class="
                                                getWindStatusClass(
                                                    preflight.weather.current.windSpeed,
                                                    preflight.weather.current.windGusts,
                                                )
                                            "
                                        >
                                            {{ formatWind(preflight.weather.current.windSpeed) }} {{ windUnit }}
                                        </span>
                                        {{ preflight.getWindDirectionLabel(preflight.weather.current.windDirection) }}
                                        ({{ preflight.weather.current.windDirection }}°)
                                    </template>
                                    <template v-else-if="row.original.key === 'dewPoint'">
                                        {{ formatTemperature(preflight.weather.current.dewPoint) }}
                                        <span
                                            :class="
                                                getDewPointRiskClass(
                                                    preflight.weather.current.temperature,
                                                    preflight.weather.current.dewPoint,
                                                )
                                            "
                                            class="status-badge"
                                        >
                                            {{
                                                $t(
                                                    getDewPointRiskLabel(
                                                        preflight.weather.current.temperature,
                                                        preflight.weather.current.dewPoint,
                                                    ),
                                                )
                                            }}
                                        </span>
                                    </template>
                                    <template v-else-if="row.original.key === 'feelsLike'">
                                        {{ formatTemperature(preflight.weather.current.apparentTemperature) }}
                                    </template>
                                    <span v-else :class="row.original.valueClass">
                                        {{ row.original.value }}
                                    </span>
                                </template>
                            </UTable>
                        </div>
                        <div v-else class="no-data">{{ $t("preflightNoData") }}</div>
                    </UiBox>

                    <!-- Flight Window -->
                    <UiBox
                        v-if="preflight.weather.daily"
                        :title="$t('preflightFlightWindow')"
                        :help="$t('preflightTimelineHelp')"
                        type="neutral"
                        collapsible
                    >
                        <template #title>
                            <UIcon name="i-lucide-clock" class="size-4" />
                        </template>
                        <fieldset
                            v-if="flightWindow && activeLightWindows.length"
                            class="flight-window-chart"
                            :aria-label="$t('preflightTimelineDescription')"
                        >
                            <output class="fw-detail" aria-live="polite" aria-atomic="true">
                                <strong>
                                    {{
                                        selectedLightKind
                                            ? lightWindowKindLabel(selectedLightKind)
                                            : activeLightWindow
                                              ? lightWindowLabel(activeLightWindow)
                                              : ""
                                    }}
                                </strong>
                                <span class="fw-detail-ranges">
                                    <span v-for="period in activeLightWindows" :key="`${period.start}-${period.end}`">
                                        <template v-if="selectedLightKind && period.phase">
                                            {{ $t(period.phase) }} ·
                                        </template>
                                        {{ formatLightTime(period.start) }} – {{ formatLightTime(period.end) }}
                                        <small>· {{ formatDuration((period.end - period.start) / 1000) }}</small>
                                    </span>
                                </span>
                            </output>
                            <div class="fw-sunrise-sunset" :class="{ 'fw-sun-staggered': sunLabelsOverlap }">
                                <div
                                    v-for="(event, index) in flightWindow.sunEvents"
                                    :key="`${event.label}-${event.time}`"
                                    class="fw-sun-label"
                                    :class="{
                                        'fw-sun-label-start':
                                            event.time - flightWindow.start <
                                            (flightWindow.end - flightWindow.start) * 0.06,
                                        'fw-sun-label-end':
                                            flightWindow.end - event.time <
                                            (flightWindow.end - flightWindow.start) * 0.06,
                                        'fw-sun-label-raised': sunLabelsOverlap && index % 2 === 1,
                                    }"
                                    :style="{ left: lightPosition(event.time) }"
                                >
                                    <span>{{ $t(event.label) }}</span>
                                    <strong>{{ formatLightTime(event.time) }}</strong>
                                </div>
                            </div>
                            <div class="fw-light-track">
                                <div
                                    v-for="period in daylightHighlights"
                                    :key="`${period.start}-${period.end}`"
                                    class="fw-daylight-selection"
                                    :style="{
                                        left: lightPosition(period.start),
                                        width: lightWidth(period),
                                    }"
                                    aria-hidden="true"
                                ></div>
                                <time
                                    class="fw-now-marker"
                                    :style="{ left: lightPosition(now) }"
                                    :class="{
                                        'fw-now-near-start': now - flightWindow.start < 60 * 60_000,
                                        'fw-now-near-end': flightWindow.end - now < 60 * 60_000,
                                    }"
                                    :datetime="new Date(now).toISOString()"
                                >
                                    <span class="fw-now-label">{{ $t("preflightNow") }}</span>
                                    <span class="sr-only">{{ formatLightTime(now) }}</span>
                                </time>
                                <div class="fw-light-bar">
                                    <button
                                        v-for="period in flightWindow.periods"
                                        :key="period.start"
                                        type="button"
                                        class="fw-light-segment"
                                        :class="[
                                            `fw-period-${period.kind}`,
                                            {
                                                'fw-active':
                                                    period.kind !== 'day' &&
                                                    (selectedLightKind === period.kind ||
                                                        (!selectedLightKind &&
                                                            activeLightWindow?.start === period.start)),
                                            },
                                        ]"
                                        :style="{ width: lightWidth(period) }"
                                        :aria-label="lightWindowDescription(displayLightWindow(period))"
                                        @pointerenter="activeLightWindow = displayLightWindow(period)"
                                        @focus="activeLightWindow = displayLightWindow(period)"
                                        @click="activeLightWindow = displayLightWindow(period)"
                                    >
                                        <span v-if="period.kind === 'day'">{{ $t("preflightDaylight") }}</span>
                                    </button>
                                </div>
                            </div>
                            <div class="fw-time-axis" aria-hidden="true">
                                <span
                                    v-for="tick in flightWindow.ticks"
                                    :key="tick.time"
                                    :class="{
                                        'fw-time-start': tick.time === flightWindow.start,
                                        'fw-time-end': tick.time === flightWindow.end,
                                        'fw-time-tick-minor': !tick.major,
                                    }"
                                    :style="{ left: lightPosition(tick.time) }"
                                    >{{ tick.major ? tick.label : "" }}</span
                                >
                            </div>
                            <div class="fw-chart-legend">
                                <button
                                    v-for="item in lightLegend"
                                    :key="item.kind"
                                    type="button"
                                    :disabled="
                                        item.kind === 'day'
                                            ? !flightWindow.daylight.length
                                            : !flightWindow.periods.some((period) => period.kind === item.kind)
                                    "
                                    :aria-pressed="selectedLightKind === item.kind"
                                    @click="selectKind(item.kind)"
                                >
                                    <i :class="`fw-period-${item.kind}`" aria-hidden="true"></i>{{ $t(item.label) }}
                                </button>
                                <span class="fw-chart-hint">
                                    <UIcon name="i-lucide-mouse-pointer-click" class="size-3.5" aria-hidden="true" />
                                    {{ $t("preflightTimelineHint") }}
                                </span>
                            </div>
                            <div class="fw-footer-stats">
                                <div class="fw-summary">
                                    <span>{{ $t("preflightCivilTwilight") }}</span>
                                    <strong>{{ civilTwilightRange }}</strong>
                                </div>
                                <div class="fw-uv-index">
                                    <span class="fw-uv-label">
                                        <UIcon name="i-lucide-sun" class="size-4" />
                                        {{ $t("preflightUvIndex") }}
                                    </span>
                                    <strong :class="getUvStatusClass(preflight.weather.daily.uvIndexMax)">
                                        {{ preflight.weather.daily.uvIndexMax ?? "-" }}
                                        <span>{{ $t(getUvStatusLabel(preflight.weather.daily.uvIndexMax)) }}</span>
                                    </strong>
                                </div>
                            </div>
                        </fieldset>
                        <div v-else class="no-data">{{ $t("preflightNoData") }}</div>
                    </UiBox>

                    <!-- Wind at Altitude (Hourly) -->
                    <UiBox
                        :title="$t('preflightWindForecast')"
                        type="neutral"
                        collapsible
                        :help="$t('preflightWindForecastHelp')"
                    >
                        <template #title>
                            <UIcon name="i-lucide-wind" class="size-4" />
                        </template>
                        <UTable
                            :data="preflight.weather.hourly ?? []"
                            :columns="hourlyColumns"
                            :empty="$t('preflightNoData')"
                            :ui="{ th: 'text-xs', td: 'border-none py-0.5 text-xs' }"
                        >
                            <template #time-cell="{ row }">
                                {{ preflight.formatTime(row.original.time) }}
                            </template>
                            <template #windSpeed10m-cell="{ row }">
                                <span :class="getWindStatusClass(row.original.windSpeed10m, row.original.windGusts)">
                                    {{ formatWind(row.original.windSpeed10m) }}
                                </span>
                            </template>
                            <template #windSpeed80m-cell="{ row }">
                                <span :class="getWindStatusClass(row.original.windSpeed80m, row.original.windGusts)">
                                    {{ formatWind(row.original.windSpeed80m) }}
                                </span>
                            </template>
                            <template #windSpeed120m-cell="{ row }">
                                <span :class="getWindStatusClass(row.original.windSpeed120m, row.original.windGusts)">
                                    {{ formatWind(row.original.windSpeed120m) }}
                                </span>
                            </template>
                            <template #windGusts-cell="{ row }">
                                <span :class="getWindStatusClass(row.original.windGusts, row.original.windGusts)">
                                    {{ formatWind(row.original.windGusts) }}
                                </span>
                            </template>
                            <template #precipitationProbability-cell="{ row }">
                                <span
                                    :class="
                                        row.original.precipitationProbability > 50
                                            ? 'status-warning'
                                            : row.original.precipitationProbability > 20
                                              ? 'status-moderate'
                                              : ''
                                    "
                                >
                                    {{ row.original.precipitationProbability }}%
                                </span>
                            </template>
                        </UTable>
                        <div v-if="preflight.weather.hourly?.length" class="table-note">
                            {{
                                $t("preflightWindUnitDynamic", {
                                    unit: windUnit,
                                    interpolation: { escapeValue: false },
                                })
                            }}
                        </div>
                    </UiBox>

                    <!-- 5-Day Forecast -->
                    <UiBox
                        v-if="preflight.weather.forecast && preflight.weather.forecast.length > 0"
                        :title="$t('preflightForecast')"
                        type="neutral"
                        collapsible
                        :help="$t('preflightForecastHelp')"
                    >
                        <template #title>
                            <UIcon name="i-lucide-calendar" class="size-4" />
                        </template>
                        <UTable
                            :data="preflight.weather.forecast"
                            :columns="forecastColumns"
                            :meta="forecastTableMeta"
                            :ui="{ th: 'text-xs', td: 'border-none py-0.5 text-xs' }"
                        >
                            <template #date-cell="{ row }">
                                {{ formatForecastDay(row.original.date) }}
                            </template>
                            <template #weatherCode-cell="{ row }">
                                {{ getWeatherEmoji(row.original.weatherCode) }}
                                {{ $t(row.original.weatherDescription) }}
                            </template>
                            <template #tempMin-cell="{ row }">
                                {{ formatTemperature(row.original.tempMin) }} /
                                {{ formatTemperature(row.original.tempMax) }}
                            </template>
                            <template #windMax-cell="{ row }">
                                <span :class="getWindStatusClass(row.original.windMax, row.original.gustsMax)">
                                    {{ formatWind(row.original.windMax) }}
                                </span>
                            </template>
                            <template #gustsMax-cell="{ row }">
                                <span :class="getWindStatusClass(row.original.gustsMax, row.original.gustsMax)">
                                    {{ formatWind(row.original.gustsMax) }}
                                </span>
                            </template>
                            <template #precipProbability-cell="{ row }">
                                <span
                                    :class="
                                        (row.original.precipProbability ?? 0) > 50
                                            ? 'status-warning'
                                            : (row.original.precipProbability ?? 0) > 20
                                              ? 'status-moderate'
                                              : ''
                                    "
                                >
                                    {{
                                        row.original.precipProbability !== null
                                            ? row.original.precipProbability + "%"
                                            : "-"
                                    }}
                                </span>
                            </template>
                        </UTable>
                        <div class="table-note">
                            {{
                                $t("preflightWindUnitDynamic", {
                                    unit: windUnit,
                                    interpolation: { escapeValue: false },
                                })
                            }}
                        </div>
                    </UiBox>
                </div>

                <!-- Right Column: Solar, GNSS, Airspace -->
                <div class="flex flex-col gap-4 md:col-span-2">
                    <!-- Solar Activity -->
                    <UiBox
                        :title="$t('preflightSolarActivity')"
                        type="neutral"
                        collapsible
                        :help="$t('preflightSolarHelp')"
                    >
                        <template #title>
                            <UIcon name="i-lucide-sun" class="size-4" />
                        </template>
                        <div v-if="preflight.solar.error" class="error-message">
                            <UIcon name="i-lucide-circle-alert" class="size-4" /> {{ preflight.solar.error }}
                        </div>
                        <div v-else-if="preflight.solar.kpIndex !== null" class="solar-info">
                            <div class="kp-display">
                                <div class="kp-value" :class="preflight.getKpStatus(preflight.solar.kpIndex).cssClass">
                                    Kp {{ preflight.solar.kpIndex.toFixed(1) }}
                                </div>
                                <div class="kp-label">
                                    {{ $t(preflight.getKpStatus(preflight.solar.kpIndex).label) }}
                                </div>
                            </div>
                            <div class="kp-scale">
                                <div class="kp-bar">
                                    <div
                                        class="kp-fill"
                                        :class="preflight.getKpStatus(preflight.solar.kpIndex).cssClass"
                                        :style="{ width: Math.min(100, (preflight.solar.kpIndex / 9) * 100) + '%' }"
                                    ></div>
                                </div>
                                <div class="kp-scale-labels">
                                    <span>0</span>
                                    <span>3</span>
                                    <span>5</span>
                                    <span>9</span>
                                </div>
                            </div>
                            <div v-if="preflight.solar.stormLevel" class="storm-scales">
                                <UTable
                                    :data="stormScalesData"
                                    :columns="stormScalesColumns"
                                    class="text-sm"
                                    :ui="{ thead: 'hidden', td: 'border-none py-0.5' }"
                                >
                                    <template #value-cell="{ row }">
                                        <span :class="row.original.valueClass">
                                            {{ row.original.value }}
                                        </span>
                                    </template>
                                </UTable>
                            </div>
                            <div class="solar-timestamp" v-if="preflight.solar.kpTimestamp">
                                {{ $t("preflightLastMeasurement") }}: {{ preflight.solar.kpTimestamp }}
                            </div>
                        </div>
                        <div v-else-if="preflight.solar.loading" class="loading-placeholder">
                            <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin" />
                            {{ $t("preflightLoadingSolar") }}
                        </div>
                        <div v-else class="no-data">{{ $t("preflightNoData") }}</div>
                    </UiBox>

                    <!-- GNSS Info -->
                    <UiBox :title="$t('preflightGNSS')" type="neutral" collapsible :help="$t('preflightGNSSHelp')">
                        <template #title>
                            <UIcon name="i-lucide-satellite" class="size-4" />
                        </template>
                        <div class="gnss-info">
                            <p>{{ $t("preflightGNSSNote") }}</p>
                            <UTable
                                :data="gnssInfoData"
                                :columns="gnssInfoColumns"
                                :ui="{ thead: 'hidden', td: 'border-none py-0.5 text-xs' }"
                            >
                                <template #value-cell="{ row }">
                                    <span :class="row.original.valueClass">
                                        {{ row.original.value }}
                                    </span>
                                </template>
                            </UTable>
                            <div class="gnss-links">
                                <a href="https://www.gnssplanning.com/" target="_blank" rel="noopener noreferrer">
                                    <UIcon name="i-lucide-external-link" class="size-4" />
                                    {{ $t("preflightGNSSPlanner") }}
                                </a>
                            </div>
                        </div>
                    </UiBox>

                    <!-- Airspace / No-Fly Zones -->
                    <UiBox :title="$t('preflightAirspace')" type="neutral" collapsible>
                        <template #title>
                            <UIcon name="i-lucide-circle-off" class="size-4" />
                        </template>
                        <div class="airspace-info">
                            <p>{{ $t("preflightAirspaceNote") }}</p>
                            <div class="airspace-links">
                                <a
                                    v-if="preflight.location.latitude !== null"
                                    :href="droneSafetyMapLink"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    class="airspace-link"
                                >
                                    <UIcon name="i-lucide-shield" class="size-4" /> {{ $t("preflightDroneSafetyMap") }}
                                </a>
                                <a
                                    v-if="preflight.location.latitude !== null"
                                    :href="airspaceExplorerLink"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    class="airspace-link"
                                >
                                    <UIcon name="i-lucide-map" class="size-4" /> {{ $t("preflightAirspaceExplorer") }}
                                </a>
                                <a
                                    v-if="preflight.location.latitude !== null"
                                    :href="notamLink"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    class="airspace-link"
                                >
                                    <UIcon name="i-lucide-triangle-alert" class="size-4" /> {{ $t("preflightNOTAMs") }}
                                </a>
                                <a
                                    v-if="preflight.location.latitude !== null"
                                    :href="notamEuLink"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    class="airspace-link"
                                >
                                    <UIcon name="i-lucide-triangle-alert" class="size-4" />
                                    {{ $t("preflightNOTAMsEU") }}
                                </a>
                            </div>

                            <!-- NOTAM Settings -->
                            <details class="notam-settings">
                                <summary><em class="fas fa-cog"></em> {{ $t("preflightNotamSettings") }}</summary>
                                <div class="notam-settings-body">
                                    <div class="notam-setting-row">
                                        <label class="notam-setting-label">{{ $t("preflightNotamProvider") }}</label>
                                        <USelect
                                            v-model="notamProvider"
                                            :items="notamProviderOptions"
                                            class="notam-setting-select"
                                            @update:model-value="onNotamSettingChange"
                                        />
                                    </div>
                                    <div v-if="notamProvider === 'faa'" class="notam-setting-row">
                                        <label class="notam-setting-label">{{
                                            $t("preflightNotamFaaApiKeyLabel")
                                        }}</label>
                                        <input
                                            v-model="preflight.notamSettings.faaApiKey"
                                            type="password"
                                            autocomplete="new-password"
                                            class="notam-setting-input"
                                            :aria-label="$t('preflightNotamFaaApiKeyLabel')"
                                            @change="onNotamSettingChange"
                                        />
                                    </div>
                                    <div v-if="notamProvider === 'openaip'" class="notam-setting-row">
                                        <label class="notam-setting-label">{{
                                            $t("preflightNotamOpenAipApiKeyLabel")
                                        }}</label>
                                        <input
                                            v-model="preflight.notamSettings.openAipApiKey"
                                            type="password"
                                            autocomplete="new-password"
                                            class="notam-setting-input"
                                            :aria-label="$t('preflightNotamOpenAipApiKeyLabel')"
                                            @change="onNotamSettingChange"
                                        />
                                    </div>
                                    <div v-if="notamProvider === 'openaip'" class="notam-setting-row">
                                        <label class="notam-setting-label" for="openaip-countries">{{
                                            $t("preflightOpenAipCountries")
                                        }}</label>
                                        <input
                                            id="openaip-countries"
                                            v-model="preflight.notamSettings.openAipCountries"
                                            type="text"
                                            class="notam-setting-input"
                                            :placeholder="$t('preflightOpenAipCountriesPlaceholder')"
                                            :title="$t('preflightOpenAipCountriesHelp')"
                                            @change="onNotamSettingChange"
                                        />
                                    </div>
                                    <div class="notam-setting-row">
                                        <label class="notam-setting-label">{{ $t("preflightNotamRadius") }}</label>
                                        <div class="notam-radius-group">
                                            <input
                                                :value="displayNotamRadius"
                                                type="number"
                                                :min="notamRadiusInDisplayUnits(1)"
                                                :max="notamRadiusInDisplayUnits(500)"
                                                step="any"
                                                class="notam-radius-input"
                                                :aria-label="$t('preflightNotamRadius')"
                                                @change="onNotamRadiusChange"
                                            />
                                            <span>{{ usesMetricLength ? "km" : "NM" }}</span>
                                        </div>
                                    </div>
                                    <div v-if="notamProvider === 'openaip'" class="notam-setting-row">
                                        <label class="notam-setting-label">{{ $t("preflightMaxFlightHeight") }}</label>
                                        <div class="notam-radius-group">
                                            <input
                                                :value="displayMaxFlightHeight"
                                                type="number"
                                                min="1"
                                                step="1"
                                                class="notam-radius-input"
                                                :aria-label="$t('preflightMaxFlightHeight')"
                                                @change="onMaxFlightHeightChange"
                                            />
                                            <span>{{ usesMetricLength ? "m" : "ft" }} AGL</span>
                                        </div>
                                    </div>
                                </div>
                            </details>

                            <!-- Privacy note -->
                            <p v-if="notamProvider" class="notam-privacy-note">
                                <em class="fas fa-info-circle"></em>
                                {{
                                    $t(
                                        notamProvider === "openaip"
                                            ? "preflightNotamPrivacyNoteOpenAip"
                                            : "preflightNotamPrivacyNote",
                                    )
                                }}
                            </p>

                            <!-- NOTAM data panel -->
                            <UiBox v-if="notamProvider && notamNeedsApiKey" highlight class="mt-2">
                                <p>{{ $t("preflightNotamApiKeyRequired") }}</p>
                            </UiBox>
                            <div v-else-if="notamProvider && preflight.location.latitude !== null" class="notam-panel">
                                <div v-if="preflight.notams.loading" class="notam-loading">
                                    <em class="fas fa-spinner fa-spin"></em> {{ $t("preflightNotamLoading") }}
                                </div>
                                <div v-else-if="preflight.notams.error" class="notam-error">
                                    <em class="fas fa-exclamation-circle"></em>
                                    {{ $t("preflightNotamFetchError") }}: {{ preflight.notams.error }}
                                </div>
                                <div v-else-if="preflight.notams.items.length === 0" class="notam-empty">
                                    {{ $t("preflightNotamEmpty") }}
                                </div>
                                <div v-else class="notam-list">
                                    <div
                                        v-for="item in preflight.notams.items"
                                        :key="item.id + ':' + item.source"
                                        class="notam-card"
                                        :class="getNotamCardClass(item)"
                                    >
                                        <div class="notam-card-header">
                                            <span class="notam-id">{{ item.id }}</span>
                                            <span class="notam-type-badge" :class="getNotamTypeBadgeClass(item.type)">
                                                {{ getNotamTypeLabel(item.type) }}
                                            </span>
                                            <span
                                                v-if="getNotamCardClass(item) !== 'notam-card-future'"
                                                class="notam-status-badge"
                                                :class="getNotamStatusBadgeClass(item)"
                                            >
                                                {{ getNotamStatusLabel(item) }}
                                            </span>
                                            <span class="notam-location">{{ item.location }}</span>
                                        </div>
                                        <div class="notam-card-times">
                                            <span>
                                                {{ formatNotamTime(item.startTime) }}
                                                <template v-if="item.isPermanent">
                                                    — {{ $t("preflightNotamPermanent") }}</template
                                                >
                                                <template v-else-if="item.endTime">
                                                    — {{ formatNotamTime(item.endTime) }}</template
                                                >
                                            </span>
                                        </div>
                                        <div v-if="item.lowerAlt || item.upperAlt" class="notam-card-alt">
                                            <template v-if="item.lowerAlt">
                                                {{ $t("preflightNotamAltFrom") }}: {{ item.lowerAlt }}
                                            </template>
                                            <template v-if="item.upperAlt">
                                                &nbsp;{{ $t("preflightNotamAltTo") }}: {{ item.upperAlt }}
                                            </template>
                                        </div>
                                        <div
                                            v-if="airspaceStatusFor(item)"
                                            class="notam-card-airspace"
                                            :class="airspaceStatusFor(item)?.cssClass"
                                        >
                                            {{ $t(airspaceStatusFor(item)?.label ?? "") }}
                                        </div>
                                        <div class="notam-card-body">
                                            <span v-if="!expandedNotams.has(item.id + ':' + item.source)">
                                                {{ (item.body ?? "").slice(0, 160)
                                                }}<template v-if="(item.body ?? '').length > 160">…</template>
                                            </span>
                                            <span v-else>{{ item.body ?? "" }}</span>
                                            <a
                                                v-if="(item.body ?? '').length > 160"
                                                href="#"
                                                class="notam-expand-link"
                                                @click.prevent="toggleNotamExpand(item)"
                                            >
                                                {{
                                                    expandedNotams.has(item.id + ":" + item.source)
                                                        ? $t("preflightNotamShowLess")
                                                        : $t("preflightNotamShowMore")
                                                }}
                                            </a>
                                        </div>
                                    </div>
                                </div>
                                <div v-if="preflight.notams.lastFetched" class="notam-timestamp">
                                    {{ $t("preflightNotamLastFetched") }}:
                                    {{
                                        preflight.notams.lastFetched.toLocaleTimeString([], {
                                            hour: "2-digit",
                                            minute: "2-digit",
                                        })
                                    }}
                                </div>
                            </div>
                        </div>
                    </UiBox>

                    <!-- Nearby obstacles (OpenStreetMap) -->
                    <UiBox
                        v-if="preflight.location.latitude !== null"
                        :title="$t('preflightObstacles')"
                        type="neutral"
                        collapsible
                        :help="$t('preflightObstaclesHelp')"
                    >
                        <template #title>
                            <UIcon name="i-lucide-utility-pole" class="size-4" />
                        </template>
                        <div class="obstacles-info">
                            <div v-if="preflight.obstacles.loading" class="obstacles-state">
                                <em class="fas fa-spinner fa-spin"></em> {{ $t("preflightObstaclesLoading") }}
                            </div>
                            <div v-else-if="preflight.obstacles.error" class="obstacles-error">
                                <span>{{ preflight.obstacles.error }}</span>
                                <UButton size="xs" variant="outline" icon="i-lucide-refresh-cw" @click="retryObstacles">
                                    {{ $t("preflightObstaclesRetry") }}
                                </UButton>
                            </div>
                            <div v-else-if="preflight.obstacles.items.length === 0" class="obstacles-state">
                                {{ $t("preflightObstaclesEmpty", { distance: formatElevation(obstacleRadius) }) }}
                            </div>
                            <ul v-else class="obstacles-list">
                                <li
                                    v-for="obstacle in preflight.obstacles.items"
                                    :key="obstacle.id"
                                    class="obstacle-item"
                                >
                                    <span class="obstacle-distance" :class="obstacleDistanceClass(obstacle)">
                                        {{ formatElevation(obstacle.distance) }}
                                    </span>
                                    <span class="obstacle-kind">{{ $t(OBSTACLE_KIND_LABELS[obstacle.kind]) }}</span>
                                    <span v-if="obstacleDetail(obstacle)" class="obstacle-detail">
                                        {{ obstacleDetail(obstacle) }}
                                    </span>
                                </li>
                            </ul>
                            <p class="obstacles-attribution">
                                {{ $t("preflightObstaclesSource") }}
                                <a
                                    href="https://www.openstreetmap.org/copyright"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    >© OpenStreetMap contributors</a
                                >
                            </p>
                        </div>
                    </UiBox>

                    <!-- Terrain and line of sight (Open-Meteo elevation) -->
                    <UiBox
                        v-if="preflight.location.latitude !== null"
                        :title="$t('preflightTerrain')"
                        type="neutral"
                        collapsible
                        :help="$t('preflightTerrainHelp', { distance: formatElevation(terrainRadius) })"
                    >
                        <template #title>
                            <UIcon name="i-lucide-mountain" class="size-4" />
                        </template>
                        <div class="terrain-info">
                            <div class="terrain-height-row">
                                <label for="terrain-flight-height">{{ $t("preflightMaxFlightHeight") }}</label>
                                <input
                                    id="terrain-flight-height"
                                    :value="displayMaxFlightHeight"
                                    type="number"
                                    min="1"
                                    step="1"
                                    class="notam-radius-input"
                                    @change="onMaxFlightHeightChange"
                                />
                                <span>{{ usesMetricLength ? "m" : "ft" }}</span>
                            </div>
                            <div v-if="preflight.terrain.loading" class="obstacles-state">
                                <em class="fas fa-spinner fa-spin"></em> {{ $t("preflightTerrainLoading") }}
                            </div>
                            <div v-else-if="preflight.terrain.error" class="obstacles-error">
                                <span>{{ preflight.terrain.error }}</span>
                                <UButton size="xs" variant="outline" icon="i-lucide-refresh-cw" @click="retryTerrain">
                                    {{ $t("preflightObstaclesRetry") }}
                                </UButton>
                            </div>
                            <div v-else-if="preflight.terrainAnalysis" class="terrain-body">
                                <svg
                                    class="terrain-chart"
                                    viewBox="-112 -112 224 224"
                                    role="img"
                                    :aria-label="$t('preflightTerrainChart')"
                                >
                                    <path
                                        v-for="sector in terrainSectors"
                                        :key="sector.bearing"
                                        :d="sector.visiblePath"
                                        class="terrain-visible"
                                    />
                                    <path
                                        v-for="sector in terrainSectors.filter((s) => s.blockedPath)"
                                        :key="`b${sector.bearing}`"
                                        :d="sector.blockedPath"
                                        class="terrain-blocked"
                                    />
                                    <circle
                                        v-for="ring in [25, 50, 75, 100]"
                                        :key="ring"
                                        :r="ring"
                                        class="terrain-ring"
                                    />
                                    <path :d="terrainHighestMarker" class="terrain-highest" />
                                    <circle r="3" class="terrain-launch" />
                                    <text x="0" y="-102" class="terrain-compass">N</text>
                                </svg>
                                <ul class="terrain-facts">
                                    <li>
                                        <template v-if="preflight.terrainAnalysis.highest.highestRise > 0">
                                            {{
                                                $t("preflightTerrainHighest", {
                                                    rise: formatElevation(
                                                        preflight.terrainAnalysis.highest.highestRise,
                                                    ),
                                                    distance: formatElevation(
                                                        preflight.terrainAnalysis.highest.highestDistance,
                                                    ),
                                                    direction: preflight.getWindDirectionLabel(
                                                        preflight.terrainAnalysis.highest.bearing,
                                                    ),
                                                })
                                            }}
                                        </template>
                                        <template v-else>
                                            {{
                                                $t("preflightTerrainNoRise", {
                                                    distance: formatElevation(terrainRadius),
                                                })
                                            }}
                                        </template>
                                    </li>
                                    <li>
                                        {{
                                            $t("preflightTerrainReturnAltitude", {
                                                altitude: formatReturnAltitude(
                                                    preflight.terrainAnalysis.minReturnAltitude,
                                                ),
                                            })
                                        }}
                                    </li>
                                    <li v-if="terrainBlockedText" class="status-moderate">
                                        {{ $t("preflightTerrainBlockedIn", { directions: terrainBlockedText }) }}
                                    </li>
                                    <li v-else class="status-good">
                                        {{
                                            $t("preflightTerrainVisible", { distance: formatElevation(terrainRadius) })
                                        }}
                                    </li>
                                </ul>
                            </div>
                            <p class="obstacles-attribution">{{ $t("preflightTerrainSource") }}</p>
                        </div>
                    </UiBox>

                    <!-- Map -->
                    <UiBox :title="$t('preflightMap')" type="neutral" collapsible class="preflight-map-box">
                        <template #title>
                            <UIcon name="i-lucide-map-pinned" class="size-4" />
                        </template>
                        <div class="preflight-map-container" ref="mapContainerRef">
                            <div id="preflight-map" class="preflight-map" ref="mapRef"></div>
                            <div class="controls">
                                <button
                                    type="button"
                                    :class="{ active: activeLayer === 'satellite' }"
                                    :aria-label="$t('preflightMapSatellite')"
                                    @click="setLayer('satellite')"
                                >
                                    S
                                </button>
                                <button
                                    type="button"
                                    :class="{ active: activeLayer === 'hybrid' }"
                                    :aria-label="$t('preflightMapHybrid')"
                                    @click="setLayer('hybrid')"
                                >
                                    H
                                </button>
                                <button
                                    type="button"
                                    :class="{ active: activeLayer === 'street' }"
                                    :aria-label="$t('preflightMapStreet')"
                                    @click="setLayer('street')"
                                >
                                    R
                                </button>
                                <button type="button" :aria-label="$t('preflightMapZoomIn')" @click="zoomIn">+</button>
                                <button type="button" :aria-label="$t('preflightMapZoomOut')" @click="zoomOut">
                                    &ndash;
                                </button>
                                <button
                                    type="button"
                                    :class="{ active: isFullscreen }"
                                    :aria-label="$t('preflightMapFullscreen')"
                                    @click="toggleFullscreen"
                                >
                                    &#x26F6;
                                </button>
                            </div>
                        </div>
                    </UiBox>
                </div>
            </div>

            <!-- Data Attribution -->
            <div v-if="preflight.location.latitude !== null" class="preflight-attribution">
                {{ $t("preflightAttribution") }}
            </div>
        </div>
    </BaseTab>
</template>

<script lang="ts">
import {
    defineComponent,
    reactive,
    ref,
    computed,
    toRef,
    onMounted,
    onUnmounted,
    nextTick,
    watch,
    type Ref,
} from "vue";
import BaseTab from "./BaseTab.vue";
import WikiButton from "../elements/WikiButton.vue";
import UiBox from "../elements/UiBox.vue";
import { i18n } from "@/js/localization";
import {
    OBSTACLE_CLOSE_M,
    usePreflight,
    type ForecastDay,
    type Reading,
    type StatusLevel,
} from "@/composables/usePreflight";
import { useDisplayUnits } from "@/composables/useDisplayUnits";
import { useFlightWindow } from "@/composables/useFlightWindow";
import type { LightWindow } from "@/js/utils/flightWindow";
import { useMapViewport } from "@/composables/useMapViewport";
import { getNotamStatus, type NotamItem, type NotamStatus } from "@/js/notam/index";
import { OBSTACLE_RADIUS_M, formatVoltage, type Obstacle, type ObstacleKind } from "@/js/obstacles/overpass";
import { TERRAIN_BEARINGS, TERRAIN_RADIUS_M } from "@/js/terrain/terrain";
import { initMap, type MapLayer } from "../../js/utils/map";
import { fromLonLat } from "ol/proj";

function getWeatherEmoji(weatherCode: number | null): string {
    if (weatherCode === 0) {
        return "\u2600";
    }
    // A missing forecast code (null) compares as 0 below, as it always has.
    const code = Number(weatherCode);
    if (code <= 3) {
        return "\u26C5";
    }
    if (code <= 48) {
        return "\uD83C\uDF2B";
    }
    if (code <= 57) {
        return "\uD83C\uDF27";
    }
    if (code <= 67) {
        return "\uD83C\uDF27";
    }
    if (code <= 77) {
        return "\u2744";
    }
    if (code <= 82) {
        return "\uD83C\uDF26";
    }
    if (code <= 86) {
        return "\u2744";
    }
    return "\u26A1";
}

function getStormClass(level: string): string {
    const num = Number.parseInt(level, 10) || 0;
    if (num === 0) {
        return "status-good";
    }
    if (num <= 2) {
        return "status-moderate";
    }
    if (num <= 3) {
        return "status-warning";
    }
    return "status-danger";
}

function getGnssKpClass(kp: number): string {
    if (kp <= 3) {
        return "status-good";
    }
    if (kp <= 5) {
        return "status-warning";
    }
    return "status-danger";
}

function getGnssKpLabel(kp: number): string {
    if (kp <= 3) {
        return i18n.getMessage("preflightKpMinimal");
    }
    if (kp <= 5) {
        return i18n.getMessage("preflightKpDegraded");
    }
    return i18n.getMessage("preflightKpSevere");
}

function formatDuration(seconds: number | null): string {
    if (seconds === null || !Number.isFinite(seconds)) {
        return "-";
    }
    const minutes = Math.round(seconds / 60);
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${h}h ${m}m`;
}

function formatForecastDay(dateStr: string | null): string {
    if (!dateStr) {
        return "-";
    }
    const d = new Date(`${dateStr}T12:00:00`);
    return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

function getForecastRowClass(day: ForecastDay): string {
    const wind = Math.max(day.windMax || 0, day.gustsMax || 0);
    const precip = day.precipProbability || 0;
    if (wind >= 14 || precip > 80) {
        return "forecast-row-danger";
    }
    if (wind >= 11 || precip > 50) {
        return "forecast-row-warning";
    }
    if (wind >= 8 || precip > 30) {
        return "forecast-row-moderate";
    }
    return "";
}

function formatNotamTime(dt: Date | null): string {
    if (!dt) {
        return "-";
    }
    return dt.toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZoneName: "short",
    });
}

/** A point `r` chart units from the centre on a bearing, north up. */
function polar(bearing: number, r: number): string {
    const rad = (bearing * Math.PI) / 180;
    return `${(r * Math.sin(rad)).toFixed(2)} ${(-r * Math.cos(rad)).toFixed(2)}`;
}

/** An annular sector of the chart, centred on a bearing; radii in chart units (100 = edge). */
function sectorPath(bearing: number, r0: number, r1: number): string {
    const half = 180 / TERRAIN_BEARINGS;
    const a0 = bearing - half;
    const a1 = bearing + half;
    const outer = `M ${polar(a0, r1)} A ${r1} ${r1} 0 0 1 ${polar(a1, r1)}`;
    const inner = r0 > 0 ? `L ${polar(a1, r0)} A ${r0} ${r0} 0 0 0 ${polar(a0, r0)}` : "L 0 0";
    return `${outer} ${inner} Z`;
}

/** Metres to chart units; the chart edge (100) is the end of the rays. */
const toChart = (meters: number): number => (meters / TERRAIN_RADIUS_M) * 100;

/** One icon per level, so the level doesn't depend on colour alone. */
const LAUNCH_CHECK_ICONS: Record<StatusLevel, string> = {
    good: "i-lucide-circle-check",
    moderate: "i-lucide-circle-alert",
    warning: "i-lucide-triangle-alert",
    danger: "i-lucide-circle-x",
    unknown: "i-lucide-circle-help",
};

/** Colour an obstacle's distance the way the obstacle launch check rates it. */
function obstacleDistanceClass(obstacle: Obstacle): string {
    return obstacle.distance <= OBSTACLE_CLOSE_M ? "status-warning" : "status-moderate";
}

export default defineComponent({
    name: "PreflightTab",
    components: {
        BaseTab,
        WikiButton,
        UiBox,
    },
    setup() {
        const preflight = reactive(usePreflight());
        const {
            usesMetricLength,
            windUnit,
            formatTemperature,
            formatWind,
            formatVisibility,
            formatElevation,
            formatPrecipitation,
            formatPressure,
        } = useDisplayUnits();
        const {
            flightWindow,
            selectKind,
            now,
            selectedLightKind,
            activeLightWindow,
            activeLightWindows,
            daylightHighlights,
            displayLightWindow,
            lightPosition,
            lightWidth,
            formatLightTime,
        } = useFlightWindow(preflight.location, toRef(preflight.weather, "timezone"));
        watch(
            () => flightWindow.value?.date,
            (date, previous) => {
                if (
                    date &&
                    previous &&
                    date !== previous &&
                    preflight.location.latitude !== null &&
                    preflight.location.longitude !== null
                ) {
                    void preflight.fetchWeather(preflight.location.latitude, preflight.location.longitude);
                }
            },
        );
        const lightLegend: { kind: LightWindow["kind"]; label: string }[] = [
            { kind: "night", label: "preflightTimelineNight" },
            { kind: "blue", label: "preflightBlueHour" },
            { kind: "golden", label: "preflightGoldenHour" },
            { kind: "day", label: "preflightDaylight" },
        ];
        const lightWindowLabels: Record<LightWindow["kind"], string> = {
            night: "preflightTimelineNight",
            blue: "preflightBlueHour",
            golden: "preflightGoldenHour",
            day: "preflightDaylight",
        };
        const lightWindowKindLabel = (kind: LightWindow["kind"]) => i18n.getMessage(lightWindowLabels[kind]);
        const lightWindowLabel = (period: LightWindow) =>
            [period.phase ? i18n.getMessage(period.phase) : "", lightWindowKindLabel(period.kind)]
                .filter(Boolean)
                .join(" · ");
        const lightWindowDescription = (period: LightWindow) =>
            `${lightWindowLabel(period)}, ${formatLightTime(period.start)} – ${formatLightTime(period.end)}`;
        const civilTwilightRange = computed(
            () =>
                flightWindow.value?.civilTwilight
                    .map((window) => `${formatLightTime(window.start)} – ${formatLightTime(window.end)}`)
                    .join(", ") || "-",
        );
        const sunLabelsOverlap = computed(() => {
            const window = flightWindow.value;
            return (
                window?.sunEvents.some(
                    (event, index, events) =>
                        index > 0 && event.time - events[index - 1].time < (window.end - window.start) * 0.2,
                ) ?? false
            );
        });

        const mapRef = ref<HTMLElement | null>(null);
        const mapContainerRef = ref<HTMLElement | null>(null);
        // Typed as the OpenLayers objects themselves: ref() wraps them in a reactive proxy, whose
        // UnwrapRef type strips the private members OL signatures such as setStyle() require.
        const mapInstance: Ref<ReturnType<typeof initMap> | null> = ref(null);
        const {
            isFullscreen,
            toggleFullscreen,
            observeContainer,
            teardown: teardownMapViewport,
        } = useMapViewport(mapContainerRef, () => mapInstance.value?.map);
        const activeLayer = ref<MapLayer>("street");
        const detectingLocation = ref(false);
        const locationError = ref<string | null>(null);
        const manualLat = ref("");
        const manualLon = ref("");
        const selectedSavedIndex = ref(-1);
        const locationEditMode = ref<"save" | "rename" | null>(null);
        const saveLocationLabel = ref("");

        const hourlyColumns = computed(() => [
            { accessorKey: "time", header: i18n.getMessage("preflightTime") },
            { accessorKey: "windSpeed10m", header: i18n.getMessage("preflightWind10m") },
            { accessorKey: "windSpeed80m", header: i18n.getMessage("preflightWind80m") },
            { accessorKey: "windSpeed120m", header: i18n.getMessage("preflightWind120m") },
            { accessorKey: "windGusts", header: i18n.getMessage("preflightGustsShort") },
            { accessorKey: "precipitationProbability", header: i18n.getMessage("preflightRainProb") },
        ]);

        const forecastColumns = computed(() => [
            { accessorKey: "date", header: i18n.getMessage("preflightForecastDay") },
            { accessorKey: "weatherCode", header: i18n.getMessage("preflightForecastWeather") },
            { accessorKey: "tempMin", header: i18n.getMessage("preflightTempRange") },
            { accessorKey: "windMax", header: i18n.getMessage("preflightWind") },
            { accessorKey: "gustsMax", header: i18n.getMessage("preflightGusts") },
            { accessorKey: "precipProbability", header: i18n.getMessage("preflightRainProb") },
        ]);

        const forecastTableMeta = {
            class: { tr: (row: { original: ForecastDay }) => getForecastRowClass(row.original) },
        };

        const savedLocationOptions = computed(() => {
            return preflight.savedLocations.map((loc, idx) => ({
                label: loc.label,
                value: idx,
            }));
        });

        const weatherDetailsColumns = computed(() => [
            { accessorKey: "label", header: "" },
            { id: "value", header: "" },
        ]);

        const weatherDetailsData = computed(() => {
            const c = preflight.weather.current;
            if (!c) {
                return [];
            }
            return [
                { key: "wind", label: i18n.getMessage("preflightWind") },
                {
                    key: "gusts",
                    label: i18n.getMessage("preflightGusts"),
                    value: `${formatWind(c.windGusts)} ${windUnit.value}`,
                    valueClass: getWindStatusClass(c.windGusts, c.windGusts),
                },
                {
                    key: "visibility",
                    label: i18n.getMessage("preflightVisibility"),
                    value: formatVisibility(c.visibility),
                    valueClass: getVisStatusClass(c.visibility),
                },
                {
                    key: "precipitation",
                    label: i18n.getMessage("preflightPrecipitation"),
                    value: formatPrecipitation(c.precipitation),
                    valueClass: getPrecipStatusClass(c.precipitation),
                },
                { key: "dewPoint", label: i18n.getMessage("preflightDewPoint") },
                { key: "cloudCover", label: i18n.getMessage("preflightCloudCover"), value: `${c.cloudCover}%` },
                { key: "humidity", label: i18n.getMessage("preflightHumidity"), value: `${c.humidity}%` },
                { key: "feelsLike", label: i18n.getMessage("preflightFeelsLike") },
                ...(preflight.weather.daily
                    ? [
                          {
                              key: "tempRange",
                              label: i18n.getMessage("preflightTempRange"),
                              value: `${formatTemperature(preflight.weather.daily.temperatureMin)} / ${formatTemperature(preflight.weather.daily.temperatureMax)}`,
                          },
                      ]
                    : []),
                {
                    key: "pressure",
                    label: i18n.getMessage("preflightPressure"),
                    value: formatPressure(c.pressure),
                },
                {
                    key: "batteryRisk",
                    label: i18n.getMessage("preflightBatteryRisk"),
                    value: i18n.getMessage(preflight.getBatteryTempStatus(c.temperature).label),
                    valueClass: preflight.getBatteryTempStatus(c.temperature).cssClass,
                },
                {
                    key: "fogRisk",
                    label: i18n.getMessage("preflightFogRisk"),
                    value: i18n.getMessage(
                        preflight.getFogRisk(c.temperature, c.dewPoint, c.humidity, c.windSpeed).label,
                    ),
                    valueClass: preflight.getFogRisk(c.temperature, c.dewPoint, c.humidity, c.windSpeed).cssClass,
                },
            ];
        });

        const stormScalesColumns = computed(() => [
            { accessorKey: "label", header: "" },
            { id: "value", header: "" },
        ]);

        const stormScalesData = computed(() => {
            const s = preflight.solar.stormLevel;
            if (!s) {
                return [];
            }
            return [
                {
                    label: i18n.getMessage("preflightGeoStorm"),
                    value: `G${s.geoStorm}`,
                    valueClass: getStormClass(s.geoStorm),
                },
                {
                    label: i18n.getMessage("preflightSolarRadiation"),
                    value: `S${s.solarRadiation}`,
                    valueClass: getStormClass(s.solarRadiation),
                },
                {
                    label: i18n.getMessage("preflightRadioBlackout"),
                    value: `R${s.radioBlackout}`,
                    valueClass: getStormClass(s.radioBlackout),
                },
            ];
        });

        const gnssInfoColumns = computed(() => [
            { accessorKey: "label", header: "" },
            { id: "value", header: "" },
        ]);

        const gnssInfoData = computed(() => {
            const loc = preflight.location;
            // Latitude and longitude are always set together.
            const rows: { label: string; value: string; valueClass?: string }[] = [
                {
                    label: i18n.getMessage("preflightCoordinates"),
                    value:
                        loc.latitude !== null && loc.longitude !== null
                            ? `${loc.latitude.toFixed(4)}, ${loc.longitude.toFixed(4)}`
                            : "-",
                },
                {
                    label: i18n.getMessage("preflightElevation"),
                    value: loc.elevation !== null ? `${formatElevation(loc.elevation)} AMSL` : "-",
                },
            ];
            if (densityAltitude.value !== null) {
                rows.push({
                    label: i18n.getMessage("preflightDensityAlt"),
                    value: formatElevation(densityAltitude.value * 0.3048),
                    valueClass: getDensityAltStatusClass(),
                });
            }
            rows.push(
                {
                    label: i18n.getMessage("preflightKpEffect"),
                    value: preflight.solar.kpIndex !== null ? getGnssKpLabel(preflight.solar.kpIndex) : "-",
                    valueClass: preflight.solar.kpIndex !== null ? getGnssKpClass(preflight.solar.kpIndex) : "",
                },
                {
                    label: i18n.getMessage("preflightGPSRescue"),
                    value: getGpsRescueLabel(),
                    valueClass: getGpsRescueClass(),
                },
                {
                    label: i18n.getMessage("preflightMagDeclination"),
                    value: preflight.mag.declination !== null ? `${preflight.mag.declination.toFixed(2)}°` : "-",
                },
                {
                    label: i18n.getMessage("preflightMagInclination"),
                    value: preflight.mag.inclination !== null ? `${preflight.mag.inclination.toFixed(2)}°` : "-",
                },
            );
            return rows;
        });

        const isManualLocationValid = computed(() => {
            const lat = Number.parseFloat(manualLat.value);
            const lon = Number.parseFloat(manualLon.value);
            return !Number.isNaN(lat) && !Number.isNaN(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
        });

        const densityAltitude = computed(() => {
            if (!preflight.weather.current || preflight.location.elevation === null) {
                return null;
            }
            return preflight.getDensityAltitude(
                preflight.location.elevation,
                preflight.weather.current.pressure,
                preflight.weather.current.temperature,
            );
        });

        function getDensityAltStatusClass() {
            return preflight.getDensityAltitudeStatus(densityAltitude.value).cssClass;
        }

        const airspaceExplorerLink = computed(() => {
            if (preflight.location.latitude === null) {
                return "#";
            }
            return `https://skyvector.com/?ll=${preflight.location.latitude},${preflight.location.longitude}&chart=301&zoom=2`;
        });

        const droneSafetyMapLink = computed(() => {
            if (preflight.location.latitude === null) {
                return "#";
            }
            return `https://dronesafetymap.com/?lat=${preflight.location.latitude}&lng=${preflight.location.longitude}&zoom=13`;
        });

        const notamLink = computed(() => {
            return "https://notams.aim.faa.gov/notamSearch/";
        });

        const notamEuLink = computed(() => {
            return "https://www.ead.eurocontrol.int/cms-eadbasic/opencms/en/ead-operations/data-maintenance/notam-availability-ino/";
        });

        const showIpConsent = ref(false);

        async function detectLocation() {
            if (detectingLocation.value) {
                return;
            }
            detectingLocation.value = true;
            locationError.value = null;
            showIpConsent.value = false;
            try {
                await preflight.useGeolocation();
                manualLat.value = String(preflight.location.latitude);
                manualLon.value = String(preflight.location.longitude);
                await preflight.refreshAll();
                updateMapPosition();
            } catch (err) {
                if (err instanceof Error && err.message === preflight.IP_CONSENT_NEEDED) {
                    showIpConsent.value = true;
                } else {
                    locationError.value = i18n.getMessage("preflightGeolocationFailed");
                }
            } finally {
                detectingLocation.value = false;
            }
        }

        async function allowIpGeolocation() {
            preflight.setIpGeolocationConsent(true);
            showIpConsent.value = false;
            detectingLocation.value = true;
            locationError.value = null;
            try {
                await preflight.useIpGeolocationFallback();
                manualLat.value = String(preflight.location.latitude);
                manualLon.value = String(preflight.location.longitude);
                await preflight.refreshAll();
                updateMapPosition();
            } catch {
                locationError.value = i18n.getMessage("preflightGeolocationFailed");
            } finally {
                detectingLocation.value = false;
            }
        }

        function denyIpGeolocation() {
            showIpConsent.value = false;
            locationError.value = i18n.getMessage("preflightGeolocationFailed");
        }

        async function applyManualLocation() {
            if (!isManualLocationValid.value) {
                return;
            }
            locationError.value = null;
            preflight.setManualLocation(Number.parseFloat(manualLat.value), Number.parseFloat(manualLon.value));
            await preflight.refreshAll();
            updateMapPosition();
        }

        async function refreshData() {
            if (preflight.isLoading) {
                return;
            }
            await preflight.refreshAll();
        }

        async function loadSavedLocation() {
            if (selectedSavedIndex.value < 0) {
                return;
            }
            const loc = preflight.applySavedLocation(selectedSavedIndex.value);
            if (loc) {
                manualLat.value = String(loc.latitude);
                manualLon.value = String(loc.longitude);
                locationError.value = null;
                await preflight.refreshAll();
                updateMapPosition();
            }
        }

        function showSaveDialog() {
            if (
                preflight.location.latitude === null ||
                preflight.savedLocations.length >= preflight.MAX_SAVED_LOCATIONS
            ) {
                return;
            }
            saveLocationLabel.value = "";
            locationEditMode.value = "save";
        }

        function showRenameDialog() {
            if (selectedSavedIndex.value < 0) {
                return;
            }
            saveLocationLabel.value = preflight.savedLocations[selectedSavedIndex.value].label;
            locationEditMode.value = "rename";
        }

        function confirmSaveLocation() {
            if (!saveLocationLabel.value.trim()) {
                return;
            }
            const success = preflight.saveCurrentLocation(saveLocationLabel.value);
            if (success) {
                locationEditMode.value = null;
                saveLocationLabel.value = "";
                selectedSavedIndex.value = preflight.savedLocations.length - 1;
            }
        }

        function confirmRenameLocation() {
            if (!saveLocationLabel.value.trim()) {
                return;
            }
            const success = preflight.renameSavedLocation(selectedSavedIndex.value, saveLocationLabel.value);
            if (success) {
                locationEditMode.value = null;
                saveLocationLabel.value = "";
            }
        }

        function cancelEditMode() {
            locationEditMode.value = null;
            saveLocationLabel.value = "";
        }

        function deleteSelectedLocation() {
            if (selectedSavedIndex.value < 0) {
                return;
            }
            preflight.deleteSavedLocation(selectedSavedIndex.value);
            selectedSavedIndex.value = -1;
        }

        let olCssLoaded = false;

        function initializeMap() {
            if (mapInstance.value || !mapRef.value) {
                return;
            }
            if (!olCssLoaded) {
                import("ol/ol.css");
                olCssLoaded = true;
            }
            mapInstance.value = initMap({
                target: mapRef.value,
                defaultLayer: activeLayer.value,
                defaultZoom: 13,
            });
            setLayer(activeLayer.value);
        }

        function updateMapPosition() {
            if (preflight.location.latitude === null || preflight.location.longitude === null) {
                return;
            }
            nextTick(() => {
                initializeMap();
                const { latitude, longitude } = preflight.location;
                // Re-checked: the location can be cleared before the tick runs.
                if (!mapInstance.value || latitude === null || longitude === null) {
                    return;
                }
                const center = fromLonLat([longitude, latitude]);
                mapInstance.value.mapView.setCenter(center);
                mapInstance.value.iconGeometry.setCoordinates(center);
                mapInstance.value.iconFeature.setStyle(mapInstance.value.iconStyleGPS);
                mapInstance.value.map.updateSize();
            });
        }

        function setLayer(layerKey: MapLayer) {
            if (!mapInstance.value?.layers) {
                return;
            }
            Object.entries(mapInstance.value.layers).forEach(([key, layer]) => {
                layer.setVisible(key === layerKey);
            });
            activeLayer.value = layerKey;
            nextTick(() => mapInstance.value?.map?.updateSize());
        }

        function zoomIn() {
            if (!mapInstance.value?.mapView) {
                return;
            }
            const zoom = mapInstance.value.mapView.getZoom();
            if (zoom !== undefined) {
                mapInstance.value.mapView.setZoom(zoom + 1);
            }
        }

        function zoomOut() {
            if (!mapInstance.value?.mapView) {
                return;
            }
            const zoom = mapInstance.value.mapView.getZoom();
            if (zoom !== undefined) {
                mapInstance.value.mapView.setZoom(zoom - 1);
            }
        }

        function getWindStatusClass(speed: Reading, gusts: Reading) {
            return preflight.getWindStatus(speed, gusts).cssClass;
        }

        function getVisStatusClass(vis: Reading) {
            return preflight.getVisibilityStatus(vis).cssClass;
        }

        function getPrecipStatusClass(precip: Reading) {
            return preflight.getPrecipitationStatus(precip).cssClass;
        }

        function getGpsRescueClass() {
            if (preflight.solar.kpIndex === null) {
                return "";
            }
            if (preflight.solar.kpIndex <= 4) {
                return "status-good";
            }
            if (preflight.solar.kpIndex <= 5) {
                return "status-warning";
            }
            return "status-danger";
        }

        function getGpsRescueLabel() {
            if (preflight.solar.kpIndex === null) {
                return i18n.getMessage("preflightGpsRescueUnknown");
            }
            if (preflight.solar.kpIndex <= 4) {
                return i18n.getMessage("preflightGpsRescueReliable");
            }
            if (preflight.solar.kpIndex <= 5) {
                return i18n.getMessage("preflightGpsRescueUnreliable");
            }
            return i18n.getMessage("preflightGpsRescueNotRecommended");
        }

        function getDewPointRiskClass(temp: Reading, dewPoint: Reading) {
            return preflight.getDewPointRisk(temp, dewPoint).cssClass;
        }

        function getDewPointRiskLabel(temp: Reading, dewPoint: Reading) {
            return preflight.getDewPointRisk(temp, dewPoint).label;
        }

        function getUvStatusClass(uv: Reading) {
            return preflight.getUvStatus(uv).cssClass;
        }

        function getUvStatusLabel(uv: Reading) {
            return preflight.getUvStatus(uv).label;
        }

        // ── NOTAM logic ──────────────────────────────────────────────────────────

        const expandedNotams = ref(new Set<string>());

        // Two-way binding for provider selector so changes propagate to notamSettings
        const notamProvider = computed({
            get: () => preflight.notamSettings.provider,
            set: (val: string | null) => {
                preflight.notamSettings.provider = val;
            },
        });

        const notamProviderOptions = computed(() => [
            { label: i18n.getMessage("preflightNotamProviderNone"), value: null },
            // AviationWeather.gov excluded: /api/data/notam returns 404 — restore when a working endpoint is confirmed
            { label: i18n.getMessage("preflightNotamProviderFaa"), value: "faa" },
            { label: i18n.getMessage("preflightNotamProviderOpenaip"), value: "openaip" },
        ]);

        const notamRadiusInDisplayUnits = (value: number) => {
            const storedInKm = preflight.notamSettings.radiusUnit === "km";
            if (storedInKm === usesMetricLength.value) return Number(value.toFixed(4));
            const converted = usesMetricLength.value ? value * 1.852 : value / 1.852;
            return Number(converted.toFixed(4));
        };
        const displayNotamRadius = computed({
            get: () => notamRadiusInDisplayUnits(preflight.notamSettings.radius),
            set: (value: number) => {
                if (
                    !Number.isFinite(value) ||
                    value <= 0 ||
                    value === notamRadiusInDisplayUnits(preflight.notamSettings.radius)
                )
                    return;
                const storedInKm = preflight.notamSettings.radiusUnit === "km";
                if (storedInKm === usesMetricLength.value) {
                    preflight.notamSettings.radius = value;
                } else {
                    preflight.notamSettings.radius = usesMetricLength.value ? value / 1.852 : value * 1.852;
                }
            },
        });

        const displayMaxFlightHeight = computed({
            get: () => {
                const meters = preflight.notamSettings.maxHeight;
                return Math.round(usesMetricLength.value ? meters : meters / 0.3048);
            },
            set: (value: number) => {
                if (!Number.isFinite(value) || value <= 0) return;
                preflight.notamSettings.maxHeight = usesMetricLength.value ? value : value * 0.3048;
            },
        });

        /**
         * Read a number input on change. Inputs are not bound with v-model, so nothing is applied while
         * typing and the value in use always matches the saved one.
         * @returns the typed value when it is a positive number; otherwise null, with the input reset
         *          to `current`
         */
        function readPositiveNumber(event: Event, current: number): number | null {
            const input = event.target as HTMLInputElement;
            const value = Number(input.value);
            if (input.value.trim() !== "" && Number.isFinite(value) && value > 0) {
                return value;
            }
            input.value = String(current);
            return null;
        }

        function onNotamRadiusChange(event: Event) {
            const value = readPositiveNumber(event, displayNotamRadius.value);
            if (value !== null && value !== displayNotamRadius.value) {
                displayNotamRadius.value = value;
                onNotamSettingChange();
            }
        }

        function onMaxFlightHeightChange(event: Event) {
            const value = readPositiveNumber(event, displayMaxFlightHeight.value);
            if (value !== null && value !== displayMaxFlightHeight.value) {
                displayMaxFlightHeight.value = value;
                preflight.persistNotamSettings();
            }
        }

        const OBSTACLE_KIND_LABELS: Record<ObstacleKind, string> = {
            powerLine: "preflightObstaclePowerLine",
            windTurbine: "preflightObstacleWindTurbine",
            mast: "preflightObstacleMast",
            aerialway: "preflightObstacleAerialway",
        };

        /** Name, height and voltage, whichever are tagged. */
        function obstacleDetail(obstacle: Obstacle) {
            const parts: string[] = [];
            if (obstacle.name) parts.push(obstacle.name);
            if (obstacle.height !== null) parts.push(formatElevation(obstacle.height));
            if (obstacle.voltage !== null) parts.push(formatVoltage(obstacle.voltage));
            return parts.join(" · ");
        }

        function retryObstacles() {
            const { latitude, longitude } = preflight.location;
            if (latitude !== null && longitude !== null) {
                preflight.fetchObstacles(latitude, longitude, true);
            }
        }

        function retryTerrain() {
            const { latitude, longitude } = preflight.location;
            if (latitude !== null && longitude !== null) {
                preflight.fetchTerrain(latitude, longitude, true);
            }
        }

        /** A minimum altitude, rounded up to 10 in the display unit. */
        function formatReturnAltitude(meters: number) {
            return usesMetricLength.value ? `${meters} m` : `${Math.ceil(meters / 0.3048 / 10) * 10} ft`;
        }

        /** One sector per ray: in line of sight out to the visible range, blocked beyond it. */
        const terrainSectors = computed(() =>
            (preflight.terrainAnalysis?.rays ?? []).map((ray) => {
                const visible = toChart(ray.visibleRange);
                return {
                    bearing: ray.bearing,
                    visiblePath: visible > 0 ? sectorPath(ray.bearing, 0, visible) : "",
                    blockedPath: ray.blocked ? sectorPath(ray.bearing, visible, 100) : "",
                };
            }),
        );

        /** A triangle at the highest terrain. */
        const terrainHighestMarker = computed(() => {
            const highest = preflight.terrainAnalysis?.highest;
            if (!highest || highest.highestRise <= 0) {
                return "";
            }
            const [x, y] = polar(highest.bearing, toChart(highest.highestDistance)).split(" ").map(Number);
            return `M ${x} ${y - 6} L ${x + 5} ${y + 3} L ${x - 5} ${y + 3} Z`;
        });

        /** Directions where line of sight is lost, e.g. "NE (700 m), E (1000 m)". */
        const terrainBlockedText = computed(() =>
            (preflight.terrainAnalysis?.rays ?? [])
                .filter((ray) => ray.blocked)
                .map((ray) => `${preflight.getWindDirectionLabel(ray.bearing)} (${formatElevation(ray.visibleRange)})`)
                .join(", "),
        );

        function airspaceStatusFor(item: NotamItem) {
            return preflight.getAirspaceStatus(item, preflight.location.elevation, preflight.notamSettings.maxHeight);
        }

        const notamNeedsApiKey = computed(() => {
            const p = preflight.notamSettings.provider;
            if (p === "faa") {
                return !preflight.notamSettings.faaApiKey?.trim();
            }
            if (p === "openaip") {
                return !preflight.notamSettings.openAipApiKey?.trim();
            }
            return false;
        });

        function onNotamSettingChange() {
            preflight.applyNotamSettings();
        }

        const NOTAM_TYPE_LABELS: Record<string, string | undefined> = {
            TFR: "preflightNotamTypeTfr",
            SUA: "preflightNotamTypeSua",
            SNOWTAM: "preflightNotamTypeSnow",
            ASHTAM: "preflightNotamTypeAsh",
            NOTAM: "preflightNotamTypeNotam",
        };

        const NOTAM_TYPE_BADGE_CLASSES: Record<string, string | undefined> = {
            TFR: "notam-badge-tfr",
            SUA: "notam-badge-sua",
            SNOWTAM: "notam-badge-snow",
            ASHTAM: "notam-badge-ash",
            NOTAM: "notam-badge-notam",
        };

        function getNotamTypeLabel(type: string) {
            return i18n.getMessage(NOTAM_TYPE_LABELS[type] ?? "preflightNotamTypeNotam");
        }

        function getNotamTypeBadgeClass(type: string) {
            return NOTAM_TYPE_BADGE_CLASSES[type] ?? "notam-badge-notam";
        }

        const NOTAM_STATUS_CARD_CLASS: Record<NotamStatus, string> = {
            active: "notam-card-active",
            future: "notam-card-future",
            expired: "notam-card-expired",
        };

        function getNotamCardClass(item: NotamItem) {
            return NOTAM_STATUS_CARD_CLASS[getNotamStatus(item)];
        }

        function getNotamStatusBadgeClass(item: NotamItem) {
            const cls = getNotamCardClass(item);
            if (cls === "notam-card-active") {
                return "notam-status-active";
            }
            if (cls === "notam-card-future") {
                return "notam-status-future";
            }
            return "notam-status-expired";
        }

        function getNotamStatusLabel(item: NotamItem) {
            const cls = getNotamCardClass(item);
            if (cls === "notam-card-active") {
                return i18n.getMessage("preflightNotamActiveNow");
            }
            if (cls === "notam-card-expired") {
                return i18n.getMessage("preflightNotamExpired");
            }
            return null;
        }

        function toggleNotamExpand(item: NotamItem) {
            const key = `${item.id}:${item.source}`;
            const next = new Set(expandedNotams.value);
            if (next.has(key)) {
                next.delete(key);
            } else {
                next.add(key);
            }
            expandedNotams.value = next;
        }

        // ── End NOTAM logic ───────────────────────────────────────────────────────

        onMounted(() => {
            nextTick(() => {
                observeContainer();
                if (preflight.location.latitude !== null) {
                    initializeMap();
                    updateMapPosition();
                }
            });
        });

        onUnmounted(() => {
            teardownMapViewport();
            if (mapInstance.value?.destroy) {
                mapInstance.value.destroy();
            }
        });

        watch(
            () => preflight.location.latitude,
            () => {
                nextTick(() => {
                    initializeMap();
                    updateMapPosition();
                });
            },
        );

        watch(
            () => preflight.notams.items,
            () => {
                expandedNotams.value = new Set();
            },
        );

        return {
            lightLegend,
            flightWindow,
            selectKind,
            now,
            selectedLightKind,
            civilTwilightRange,
            sunLabelsOverlap,
            displayLightWindow,
            activeLightWindow,
            activeLightWindows,
            daylightHighlights,
            lightPosition,
            lightWidth,
            formatLightTime,
            lightWindowLabel,
            lightWindowKindLabel,
            lightWindowDescription,
            preflight,
            mapRef,
            mapContainerRef,
            activeLayer,
            isFullscreen,
            detectingLocation,
            locationError,
            manualLat,
            manualLon,
            isManualLocationValid,
            densityAltitude,
            getDensityAltStatusClass,
            airspaceExplorerLink,
            droneSafetyMapLink,
            notamLink,
            notamEuLink,
            hourlyColumns,
            forecastColumns,
            savedLocationOptions,
            weatherDetailsColumns,
            weatherDetailsData,
            stormScalesColumns,
            stormScalesData,
            gnssInfoColumns,
            gnssInfoData,
            selectedSavedIndex,
            locationEditMode,
            saveLocationLabel,
            showIpConsent,
            detectLocation,
            allowIpGeolocation,
            denyIpGeolocation,
            applyManualLocation,
            refreshData,
            loadSavedLocation,
            showSaveDialog,
            showRenameDialog,
            confirmSaveLocation,
            confirmRenameLocation,
            cancelEditMode,
            deleteSelectedLocation,
            setLayer,
            zoomIn,
            zoomOut,
            toggleFullscreen,
            getWeatherEmoji,
            getWindStatusClass,
            getVisStatusClass,
            getPrecipStatusClass,
            getStormClass,
            getGnssKpClass,
            getGnssKpLabel,
            getGpsRescueClass,
            getGpsRescueLabel,
            formatVisibility,
            formatDuration,
            getDewPointRiskClass,
            getDewPointRiskLabel,
            formatTemperature,
            formatWind,
            windUnit,
            getUvStatusClass,
            getUvStatusLabel,
            formatForecastDay,
            forecastTableMeta,
            notamProvider,
            notamProviderOptions,
            usesMetricLength,
            displayNotamRadius,
            displayMaxFlightHeight,
            onNotamRadiusChange,
            onMaxFlightHeightChange,
            LAUNCH_CHECK_ICONS,
            airspaceStatusFor,
            OBSTACLE_KIND_LABELS,
            obstacleRadius: OBSTACLE_RADIUS_M,
            obstacleDistanceClass,
            obstacleDetail,
            retryObstacles,
            terrainRadius: TERRAIN_RADIUS_M,
            retryTerrain,
            formatReturnAltitude,
            terrainSectors,
            terrainHighestMarker,
            terrainBlockedText,
            formatElevation,
            notamRadiusInDisplayUnits,
            notamNeedsApiKey,
            expandedNotams,
            onNotamSettingChange,
            getNotamTypeLabel,
            getNotamTypeBadgeClass,
            getNotamCardClass,
            getNotamStatusBadgeClass,
            getNotamStatusLabel,
            formatNotamTime,
            toggleNotamExpand,
        };
    },
});
</script>

<style lang="less">
.tab-preflight {
    .preflight-tab {
        padding-bottom: 10px;
    }

    /* Location Bar */
    .location-bar {
        .default_btn {
            width: auto;
            float: none;
            margin-bottom: 0;
            a {
                padding: 0.35rem 0.75rem;
                white-space: nowrap;
                em {
                    margin-inline-end: 4px;
                }
            }
        }

        .location-inputs {
            display: flex;
            align-items: center;
            gap: 8px;
            flex-wrap: wrap;

            .location-or {
                color: var(--surface-700);
                font-size: 12px;
            }

            .location-input {
                width: 120px;
                padding: 4px 8px;
                border: 1px solid var(--surface-500);
                border-radius: 3px;
                background: var(--surface-200);
                color: var(--text);
            }

            .manual-entry-group {
                display: flex;
                align-items: center;
                gap: 8px;
                flex-shrink: 0;
            }
        }

        .saved-locations-row {
            display: flex;
            align-items: center;
            gap: 4px;
            margin-top: 8px;

            .saved-loc-btn {
                a {
                    padding: 0.35rem 0.5rem;
                    em {
                        margin-inline-end: 0;
                    }
                }
            }

            .save-entry-group {
                display: flex;
                align-items: center;
                gap: 4px;
                flex-shrink: 0;

                .save-label-input {
                    width: 220px;
                }
            }
        }

        .location-status {
            margin-top: 8px;
            color: var(--primary-500);
            font-weight: bold;
            em {
                margin-inline-end: 4px;
            }
            .location-source {
                color: var(--surface-600);
                font-weight: normal;
                font-size: 11px;
            }
        }

        .location-error {
            margin-top: 8px;
            color: var(--error-500);
            em {
                margin-inline-end: 4px;
            }
        }

        .ip-consent-prompt {
            margin-top: 8px;
            padding: 8px 12px;
            background: var(--surface-200);
            border: 1px solid var(--surface-400);
            border-radius: 4px;
            display: flex;
            align-items: center;
            gap: 8px;
            flex-wrap: wrap;
            font-size: 12px;

            > em {
                color: var(--warning-700);
                flex-shrink: 0;
            }

            .ip-consent-actions {
                display: flex;
                gap: 6px;
                margin-inline-start: auto;
            }
        }
    }

    /* Launch Status Banner */
    .launch-status-banner {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 16px;
        padding: 12px 20px;
        margin: 10px 0;
        border-radius: 6px;
        font-weight: bold;
        transition: background-color 0.3s;

        &.status-good {
            background: linear-gradient(135deg, var(--severity-good), var(--severity-good-light));
            color: white;
        }
        &.status-moderate {
            background: linear-gradient(135deg, var(--severity-moderate), var(--severity-moderate-light));
            color: black;
        }
        &.status-warning {
            background: linear-gradient(135deg, var(--severity-warning), var(--severity-moderate));
            color: white;
        }
        &.status-danger {
            background: linear-gradient(135deg, var(--severity-danger-dark), var(--severity-danger));
            color: white;
        }
        &.status-unknown {
            background: var(--surface-400);
            color: var(--text);
        }

        .launch-status-label {
            font-size: 13px;
            text-transform: uppercase;
            letter-spacing: 1px;
        }

        .launch-status-value {
            font-size: 22px;
            letter-spacing: 2px;
        }

        .refresh-btn {
            width: auto;
            float: none;
            margin-inline-start: auto;
            margin-bottom: 0;
            a {
                background: rgba(0, 0, 0, 0.1);
                border: 1px solid rgba(0, 0, 0, 0.2);
                color: inherit;
                padding: 0.35rem 0.75rem;
                white-space: nowrap;
                &:hover {
                    background: rgba(0, 0, 0, 0.2);
                    color: inherit;
                }
                em {
                    margin-inline-end: 4px;
                }
            }
        }
    }

    /* Launch Checks Breakdown */
    .launch-checks {
        display: flex;
        justify-content: center;
        gap: 16px;
        font-size: 12px;
        padding: 6px 0;

        .launch-check-item {
            display: flex;
            align-items: center;
            gap: 4px;

            em {
                font-size: 11px;
            }
        }
    }

    .launch-check-details {
        font-size: 12px;
        text-align: center;
        padding-bottom: 6px;

        summary {
            cursor: pointer;
            color: var(--surface-600);
        }

        ul {
            display: inline-flex;
            flex-direction: column;
            gap: 2px;
            margin-top: 4px;
            text-align: start;
        }
    }

    /* Status classes for values — WCAG AA compliant on light backgrounds */
    .status-good {
        color: var(--severity-good);
        font-weight: bold;
    }
    .status-moderate {
        color: var(--severity-moderate);
        font-weight: bold;
    }
    .status-warning {
        color: var(--severity-warning);
        font-weight: bold;
    }
    .status-danger {
        color: var(--severity-danger);
        font-weight: bold;
    }
    .status-unknown {
        color: var(--surface-600);
    }

    /* Weather */
    .weather-grid {
        .weather-main {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 8px 0;
            margin-bottom: 8px;
            border-bottom: 1px solid var(--surface-400);

            .weather-condition {
                display: flex;
                align-items: center;
                gap: 8px;
                .weather-icon {
                    font-size: 28px;
                }
                .weather-desc {
                    font-size: 14px;
                    font-weight: 500;
                }
            }

            .weather-temp {
                font-size: 24px;
                font-weight: bold;
                color: var(--primary-500);
            }
        }
    }

    /* Flight Window */
    .flight-window-chart {
        width: 100%;
        min-width: 0;
        margin: 0;
        border: 0;
        padding: 8px 0 0;
        font-variant-numeric: tabular-nums;
    }

    .fw-detail {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        justify-content: space-between;
        gap: 4px 12px;
        min-height: 42px;
        font-size: 13px;

        small {
            color: var(--surface-600);
            font-size: 11px;
        }
    }

    .fw-detail-ranges {
        display: flex;
        flex-wrap: wrap;
        gap: 4px 12px;
    }

    .fw-sunrise-sunset {
        position: relative;
        height: 42px;
    }

    .fw-sun-staggered {
        height: 76px;
    }

    .fw-light-track {
        position: relative;
        padding-bottom: 28px;
    }

    .fw-daylight-selection {
        position: absolute;
        top: 0;
        height: 42px;
        z-index: 1;
        border: 2px solid var(--text);
        pointer-events: none;
    }

    .fw-now-marker {
        position: absolute;
        top: 0;
        bottom: 22px;
        z-index: 2;
        pointer-events: none;

        &::after {
            position: absolute;
            top: 0;
            bottom: 0;
            content: "";
            border-inline-start: 2px solid var(--text);
            filter: drop-shadow(0 0 1px var(--surface-50));
        }
    }

    .fw-now-label {
        position: absolute;
        top: 100%;
        left: 1px;
        transform: translateX(-50%);
        padding-top: 2px;
        color: var(--text);
        font-size: 11px;
        font-weight: 600;
        white-space: nowrap;
    }

    .fw-now-near-start .fw-now-label {
        transform: none;
    }

    .fw-now-near-end .fw-now-label {
        transform: translateX(-100%);
    }

    .fw-sun-label {
        position: absolute;
        bottom: 0;
        transform: translateX(-50%);
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 2px;
        font-size: 12px;
        color: var(--text);

        strong {
            font-size: 14px;
            font-weight: 600;
        }

        &::after {
            content: "";
            height: 10px;
            border-inline-start: 1px solid var(--text);
        }
    }

    .fw-sun-label-start {
        transform: none;
        align-items: flex-start;
    }

    .fw-sun-label-end {
        transform: translateX(-100%);
        align-items: flex-end;
    }

    .fw-sun-label-raised::after {
        height: 44px;
    }

    .fw-footer-stats {
        display: flex;
        flex-wrap: wrap;
        gap: 8px 28px;
        margin-top: 12px;
        padding-top: 10px;
        border-top: 1px solid var(--surface-400);
        font-size: 13px;
    }

    .fw-uv-index,
    .fw-summary {
        display: flex;
        flex: 1 1 180px;
        align-items: center;
        justify-content: space-between;
        gap: 16px;

        .fw-uv-label {
            display: inline-flex;
            align-items: center;
            gap: 7px;
            color: var(--surface-600);
        }

        > span {
            color: var(--surface-600);
        }

        strong span {
            margin-inline-start: 5px;
            font-size: 11px;
            font-weight: 400;
        }
    }

    .fw-light-bar {
        display: flex;
        height: 42px;
        width: 100%;
        border-radius: 5px;
        overflow: hidden;
    }

    .fw-period-night {
        background: var(--surface-700);
    }

    .fw-period-blue {
        background: var(--color-blue-500);
    }

    .fw-period-golden {
        background: var(--primary-500);
    }

    .fw-period-day {
        background: var(--primary-200);
    }

    .fw-light-segment {
        flex: 0 0 auto;
        min-width: 0;
        padding: 0;
        border: 0;
        cursor: pointer;
        color: var(--surface-950);
        font-size: 12px;
        transition: box-shadow 120ms ease;

        .dark & {
            color: var(--surface-50);
        }

        &.fw-active,
        &:not(.fw-period-day):hover,
        &:not(.fw-period-day):focus-visible {
            box-shadow: inset 0 0 0 2px var(--text);
            outline: none;
        }
    }

    .fw-time-axis {
        position: relative;
        height: 32px;
        color: var(--surface-600);
        font-size: 10px;

        span {
            position: absolute;
            top: 6px;
            transform: translateX(-50%);

            &::before {
                position: absolute;
                top: -7px;
                left: 50%;
                height: 5px;
                content: "";
                border-inline-start: 1px solid var(--surface-500);
            }

            &.fw-time-start {
                transform: none;
            }

            &.fw-time-end {
                transform: translateX(-100%);
            }

            &.fw-time-start::before {
                left: 0;
            }

            &.fw-time-end::before {
                left: 100%;
            }
        }

        .fw-time-tick-minor::before {
            top: -5px;
            height: 3px;
        }
    }

    .fw-chart-legend {
        display: flex;
        flex-wrap: wrap;
        gap: 8px 16px;
        font-size: 11px;
        color: var(--surface-600);

        span,
        button {
            display: inline-flex;
            align-items: center;
            gap: 6px;
        }

        button {
            min-height: 24px;
            padding: 4px 0;
            background: none;
            border: 0;
            color: inherit;
            font: inherit;
            cursor: pointer;

            &:disabled {
                opacity: 0.5;
                cursor: default;
            }

            &:focus-visible {
                outline: 1px solid var(--text);
                outline-offset: 3px;
            }
        }

        i {
            width: 9px;
            height: 9px;
            border-radius: 2px;
        }
    }

    .fw-chart-hint {
        margin-inline-start: auto;
        color: var(--surface-500);
        min-width: 0;
    }

    /* Status badge (inline) */
    .status-badge {
        font-size: 11px;
        margin-inline-start: 6px;
    }

    .table-note {
        font-size: 11px;
        color: var(--surface-600);
        margin-top: 4px;
        text-align: end;
    }

    /* 5-Day Forecast row highlights (applied via UTable meta.class.tr) */
    .forecast-row-danger {
        background: rgba(192, 57, 43, 0.1) !important;
    }
    .forecast-row-warning {
        background: rgba(163, 83, 9, 0.1) !important;
    }
    .forecast-row-moderate {
        background: rgba(183, 119, 10, 0.08) !important;
    }

    /* Solar Activity */
    .solar-info {
        .kp-display {
            display: flex;
            align-items: center;
            gap: 12px;
            margin-bottom: 12px;

            .kp-value {
                font-size: 28px;
                font-weight: bold;
                padding: 4px 12px;
                border-radius: 6px;

                &.status-good {
                    background: rgba(30, 132, 73, 0.15);
                }
                &.status-moderate {
                    background: rgba(183, 119, 10, 0.15);
                }
                &.status-warning {
                    background: rgba(163, 83, 9, 0.15);
                }
                &.status-danger {
                    background: rgba(192, 57, 43, 0.15);
                }
            }

            .kp-label {
                font-size: 14px;
                color: var(--surface-700);
            }
        }

        .kp-scale {
            margin-bottom: 12px;

            .kp-bar {
                height: 8px;
                background: var(--surface-400);
                border-radius: 4px;
                overflow: hidden;

                .kp-fill {
                    height: 100%;
                    border-radius: 4px;
                    transition: width 0.5s ease;

                    &.status-good {
                        background: var(--severity-good);
                    }
                    &.status-moderate {
                        background: var(--severity-moderate);
                    }
                    &.status-warning {
                        background: var(--severity-warning);
                    }
                    &.status-danger {
                        background: var(--severity-danger);
                    }
                }
            }

            .kp-scale-labels {
                display: flex;
                justify-content: space-between;
                font-size: 10px;
                color: var(--surface-600);
                margin-top: 2px;
            }
        }

        .storm-scales {
            margin-bottom: 8px;
        }

        .solar-timestamp {
            font-size: 11px;
            color: var(--surface-600);
            margin-top: 8px;
        }
    }

    /* GNSS */
    .gnss-info {
        p {
            font-size: 12px;
            color: var(--surface-700);
            margin-bottom: 8px;
        }

        .gnss-links {
            margin-top: 10px;
            a {
                color: var(--primary-500);
                text-decoration: none;
                font-size: 12px;
                &:hover {
                    text-decoration: underline;
                }
                em {
                    margin-inline-end: 4px;
                    font-size: 10px;
                }
            }
        }
    }

    /* Airspace */
    .airspace-info {
        p {
            font-size: 12px;
            color: var(--surface-700);
            margin-bottom: 10px;
        }

        .airspace-links {
            display: flex;
            flex-direction: column;
            gap: 8px;

            .airspace-link {
                display: flex;
                align-items: center;
                padding: 8px 12px;
                background: var(--surface-200);
                border: 1px solid var(--surface-400);
                border-radius: 4px;
                color: var(--primary-500);
                text-decoration: none;
                font-size: 13px;
                transition: background 0.2s;

                &:hover {
                    background: var(--surface-300);
                }

                em {
                    margin-inline-end: 8px;
                    width: 16px;
                    text-align: center;
                }
            }
        }

        /* NOTAM settings accordion */
        .notam-settings {
            margin-top: 8px;
            font-size: 12px;

            summary {
                display: flex;
                align-items: center;
                padding: 8px 12px;
                background: var(--surface-200);
                border: 1px solid var(--surface-400);
                border-radius: 4px;
                color: var(--primary-500);
                text-decoration: none;
                font-size: 13px;
                font-weight: bold;
                cursor: pointer;
                user-select: none;
                list-style: none;
                transition: background 0.2s;

                &:hover {
                    background: var(--surface-300);
                }

                &::-webkit-details-marker {
                    display: none;
                }

                em {
                    margin-inline-end: 8px;
                    width: 16px;
                    text-align: center;
                }
            }

            &[open] summary {
                border-radius: 4px 4px 0 0;
                border-bottom: none;
            }

            .notam-settings-body {
                padding: 10px;
                border: 1px solid var(--surface-400);
                border-top: none;
                border-radius: 0 0 4px 4px;
                display: flex;
                flex-direction: column;
                gap: 8px;
            }

            .notam-setting-row {
                display: flex;
                align-items: center;
                gap: 8px;
            }

            .notam-setting-label {
                flex: 0 0 auto;
                min-width: 110px;
                font-size: 12px;
                color: var(--text);
            }

            .notam-setting-select {
                flex: 1;
                min-width: 0;
            }

            .notam-setting-input {
                flex: 1;
                min-width: 0;
                padding: 4px 8px;
                border: 1px solid var(--surface-500);
                border-radius: 3px;
                background: var(--surface-200);
                color: var(--text);
                font-size: 12px;
            }

            .notam-radius-group {
                display: flex;
                gap: 6px;
                flex: 1;
            }

            .notam-radius-input {
                width: 70px;
                padding: 4px 8px;
                border: 1px solid var(--surface-500);
                border-radius: 3px;
                background: var(--surface-200);
                color: var(--text);
                font-size: 12px;
            }

            .notam-radius-unit {
                width: 80px;
            }
        }

        /* Privacy note */
        .notam-privacy-note {
            margin-top: 8px;
            font-size: 11px;
            color: var(--surface-600);
            background: var(--surface-100);
            border: 1px solid var(--surface-300);
            border-radius: 4px;
            padding: 6px 8px;

            em {
                margin-inline-end: 4px;
            }
        }

        /* NOTAM data panel */
        .notam-panel {
            margin-top: 10px;

            .notam-loading,
            .notam-empty {
                font-size: 12px;
                color: var(--surface-600);
                padding: 8px 0;
                text-align: center;

                em {
                    margin-inline-end: 6px;
                }
            }

            .notam-error {
                font-size: 12px;
                color: var(--color-error-600);
                padding: 6px 8px;
                background: var(--color-error-50);
                border: 1px solid var(--color-error-300);
                border-radius: 4px;

                em {
                    margin-inline-end: 6px;
                }
            }

            .notam-list {
                display: flex;
                flex-direction: column;
                gap: 6px;
                max-height: 400px;
                overflow-y: auto;
            }

            .notam-card {
                border: 1px solid var(--surface-400);
                border-radius: 4px;
                padding: 8px 10px;
                font-size: 12px;
                background: var(--surface-0);

                &.notam-card-active {
                    border-inline-start: 3px solid var(--color-success-500);
                }

                &.notam-card-future {
                    border-inline-start: 3px solid var(--color-warning-500);
                }

                &.notam-card-expired {
                    border-inline-start: 3px solid var(--surface-400);
                    opacity: 0.6;
                }
            }

            .notam-card-header {
                display: flex;
                align-items: center;
                flex-wrap: wrap;
                gap: 6px;
                margin-bottom: 4px;
            }

            .notam-id {
                font-weight: 600;
                font-size: 12px;
            }

            .notam-location {
                color: var(--surface-600);
                font-size: 11px;
                margin-inline-start: auto;
            }

            .notam-type-badge,
            .notam-status-badge {
                font-size: 10px;
                font-weight: 600;
                padding: 1px 6px;
                border-radius: 3px;
                text-transform: uppercase;
            }

            .notam-badge-notam {
                background: var(--color-info-100);
                color: var(--color-info-800);
            }

            .notam-badge-tfr {
                background: var(--color-error-100);
                color: var(--color-error-800);
            }

            .notam-badge-sua {
                background: var(--color-warning-100);
                color: var(--color-warning-800);
            }

            .notam-badge-snow {
                background: var(--surface-100);
                color: var(--surface-700);
            }

            .notam-badge-ash {
                background: var(--surface-200);
                color: var(--surface-700);
            }

            .notam-status-active {
                background: var(--color-success-100);
                color: var(--color-success-800);
            }

            .notam-status-future {
                background: var(--color-warning-100);
                color: var(--color-warning-800);
            }

            .notam-status-expired {
                background: var(--surface-100);
                color: var(--surface-600);
            }

            .notam-card-times {
                font-size: 11px;
                color: var(--surface-600);
                margin-bottom: 3px;
            }

            .notam-card-alt {
                font-size: 11px;
                color: var(--surface-600);
                margin-bottom: 3px;
            }

            .notam-card-airspace {
                font-size: 12px;
                margin-bottom: 3px;
            }

            .notam-card-body {
                font-size: 12px;
                line-height: 1.4;
                word-break: break-word;
            }

            .notam-expand-link {
                display: inline-block;
                margin-inline-start: 4px;
                font-size: 11px;
                color: var(--primary-500);
                text-decoration: underline;
                cursor: pointer;
            }

            .notam-timestamp {
                margin-top: 6px;
                font-size: 11px;
                color: var(--surface-500);
                text-align: end;
            }
        }
    }

    /* Nearby obstacles; the terrain box shares the loading, error and attribution styles */
    .obstacles-info,
    .terrain-info {
        font-size: 12px;

        .obstacles-state {
            color: var(--surface-600);
            padding: 8px 0;
            text-align: center;

            em {
                margin-inline-end: 6px;
            }
        }

        .obstacles-error {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            color: var(--color-error-600);
            padding: 6px 8px;
            background: var(--color-error-50);
            border: 1px solid var(--color-error-300);
            border-radius: 4px;
        }

        .obstacles-list {
            display: flex;
            flex-direction: column;
            gap: 4px;
        }

        .obstacle-item {
            display: flex;
            align-items: baseline;
            gap: 8px;
        }

        .obstacle-distance {
            min-width: 48px;
            text-align: end;
            font-variant-numeric: tabular-nums;
        }

        .obstacle-detail {
            color: var(--surface-600);
        }

        .obstacles-attribution {
            margin-top: 8px;
            font-size: 11px;
            color: var(--surface-500);
            text-align: end;

            a {
                color: inherit;
                text-decoration: underline;
            }
        }
    }

    /* Terrain and line of sight */
    .terrain-info {
        font-size: 12px;

        .terrain-height-row {
            display: flex;
            align-items: center;
            gap: 6px;
            margin-bottom: 8px;

            label {
                margin-inline-end: auto;
            }
        }

        .terrain-body {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 12px;
        }

        .terrain-chart {
            width: 160px;
            height: 160px;
            flex-shrink: 0;
        }

        .terrain-visible {
            fill: var(--severity-good);
            fill-opacity: 0.35;
        }

        .terrain-blocked {
            fill: var(--severity-moderate);
            fill-opacity: 0.45;
        }

        .terrain-ring {
            fill: none;
            stroke: var(--surface-700);
            stroke-opacity: 0.5;
            stroke-width: 1;
            stroke-dasharray: 3 3;
        }

        .terrain-highest {
            fill: var(--severity-warning);
        }

        .terrain-launch {
            fill: var(--surface-950);
        }

        .terrain-compass {
            fill: var(--surface-700);
            font-size: 12px;
            font-weight: bold;
            text-anchor: middle;
        }

        .terrain-facts {
            flex: 1;
            min-width: 180px;
            display: flex;
            flex-direction: column;
            gap: 4px;
        }
    }

    /* Map */
    .preflight-map-box {
        .preflight-map-container {
            position: relative;
            padding: 0 !important;

            // stylelint-disable-next-line selector-pseudo-class-no-unknown
            &:fullscreen,
            &:-webkit-full-screen {
                .fullscreen-map-styles();
            }
        }

        .preflight-map {
            width: 100%;
            height: 400px;
        }

        .controls {
            position: absolute;
            top: 8px;
            inset-inline-end: 8px;
            display: flex;
            flex-direction: column;
            gap: 2px;
            z-index: 10;

            button {
                width: 28px;
                height: 28px;
                border: 1px solid var(--surface-500);
                background: var(--surface-100);
                color: var(--text);
                cursor: pointer;
                font-size: 12px;
                font-weight: bold;
                border-radius: 3px;

                &:hover {
                    background: var(--primary-500);
                    color: black;
                }

                &.active {
                    background: var(--primary-500);
                    color: black;
                }
            }
        }

        // Fullscreen styles (mixin)
        .fullscreen-map-styles() {
            width: 100vw !important;
            height: 100vh !important;
            background-color: var(--surface-100);
            .preflight-map {
                height: calc(100vh - var(--map-controls-bar-height, 33px)) !important;
                width: 100vw !important;
            }
            .controls {
                position: fixed;
                bottom: 0;
                inset-inline-start: 0;
                width: 100vw !important;
                z-index: 1000;
                flex-direction: row;
                top: auto;
                inset-inline-end: auto;
                justify-content: center;
                gap: 4px;
                padding: 4px;
                background: var(--surface-200);
            }
        }
    }

    /* Misc */
    .error-message {
        color: var(--error-500);
        padding: 8px;
        em {
            margin-inline-end: 4px;
        }
    }

    .no-data {
        color: var(--surface-600);
        text-align: center;
        padding: 20px;
        font-style: italic;
    }

    .loading-placeholder {
        text-align: center;
        padding: 20px;
        color: var(--surface-600);
    }

    .preflight-attribution {
        text-align: center;
        font-size: 10px;
        color: var(--surface-600);
        margin-top: 12px;
        padding: 4px;
    }
}
</style>
