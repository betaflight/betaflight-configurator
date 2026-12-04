<template>
    <div class="p-5 flex flex-col gap-5">
        <!-- Filter Sliders -->
        <UiBox type="neutral">
            <!-- Scale labels above sliders — aligned with the slider column -->
            <div class="flex items-center gap-3">
                <div class="shrink-0 invisible hidden sm:block" style="width: 40px"></div>
                <div class="min-w-32 shrink-0 hidden sm:block"></div>
                <span class="min-w-10 hidden sm:block"></span>
                <div class="flex-1 flex justify-between text-[10px] sm:text-xs text-dimmed">
                    <span class="whitespace-nowrap">{{ $t("pidTuningSliderHighFiltering") }}</span>
                    <span class="max-sm:hidden whitespace-nowrap">{{ $t("pidTuningSliderDefaultFiltering") }}</span>
                    <span class="whitespace-nowrap">{{ $t("pidTuningSliderLowFiltering") }}</span>
                </div>
                <div class="invisible hidden sm:block"><HelpIcon text="" /></div>
            </div>

            <!-- Gyro Filter Slider -->
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 py-1">
                <USwitch v-model="gyroSliderEnabled" size="sm" />
                <div
                    class="flex-1 sm:flex-none min-w-0 sm:min-w-32 text-xs"
                    v-html="$t('pidTuningGyroFilterSlider')"
                ></div>
                <span class="min-w-10 text-center text-sm font-semibold">{{ gyroFilterMultiplier.toFixed(2) }}</span>
                <div class="flex items-center gap-3 basis-full sm:basis-0 sm:flex-1">
                    <USlider
                        v-model="gyroFilterMultiplier"
                        :min="0.1"
                        :max="2.0"
                        :step="0.05"
                        :disabled="gyroSliderDisabled"
                        class="flex-1"
                    />
                    <HelpIcon :text="$t('pidTuningGyroFilterSliderHelp')" />
                </div>
            </div>

            <!-- DTerm Filter Slider -->
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 py-1">
                <USwitch v-model="dtermSliderEnabled" size="sm" />
                <div
                    class="flex-1 sm:flex-none min-w-0 sm:min-w-32 text-xs"
                    v-html="$t('pidTuningDTermFilterSlider')"
                ></div>
                <span class="min-w-10 text-center text-sm font-semibold">{{ dtermFilterMultiplier.toFixed(2) }}</span>
                <div class="flex items-center gap-3 basis-full sm:basis-0 sm:flex-1">
                    <USlider
                        v-model="dtermFilterMultiplier"
                        :min="0.1"
                        :max="2.0"
                        :step="0.05"
                        :disabled="dtermSliderDisabled"
                        class="flex-1"
                    />
                    <HelpIcon :text="$t('pidTuningDTermFilterSliderHelp')" />
                </div>
            </div>

            <!-- Danger Zone Warning -->
            <UiBox v-if="filterSlidersInDangerZone" type="error" highlight>
                <p v-html="$t('pidTuningSliderWarning')"></p>
            </UiBox>

            <!-- Non-expert mode range restriction note -->
            <UiBox v-if="!props.expertMode && (gyroSliderMode || dtermSliderMode)" type="warning" highlight>
                <p v-html="$t('pidTuningFilterSlidersNonExpertMode')"></p>
            </UiBox>

            <!-- Expert settings detected warning -->
            <UiBox v-if="showGyroExpertSettingsWarning || showDtermExpertSettingsWarning" type="warning" highlight>
                <p v-html="$t('pidTuningSlidersExpertSettingsDetectedNote')"></p>
            </UiBox>
        </UiBox>

        <!-- Two Column Layout -->
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <!-- LEFT COLUMN: Non-Profile Filter Settings -->
            <UiBox :title="$t('pidTuningNonProfileFilterSettings')" type="neutral" collapsible>
                <!-- Gyro Lowpass Filters Section -->
                <div class="flex items-center gap-2 font-semibold text-sm border-b border-default pb-1 mt-2">
                    <span>{{ $t("pidTuningGyroLowpassFiltersGroup") }}</span>
                    <HelpIcon :text="$t('pidTuningGyroLowpassFilterHelp')" />
                </div>

                <!-- Gyro Lowpass 1 -->
                <div class="flex flex-col gap-2">
                    <SettingRow :label="$t('pidTuningGyroLowpass')" :help="$t('pidTuningGyroLowpassHelp')">
                        <USwitch v-model="gyroLowpassEnabled" size="sm" />
                    </SettingRow>
                    <div v-if="gyroLowpassEnabled" class="flex flex-wrap items-end gap-3 pl-8">
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningGyroLowpassMode") }}</span>
                            <USelect v-model="gyroLowpassMode" :items="lowpassModeItems" class="w-28" />
                        </div>
                        <div v-if="gyroLowpassMode === 0" class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningStaticCutoffFrequency") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                :format-options="{ useGrouping: false }"
                                class="w-16"
                                v-model="gyro_lowpass_hz"
                                :step="1"
                                :min="1"
                                :max="1000"
                                :disabled="gyroInputsDisabled"
                            />
                        </div>
                        <div v-if="gyroLowpassMode === 1" class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningMinCutoffFrequency") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                :format-options="{ useGrouping: false }"
                                class="w-16"
                                v-model="gyro_lowpass_dyn_min_hz"
                                :step="1"
                                :min="1"
                                :max="1000"
                                :disabled="gyroInputsDisabled"
                            />
                        </div>
                        <div v-if="gyroLowpassMode === 1" class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningMaxCutoffFrequency") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                :format-options="{ useGrouping: false }"
                                class="w-16"
                                v-model="gyro_lowpass_dyn_max_hz"
                                :step="1"
                                :min="1"
                                :max="1000"
                                :disabled="gyroInputsDisabled"
                            />
                        </div>
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningLowpassFilterType") }}</span>
                            <USelect v-model="gyro_lowpass_type" :items="filterTypeItems" class="w-24" />
                        </div>
                    </div>
                </div>

                <!-- Gyro Lowpass 2 -->
                <div class="flex flex-col gap-2">
                    <SettingRow :label="$t('pidTuningGyroLowpass2')" :help="$t('pidTuningGyroLowpass2Help')">
                        <USwitch v-model="gyroLowpass2Enabled" size="sm" />
                    </SettingRow>
                    <div v-if="gyroLowpass2Enabled" class="flex flex-wrap items-end gap-3 pl-8">
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningStaticCutoffFrequency") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                :format-options="{ useGrouping: false }"
                                class="w-16"
                                v-model="gyro_lowpass2_hz"
                                :step="1"
                                :min="1"
                                :max="1000"
                                :disabled="gyroInputsDisabled"
                            />
                        </div>
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningLowpassFilterType") }}</span>
                            <USelect v-model="gyro_lowpass2_type" :items="filterTypeItems" class="w-24" />
                        </div>
                    </div>
                </div>

                <!-- Gyro Notch Filters Section -->
                <div class="flex items-center gap-2 font-semibold text-sm border-b border-default pb-1 mt-2">
                    <span>{{ $t("pidTuningGyroNotchFiltersGroup") }}</span>
                    <HelpIcon :text="$t('pidTuningNotchFilterHelp')" />
                </div>

                <!-- Gyro Notch Filter 1 -->
                <div class="flex flex-col gap-2">
                    <SettingRow :label="$t('pidTuningGyroNotchFilter')" :help="$t('pidTuningGyroNotchFilterHelp')">
                        <USwitch v-model="gyroNotch1Enabled" size="sm" />
                    </SettingRow>
                    <div v-if="gyroNotch1Enabled" class="flex flex-wrap items-end gap-3 pl-8">
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningCenterFrequency") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                :format-options="{ useGrouping: false }"
                                class="w-16"
                                v-model="gyro_notch_hz"
                                :step="1"
                                :min="1"
                                :max="16000"
                            />
                        </div>
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningCutoffFrequency") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                :format-options="{ useGrouping: false }"
                                class="w-16"
                                v-model="gyro_notch_cutoff"
                                :step="1"
                                :min="0"
                                :max="16000"
                            />
                        </div>
                    </div>
                </div>

                <!-- Gyro Notch Filter 2 -->
                <div class="flex flex-col gap-2">
                    <SettingRow :label="$t('pidTuningGyroNotchFilter2')" :help="$t('pidTuningGyroNotchFilter2Help')">
                        <USwitch v-model="gyroNotch2Enabled" size="sm" />
                    </SettingRow>
                    <div v-if="gyroNotch2Enabled" class="flex flex-wrap items-end gap-3 pl-8">
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningCenterFrequency") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                :format-options="{ useGrouping: false }"
                                class="w-16"
                                v-model="gyro_notch2_hz"
                                :step="1"
                                :min="1"
                                :max="16000"
                            />
                        </div>
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningCutoffFrequency") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                :format-options="{ useGrouping: false }"
                                class="w-16"
                                v-model="gyro_notch2_cutoff"
                                :step="1"
                                :min="0"
                                :max="16000"
                            />
                        </div>
                    </div>
                </div>

                <!-- RPM Filter Section -->
                <template v-if="dshotTelemetryEnabled">
                    <div class="flex items-center gap-2 font-semibold text-sm border-b border-default pb-1 mt-2">
                        <span>{{ $t("pidTuningRpmFilterGroup") }}</span>
                        <HelpIcon :text="$t('pidTuningRpmFilterHelp')" />
                    </div>

                    <div class="flex flex-col gap-2">
                        <SettingRow :label="$t('pidTuningRpmFilterGroup')" :help="$t('pidTuningRpmFilterHelp')">
                            <USwitch v-model="rpmFilterEnabled" size="sm" />
                        </SettingRow>
                        <div v-if="rpmFilterEnabled" class="flex flex-wrap items-end gap-3 pl-8">
                            <div class="flex flex-col gap-1">
                                <span class="text-xs text-dimmed">{{ $t("pidTuningRpmHarmonics") }}</span>
                                <UInputNumber
                                    size="xs"
                                    orientation="vertical"
                                    class="w-16"
                                    v-model="gyro_rpm_notch_harmonics"
                                    :step="1"
                                    :min="1"
                                    :max="3"
                                />
                            </div>
                            <div class="flex flex-col gap-1">
                                <span class="text-xs text-dimmed">{{ $t("pidTuningRpmMinHz") }}</span>
                                <UInputNumber
                                    size="xs"
                                    orientation="vertical"
                                    class="w-16"
                                    v-model="gyro_rpm_notch_min_hz"
                                    :step="1"
                                    :min="50"
                                    :max="200"
                                />
                            </div>
                        </div>
                        <div
                            v-if="rpmFilterEnabled && hasExtendedRpmFilter"
                            class="flex flex-wrap items-end gap-3 pl-8"
                        >
                            <div class="flex flex-col gap-1">
                                <div class="flex items-center gap-1">
                                    <span class="text-xs text-dimmed">{{ $t("pidTuningRpmQ") }}</span>
                                    <HelpIcon :text="$t('pidTuningRpmQHelp')" />
                                </div>
                                <UInputNumber
                                    size="xs"
                                    orientation="vertical"
                                    class="w-16"
                                    v-model="gyro_rpm_notch_q"
                                    :step="1"
                                    :min="250"
                                    :max="3000"
                                />
                            </div>
                            <div v-for="i in gyro_rpm_notch_harmonics" :key="i" class="flex flex-col gap-1">
                                <span class="text-xs text-dimmed">{{ $t("pidTuningRpmWeight", { index: i }) }}</span>
                                <UInputNumber
                                    size="xs"
                                    orientation="vertical"
                                    class="w-16"
                                    :model-value="gyro_rpm_notch_weights[i - 1]"
                                    @update:model-value="setRpmWeight(i - 1, $event)"
                                    :step="1"
                                    :min="0"
                                    :max="100"
                                />
                            </div>
                            <div class="flex flex-col gap-1">
                                <span class="text-xs text-dimmed">{{ $t("pidTuningRpmFadeRangeHz") }}</span>
                                <UInputNumber
                                    size="xs"
                                    orientation="vertical"
                                    class="w-16"
                                    v-model="gyro_rpm_notch_fade_range_hz"
                                    :step="1"
                                    :min="0"
                                    :max="1000"
                                />
                            </div>
                        </div>
                    </div>
                </template>

                <!-- Dynamic Notch Filter Section -->
                <div class="flex items-center gap-2 font-semibold text-sm border-b border-default pb-1 mt-2">
                    <span>{{ $t("pidTuningDynamicNotchFilterGroup") }}</span>
                    <HelpIcon :text="$t('pidTuningDynamicNotchFilterHelp')" />
                </div>

                <div class="flex flex-col gap-2">
                    <SettingRow
                        :label="$t('pidTuningDynamicNotchFilterGroup')"
                        :help="
                            dynNotchCustomStore.supported
                                ? $t('pidTuningDynamicNotchModeHelp')
                                : $t('pidTuningDynamicNotchFilterHelp')
                        "
                    >
                        <USelect
                            v-if="dynNotchCustomStore.supported"
                            v-model="dynNotchSelection"
                            :items="dynNotchModeItems"
                            class="w-40"
                        />
                        <USwitch v-else v-model="dynamicNotchEnabled" size="sm" />
                    </SettingRow>
                    <div v-if="showStandardDynNotch" class="flex flex-wrap items-end gap-3 pl-8">
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningDynamicNotchCount") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                class="w-16"
                                v-model="dyn_notch_count"
                                :step="1"
                                :min="1"
                                :max="5"
                            />
                        </div>
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningDynamicNotchQ") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                :format-options="{ useGrouping: false }"
                                class="w-16"
                                v-model="dyn_notch_q"
                                :step="1"
                                :min="1"
                                :max="1000"
                            />
                        </div>
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningDynamicNotchMinHz") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                class="w-16"
                                v-model="dyn_notch_min_hz"
                                :step="1"
                                :min="60"
                                :max="250"
                            />
                        </div>
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningDynamicNotchMaxHz") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                :format-options="{ useGrouping: false }"
                                class="w-16"
                                v-model="dyn_notch_max_hz"
                                :step="1"
                                :min="200"
                                :max="1000"
                            />
                        </div>
                    </div>

                    <!-- Coverage preview of the stock dynamic notch (same maths as Betaflight 2026.6.2) -->
                    <div v-if="showStandardDynNotch" class="flex flex-col gap-1 pl-8">
                        <span v-if="standardDynNotchLayout.belowMinLoop" class="text-xs text-warning">
                            {{ $t("pidTuningDynamicNotchOffBelowMinLoop") }}
                        </span>
                        <template v-else>
                            <span v-if="standardDynNotchLayout.active" class="text-xs text-dimmed">
                                {{
                                    $t("pidTuningDynamicNotchGroupPreview", {
                                        min: standardDynNotchLayout.coverageMinHz.toFixed(1),
                                        max: standardDynNotchLayout.coverageMaxHz.toFixed(1),
                                        firstBin: standardDynNotchLayout.startBin,
                                        lastBin: standardDynNotchLayout.endBin,
                                        firstCh: 1,
                                        lastCh: standardDynNotchLayout.count,
                                    })
                                }}
                            </span>
                            <span v-else class="text-xs text-error">{{
                                $t("pidTuningDynamicNotchStandardNoBins")
                            }}</span>
                            <div v-if="standardDynNotchWidth" class="flex items-center gap-1 text-xs text-dimmed">
                                <span>{{ standardDynNotchWidth }}</span>
                                <HelpIcon :text="$t('pidTuningDynamicNotchWidthHelp')" />
                            </div>
                            <span class="text-xs text-dimmed">
                                {{
                                    $t("pidTuningDynamicNotchLayout", {
                                        loop: standardDynNotchLayout.looprateHz,
                                        min: standardDynNotchLayout.minHz,
                                        max: standardDynNotchLayout.maxHz,
                                        res: standardDynNotchLayout.resolutionHz.toFixed(2),
                                        count: standardDynNotchLayout.count,
                                    })
                                }}
                            </span>
                            <details class="text-xs text-dimmed">
                                <summary class="cursor-pointer select-none">
                                    {{ $t("pidTuningDynamicNotchLegend") }}
                                </summary>
                                <ul class="list-disc pl-5 mt-1 flex flex-col gap-1">
                                    <li>{{ $t("pidTuningDynamicNotchLegendCoverage") }}</li>
                                    <li>{{ $t("pidTuningDynamicNotchLegendBinsStandard") }}</li>
                                    <li v-if="standardDynNotchLayout.binStepHz">
                                        {{
                                            $t("pidTuningDynamicNotchLegendBinStepStandard", {
                                                step: standardDynNotchLayout.binStepHz,
                                                res: standardDynNotchLayout.resolutionHz.toFixed(2),
                                                next: standardDynNotchLayout.nextResolutionHz.toFixed(2),
                                            })
                                        }}
                                    </li>
                                    <li>{{ $t("pidTuningDynamicNotchLegendQ") }}</li>
                                    <li>{{ $t("pidTuningDynamicNotchLegendDelay") }}</li>
                                    <li>{{ $t("pidTuningDynamicNotchLegendDebugStandard") }}</li>
                                </ul>
                            </details>
                        </template>
                    </div>

                    <!-- Custom Dynamic Notch firmware: groups with their own band, count and Q -->
                    <div v-if="dynNotchSelection === 'CUSTOM'" class="flex flex-col gap-3 pl-8">
                        <div
                            v-for="(group, index) in dynNotchCustomStore.groups"
                            :key="index"
                            class="flex flex-col gap-1"
                        >
                            <span class="text-sm font-semibold">
                                {{ $t("pidTuningDynamicNotchGroup", { n: index + 1 }) }}
                            </span>
                            <div class="flex flex-wrap items-end gap-3">
                                <div class="flex flex-col gap-1">
                                    <span class="text-xs text-dimmed">{{ $t("pidTuningDynamicNotchCount") }}</span>
                                    <UInputNumber
                                        size="xs"
                                        orientation="vertical"
                                        class="w-16"
                                        v-model="group.count"
                                        :step="1"
                                        :min="DYN_NOTCH_GROUP_LIMITS.count.min"
                                        :max="DYN_NOTCH_GROUP_LIMITS.count.max"
                                    />
                                </div>
                                <div class="flex flex-col gap-1">
                                    <span class="text-xs text-dimmed">{{ $t("pidTuningDynamicNotchQ") }}</span>
                                    <UInputNumber
                                        size="xs"
                                        orientation="vertical"
                                        :format-options="{ useGrouping: false }"
                                        class="w-16"
                                        v-model="group.q"
                                        :step="1"
                                        :min="DYN_NOTCH_GROUP_LIMITS.q.min"
                                        :max="DYN_NOTCH_GROUP_LIMITS.q.max"
                                    />
                                </div>
                                <div class="flex flex-col gap-1">
                                    <span class="text-xs text-dimmed">{{ $t("pidTuningDynamicNotchMinHz") }}</span>
                                    <UInputNumber
                                        size="xs"
                                        orientation="vertical"
                                        :format-options="{ useGrouping: false }"
                                        class="w-16"
                                        v-model="group.min_hz"
                                        :step="1"
                                        :min="DYN_NOTCH_GROUP_LIMITS.hz.min"
                                        :max="DYN_NOTCH_GROUP_LIMITS.hz.max"
                                    />
                                </div>
                                <div class="flex flex-col gap-1">
                                    <span class="text-xs text-dimmed">{{ $t("pidTuningDynamicNotchMaxHz") }}</span>
                                    <UInputNumber
                                        size="xs"
                                        orientation="vertical"
                                        :format-options="{ useGrouping: false }"
                                        class="w-16"
                                        v-model="group.max_hz"
                                        :step="1"
                                        :min="DYN_NOTCH_GROUP_LIMITS.hz.min"
                                        :max="DYN_NOTCH_GROUP_LIMITS.hz.max"
                                    />
                                </div>
                            </div>
                            <span class="text-xs text-dimmed">{{ dynNotchGroupPreview(index) }}</span>
                            <div v-if="dynNotchGroupWidth(index)" class="flex items-center gap-1 text-xs text-dimmed">
                                <span>{{ dynNotchGroupWidth(index) }}</span>
                                <HelpIcon :text="$t('pidTuningDynamicNotchWidthHelp')" />
                            </div>
                            <span
                                v-for="problem in dynNotchGroupProblems(index)"
                                :key="problem"
                                class="text-xs text-error"
                            >
                                {{ problem }}
                            </span>
                        </div>
                        <span v-if="dynNotchLayout.belowMinLoop" class="text-xs text-warning">
                            {{ $t("pidTuningDynamicNotchBelowMinLoop") }}
                        </span>
                        <span v-else-if="dynNotchLayout.active" class="text-xs text-dimmed">
                            {{
                                $t("pidTuningDynamicNotchLayout", {
                                    loop: dynNotchLayout.looprateHz,
                                    min: dynNotchLayout.minHz,
                                    max: dynNotchLayout.maxHz,
                                    res: dynNotchLayout.resolutionHz.toFixed(2),
                                    count: dynNotchLayout.count,
                                })
                            }}
                        </span>
                        <span v-else class="text-xs text-error">{{ $t("pidTuningDynamicNotchProblemNoGroup") }}</span>
                        <details class="text-xs text-dimmed">
                            <summary class="cursor-pointer select-none">
                                {{ $t("pidTuningDynamicNotchLegend") }}
                            </summary>
                            <ul class="list-disc pl-5 mt-1 flex flex-col gap-1">
                                <li>{{ $t("pidTuningDynamicNotchLegendGroups") }}</li>
                                <li>{{ $t("pidTuningDynamicNotchLegendBorder") }}</li>
                                <li>{{ $t("pidTuningDynamicNotchLegendCoverage") }}</li>
                                <li>{{ $t("pidTuningDynamicNotchLegendBins") }}</li>
                                <li v-if="dynNotchLayout.active && dynNotchLayout.binStepHz">
                                    {{
                                        $t("pidTuningDynamicNotchLegendBinStep", {
                                            step: dynNotchLayout.binStepHz,
                                            res: dynNotchLayout.resolutionHz.toFixed(2),
                                            next: dynNotchLayout.nextResolutionHz.toFixed(2),
                                        })
                                    }}
                                </li>
                                <li>{{ $t("pidTuningDynamicNotchLegendQ") }}</li>
                                <li>{{ $t("pidTuningDynamicNotchLegendDelay") }}</li>
                                <li>{{ $t("pidTuningDynamicNotchLegendDebug") }}</li>
                                <li>{{ $t("pidTuningDynamicNotchLegendSave") }}</li>
                            </ul>
                        </details>
                        <span v-if="dynNotchCustomStore.blocksSave" class="text-xs text-error font-semibold">
                            {{ $t("pidTuningDynamicNotchSaveBlocked") }}
                        </span>
                    </div>
                </div>
            </UiBox>

            <!-- RIGHT COLUMN: Profile-dependent Filter Settings -->
            <UiBox :title="$t('pidTuningFilterSettings')" type="neutral" collapsible>
                <!-- D-Term Lowpass Filters Section -->
                <div class="flex items-center gap-2 font-semibold text-sm border-b border-default pb-1 mt-2">
                    <span>{{ $t("pidTuningDTermLowpassFiltersGroup") }}</span>
                    <HelpIcon :text="$t('pidTuningDTermLowpassFilterHelp')" />
                </div>

                <!-- DTerm Lowpass 1 -->
                <div class="flex flex-col gap-2">
                    <SettingRow :label="$t('pidTuningDTermLowpass')" :help="$t('pidTuningDTermLowpassHelp')">
                        <USwitch v-model="dtermLowpassEnabled" size="sm" />
                    </SettingRow>
                    <div v-if="dtermLowpassEnabled" class="flex flex-wrap items-end gap-3 pl-8">
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningGyroLowpassMode") }}</span>
                            <USelect v-model="dtermLowpassMode" :items="lowpassModeItems" class="w-28" />
                        </div>
                        <div v-if="dtermLowpassMode === 0" class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningStaticCutoffFrequency") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                :format-options="{ useGrouping: false }"
                                class="w-16"
                                v-model="dterm_lowpass_hz"
                                :step="1"
                                :min="1"
                                :max="1000"
                                :disabled="dtermInputsDisabled"
                            />
                        </div>
                        <div v-if="dtermLowpassMode === 1" class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningMinCutoffFrequency") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                :format-options="{ useGrouping: false }"
                                class="w-16"
                                v-model="dterm_lowpass_dyn_min_hz"
                                :step="1"
                                :min="1"
                                :max="1000"
                                :disabled="dtermInputsDisabled"
                            />
                        </div>
                        <div v-if="dtermLowpassMode === 1" class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningMaxCutoffFrequency") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                :format-options="{ useGrouping: false }"
                                class="w-16"
                                v-model="dterm_lowpass_dyn_max_hz"
                                :step="1"
                                :min="1"
                                :max="1000"
                                :disabled="dtermInputsDisabled"
                            />
                        </div>
                        <div v-if="dtermLowpassMode === 1" class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningDTermLowpassDynExpo") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                class="w-16"
                                v-model="dyn_lpf_curve_expo"
                                :step="1"
                                :min="0"
                                :max="10"
                            />
                        </div>
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningLowpassFilterType") }}</span>
                            <USelect v-model="dterm_lowpass_type" :items="filterTypeItems" class="w-24" />
                        </div>
                    </div>
                </div>

                <!-- DTerm Lowpass 2 -->
                <div class="flex flex-col gap-2">
                    <SettingRow :label="$t('pidTuningDTermLowpass2')" :help="$t('pidTuningDTermLowpass2Help')">
                        <USwitch v-model="dtermLowpass2Enabled" size="sm" />
                    </SettingRow>
                    <div v-if="dtermLowpass2Enabled" class="flex flex-wrap items-end gap-3 pl-8">
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningStaticCutoffFrequency") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                :format-options="{ useGrouping: false }"
                                class="w-16"
                                v-model="dterm_lowpass2_hz"
                                :step="1"
                                :min="1"
                                :max="1000"
                                :disabled="dtermInputsDisabled"
                            />
                        </div>
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningLowpassFilterType") }}</span>
                            <USelect v-model="dterm_lowpass2_type" :items="filterTypeItems" class="w-24" />
                        </div>
                    </div>
                </div>

                <!-- D-Term Notch Filter Section -->
                <div class="flex items-center gap-2 font-semibold text-sm border-b border-default pb-1 mt-2">
                    <span>{{ $t("pidTuningDTermNotchFiltersGroup") }}</span>
                    <HelpIcon :text="$t('pidTuningDTermNotchFiltersGroupHelp')" />
                </div>

                <div class="flex flex-col gap-2">
                    <SettingRow
                        :label="$t('pidTuningDTermNotchFiltersGroup')"
                        :help="$t('pidTuningDTermNotchFiltersGroupHelp')"
                    >
                        <USwitch v-model="dtermNotchEnabled" size="sm" />
                    </SettingRow>
                    <div v-if="dtermNotchEnabled" class="flex flex-wrap items-end gap-3 pl-8">
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningCenterFrequency") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                :format-options="{ useGrouping: false }"
                                class="w-16"
                                v-model="dterm_notch_hz"
                                :step="1"
                                :min="1"
                                :max="16000"
                            />
                        </div>
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningCutoffFrequency") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                :format-options="{ useGrouping: false }"
                                class="w-16"
                                v-model="dterm_notch_cutoff"
                                :step="1"
                                :min="0"
                                :max="16000"
                            />
                        </div>
                    </div>
                </div>

                <!-- Yaw Lowpass Filter Section -->
                <div class="flex items-center gap-2 font-semibold text-sm border-b border-default pb-1 mt-2">
                    <span>{{ $t("pidTuningYawLowpassFiltersGroup") }}</span>
                    <HelpIcon :text="$t('pidTuningYawLowpassFiltersGroupHelp')" />
                </div>

                <div class="flex flex-col gap-2">
                    <SettingRow
                        :label="$t('pidTuningYawLowpassFiltersGroup')"
                        :help="$t('pidTuningYawLowpassFiltersGroupHelp')"
                    >
                        <USwitch v-model="yawLowpassEnabled" size="sm" />
                    </SettingRow>
                    <div v-if="yawLowpassEnabled" class="flex flex-wrap items-end gap-3 pl-8">
                        <div class="flex flex-col gap-1">
                            <span class="text-xs text-dimmed">{{ $t("pidTuningStaticCutoffFrequency") }}</span>
                            <UInputNumber
                                size="xs"
                                orientation="vertical"
                                class="w-16"
                                v-model="yaw_lowpass_hz"
                                :step="1"
                                :min="1"
                                :max="500"
                            />
                        </div>
                    </div>
                </div>
            </UiBox>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useTranslation } from "i18next-vue";
import { useFlightControllerStore } from "@/stores/fc";
import { usePidTuningStore } from "@/stores/pidTuning";
import {
    NON_EXPERT_SLIDER_MIN_GYRO,
    NON_EXPERT_SLIDER_MAX_GYRO,
    NON_EXPERT_SLIDER_MIN_DTERM,
    NON_EXPERT_SLIDER_MAX_DTERM,
    calculateNewGyroFilters,
    calculateNewDTermFilters,
} from "@/composables/useTuningSliders";
import semver from "semver";
import { API_VERSION_1_48 } from "@/js/data_storage";
import UiBox from "@/components/elements/UiBox.vue";
import HelpIcon from "@/components/elements/HelpIcon.vue";
import SettingRow from "@/components/elements/SettingRow.vue";
import { useDynNotchCustomStore } from "@/stores/dynNotchCustom";
import {
    DYN_NOTCH_GROUP_FLAGS,
    DYN_NOTCH_GROUP_LIMITS,
    computeStandardDynNotchLayout,
    notchWidthHz,
} from "@/js/dynNotchCustom";

const { t } = useTranslation();
const fcStore = useFlightControllerStore();
const pidTuningStore = usePidTuningStore();

const props = defineProps({
    expertMode: {
        type: Boolean,
        default: true,
    },
});

// USelect item arrays
const lowpassModeItems = computed(() => [
    { value: 0, label: t("pidTuningLowpassStatic") },
    { value: 1, label: t("pidTuningLowpassDynamic") },
]);

const filterTypeItems = [
    { value: 0, label: "PT1" },
    { value: 1, label: "BIQUAD" },
    { value: 2, label: "PT2" },
    { value: 3, label: "PT3" },
];

// Store previous non-zero values AND mode to restore when re-enabling filters
const previousValues = ref({
    gyroLowpassHz: 100,
    gyroLowpassDynMin: 200,
    gyroLowpassDynMax: 500,
    lastGyroLowpassMode: 1, // 0 = static, 1 = dynamic
    gyroLowpass2Hz: 250,
    gyroNotch1Hz: 400,
    gyroNotch1Cutoff: 300,
    gyroNotch2Hz: 400,
    gyroNotch2Cutoff: 300,
    rpmFilterHarmonics: 1,
    dtermLowpassHz: 100,
    dtermLowpassDynMin: 100,
    dtermLowpassDynMax: 250,
    lastDtermLowpassMode: 1, // 0 = static, 1 = dynamic
    dtermLowpass2Hz: 250,
    dtermNotchHz: 260,
    dtermNotchCutoff: 160,
    dynNotchCount: 3, // Default dynamic notch count
    lastDynNotchMode: 1, // Track if dynamic notch was enabled
    yawLowpassHz: 100,
});

// Slider Modes (ON/OFF toggles for gyro and dterm sliders)
// Uses the MSP-backed fields slider_gyro_filter / slider_dterm_filter (see fc.js, MSPHelper.js)
const gyroSliderMode = computed({
    get: () => fcStore.tuningSliders.slider_gyro_filter ?? 1,
    set: (value) => (fcStore.tuningSliders.slider_gyro_filter = value),
});

const dtermSliderMode = computed({
    get: () => fcStore.tuningSliders.slider_dterm_filter ?? 1,
    set: (value) => (fcStore.tuningSliders.slider_dterm_filter = value),
});

// Boolean wrappers for USwitch binding.
// Turning a slider ON recalculates the cutoffs from the current multiplier right away,
// so the (now read-only) inputs show what will be saved — matching the PID slider mode.
// Turning it OFF restores the manual cutoffs it replaced (kept by the PID tuning store).
const gyroSliderEnabled = computed({
    get: () => gyroSliderMode.value === 1,
    set: (value) => {
        gyroSliderMode.value = value ? 1 : 0;
        if (value) {
            pidTuningStore.rememberManualFilterCutoffs("gyro");
            calculateNewGyroFilters(gyroFilterMultiplier.value).catch((error) => {
                console.error("Failed to calculate simplified gyro filters:", error);
            });
        } else {
            pidTuningStore.restoreManualFilterCutoffs("gyro");
        }
    },
});

const dtermSliderEnabled = computed({
    get: () => dtermSliderMode.value === 1,
    set: (value) => {
        dtermSliderMode.value = value ? 1 : 0;
        if (value) {
            pidTuningStore.rememberManualFilterCutoffs("dterm");
            calculateNewDTermFilters(dtermFilterMultiplier.value).catch((error) => {
                console.error("Failed to calculate simplified dterm filters:", error);
            });
        } else {
            pidTuningStore.restoreManualFilterCutoffs("dterm");
        }
    },
});

// Filter Sliders
// Local refs for slider positions — decoupled from FC state so MSP responses
// writing back to fcStore.tuningSliders don't cause the slider to bounce.
const gyroFilterMultiplier = ref((fcStore.tuningSliders.slider_gyro_filter_multiplier || 100) / 100);
const dtermFilterMultiplier = ref((fcStore.tuningSliders.slider_dterm_filter_multiplier || 100) / 100);

// Guard flag — prevents watchers from firing MSP calls during programmatic updates
// (matches isUserInteracting pattern in PidSubTab.vue)
let isUpdatingSliders = false;

// Check if filter sliders are in danger zone (too little filtering)
const filterSlidersInDangerZone = computed(() => {
    const WARNING_FILTER_GYRO_LOW_GAIN = 0.45;
    const WARNING_FILTER_GYRO_HIGH_GAIN = 1.55;
    const WARNING_FILTER_DTERM_LOW_GAIN = 0.75;
    const WARNING_FILTER_DTERM_HIGH_GAIN = 1.25;

    return (
        gyroFilterMultiplier.value >= WARNING_FILTER_GYRO_HIGH_GAIN ||
        gyroFilterMultiplier.value <= WARNING_FILTER_GYRO_LOW_GAIN ||
        dtermFilterMultiplier.value >= WARNING_FILTER_DTERM_HIGH_GAIN ||
        dtermFilterMultiplier.value <= WARNING_FILTER_DTERM_LOW_GAIN
    );
});

// Gyro slider outside expert mode range — matches original updateExpertModeFilterSlidersDisplay()
const gyroSliderOutsideExpertRange = computed(() => {
    const multInt = Math.round(gyroFilterMultiplier.value * 100);
    return (multInt < NON_EXPERT_SLIDER_MIN_GYRO || multInt > NON_EXPERT_SLIDER_MAX_GYRO) && !props.expertMode;
});

const dtermSliderOutsideExpertRange = computed(() => {
    const multInt = Math.round(dtermFilterMultiplier.value * 100);
    return (multInt < NON_EXPERT_SLIDER_MIN_DTERM || multInt > NON_EXPERT_SLIDER_MAX_DTERM) && !props.expertMode;
});

// Gyro lowpass all-disabled check
const gyroLowPassAllDisabled = computed(
    () =>
        fcStore.filterConfig.gyro_lowpass_dyn_min_hz === 0 &&
        fcStore.filterConfig.gyro_lowpass_hz === 0 &&
        fcStore.filterConfig.gyro_lowpass2_hz === 0,
);
const dtermLowPassAllDisabled = computed(
    () =>
        fcStore.filterConfig.dterm_lowpass_dyn_min_hz === 0 &&
        fcStore.filterConfig.dterm_lowpass_hz === 0 &&
        fcStore.filterConfig.dterm_lowpass2_hz === 0,
);

// Filter slider disabled states — matches original updateGyroFilterSliderDisplay / updateDTermFilterSliderDisplay
const gyroSliderDisabled = computed(
    () => !gyroSliderMode.value || gyroSliderOutsideExpertRange.value || gyroLowPassAllDisabled.value,
);
const dtermSliderDisabled = computed(
    () => !dtermSliderMode.value || dtermSliderOutsideExpertRange.value || dtermLowPassAllDisabled.value,
);

// Disable filter frequency inputs when respective slider mode is ON
// Matches original: gyroLowpassFrequency.prop("disabled", this.sliderGyroFilter)
const gyroInputsDisabled = computed(() => gyroSliderMode.value === 1);
const dtermInputsDisabled = computed(() => dtermSliderMode.value === 1);

// Show expert settings detected note
const showGyroExpertSettingsWarning = computed(() => gyroSliderOutsideExpertRange.value);
const showDtermExpertSettingsWarning = computed(() => dtermSliderOutsideExpertRange.value);

// Gyro Lowpass Mode (0 = static, 1 = dynamic)
const gyroLowpassMode = computed({
    get: () => (fcStore.filterConfig.gyro_lowpass_dyn_min_hz === 0 ? 0 : 1),
    set: (value) => {
        if (value === 1) {
            // Switch to dynamic - cache static value first
            if (fcStore.filterConfig.gyro_lowpass_hz > 0) {
                previousValues.value.gyroLowpassHz = fcStore.filterConfig.gyro_lowpass_hz;
            }
            fcStore.filterConfig.gyro_lowpass_hz = 0;
            // Restore or initialize dynamic values
            if (fcStore.filterConfig.gyro_lowpass_dyn_min_hz === 0) {
                fcStore.filterConfig.gyro_lowpass_dyn_min_hz = previousValues.value.gyroLowpassDynMin || 200;
                fcStore.filterConfig.gyro_lowpass_dyn_max_hz = previousValues.value.gyroLowpassDynMax || 500;
            }
        } else {
            // Switch to static - cache dynamic values first
            if (fcStore.filterConfig.gyro_lowpass_dyn_min_hz > 0) {
                previousValues.value.gyroLowpassDynMin = fcStore.filterConfig.gyro_lowpass_dyn_min_hz;
                previousValues.value.gyroLowpassDynMax = fcStore.filterConfig.gyro_lowpass_dyn_max_hz;
            }
            fcStore.filterConfig.gyro_lowpass_dyn_min_hz = 0;
            fcStore.filterConfig.gyro_lowpass_dyn_max_hz = 0;
            // Restore or initialize static value
            if (fcStore.filterConfig.gyro_lowpass_hz === 0) {
                fcStore.filterConfig.gyro_lowpass_hz = previousValues.value.gyroLowpassHz || 100;
            }
        }
    },
});

// D-term Lowpass Mode (0 = static, 1 = dynamic)
const dtermLowpassMode = computed({
    get: () => (fcStore.filterConfig.dterm_lowpass_dyn_min_hz === 0 ? 0 : 1),
    set: (value) => {
        if (value === 1) {
            // Switch to dynamic - cache static value first
            if (fcStore.filterConfig.dterm_lowpass_hz > 0) {
                previousValues.value.dtermLowpassHz = fcStore.filterConfig.dterm_lowpass_hz;
            }
            fcStore.filterConfig.dterm_lowpass_hz = 0;
            // Restore or initialize dynamic values
            if (fcStore.filterConfig.dterm_lowpass_dyn_min_hz === 0) {
                fcStore.filterConfig.dterm_lowpass_dyn_min_hz = previousValues.value.dtermLowpassDynMin || 100;
                fcStore.filterConfig.dterm_lowpass_dyn_max_hz = previousValues.value.dtermLowpassDynMax || 250;
            }
        } else {
            // Switch to static - cache dynamic values first
            if (fcStore.filterConfig.dterm_lowpass_dyn_min_hz > 0) {
                previousValues.value.dtermLowpassDynMin = fcStore.filterConfig.dterm_lowpass_dyn_min_hz;
                previousValues.value.dtermLowpassDynMax = fcStore.filterConfig.dterm_lowpass_dyn_max_hz;
            }
            fcStore.filterConfig.dterm_lowpass_dyn_min_hz = 0;
            fcStore.filterConfig.dterm_lowpass_dyn_max_hz = 0;
            // Restore or initialize static value
            if (fcStore.filterConfig.dterm_lowpass_hz === 0) {
                fcStore.filterConfig.dterm_lowpass_hz = previousValues.value.dtermLowpassHz || 100;
            }
        }
    },
});

// Gyro Lowpass
const gyroLowpassEnabled = computed({
    get: () => fcStore.filterConfig.gyro_lowpass_hz !== 0 || fcStore.filterConfig.gyro_lowpass_dyn_min_hz !== 0,
    set: (value) => {
        if (value) {
            // Re-enabling: restore based on explicitly saved mode
            if (previousValues.value.lastGyroLowpassMode === 1) {
                // Restore dynamic mode
                fcStore.filterConfig.gyro_lowpass_dyn_min_hz = previousValues.value.gyroLowpassDynMin;
                fcStore.filterConfig.gyro_lowpass_dyn_max_hz = previousValues.value.gyroLowpassDynMax;
                fcStore.filterConfig.gyro_lowpass_hz = 0;
            } else {
                // Restore static mode
                fcStore.filterConfig.gyro_lowpass_hz = previousValues.value.gyroLowpassHz;
                fcStore.filterConfig.gyro_lowpass_dyn_min_hz = 0;
                fcStore.filterConfig.gyro_lowpass_dyn_max_hz = 0;
            }
        } else {
            // Disabling: save current mode and values explicitly
            if (fcStore.filterConfig.gyro_lowpass_dyn_min_hz > 0) {
                previousValues.value.lastGyroLowpassMode = 1; // Was dynamic
                previousValues.value.gyroLowpassDynMin = fcStore.filterConfig.gyro_lowpass_dyn_min_hz;
                previousValues.value.gyroLowpassDynMax = fcStore.filterConfig.gyro_lowpass_dyn_max_hz;
            } else if (fcStore.filterConfig.gyro_lowpass_hz > 0) {
                previousValues.value.lastGyroLowpassMode = 0; // Was static
                previousValues.value.gyroLowpassHz = fcStore.filterConfig.gyro_lowpass_hz;
            }
            fcStore.filterConfig.gyro_lowpass_hz = 0;
            fcStore.filterConfig.gyro_lowpass_dyn_min_hz = 0;
            fcStore.filterConfig.gyro_lowpass_dyn_max_hz = 0;
        }
    },
});

const gyro_lowpass_hz = computed({
    get: () => fcStore.filterConfig.gyro_lowpass_hz ?? 0,
    set: (value) => (fcStore.filterConfig.gyro_lowpass_hz = value),
});

const gyro_lowpass_type = computed({
    get: () => fcStore.filterConfig.gyro_lowpass_type ?? 0,
    set: (value) => (fcStore.filterConfig.gyro_lowpass_type = value),
});

const gyro_lowpass_dyn_min_hz = computed({
    get: () => fcStore.filterConfig.gyro_lowpass_dyn_min_hz ?? 0,
    set: (value) => (fcStore.filterConfig.gyro_lowpass_dyn_min_hz = value),
});

const gyro_lowpass_dyn_max_hz = computed({
    get: () => fcStore.filterConfig.gyro_lowpass_dyn_max_hz ?? 0,
    set: (value) => (fcStore.filterConfig.gyro_lowpass_dyn_max_hz = value),
});

// Gyro Lowpass 2
const gyroLowpass2Enabled = computed({
    get: () => fcStore.filterConfig.gyro_lowpass2_hz !== 0,
    set: (value) => {
        if (value) {
            // Re-enabling: restore previous value or use default
            fcStore.filterConfig.gyro_lowpass2_hz = previousValues.value.gyroLowpass2Hz;
        } else {
            // Disabling: save current value before setting to 0
            if (fcStore.filterConfig.gyro_lowpass2_hz > 0) {
                previousValues.value.gyroLowpass2Hz = fcStore.filterConfig.gyro_lowpass2_hz;
            }
            fcStore.filterConfig.gyro_lowpass2_hz = 0;
        }
    },
});

const gyro_lowpass2_hz = computed({
    get: () => fcStore.filterConfig.gyro_lowpass2_hz ?? 0,
    set: (value) => (fcStore.filterConfig.gyro_lowpass2_hz = value),
});

const gyro_lowpass2_type = computed({
    get: () => fcStore.filterConfig.gyro_lowpass2_type ?? 0,
    set: (value) => (fcStore.filterConfig.gyro_lowpass2_type = value),
});

// Gyro Notch Filters
const gyroNotch1Enabled = computed({
    get: () => fcStore.filterConfig.gyro_notch_hz !== 0,
    set: (value) => {
        if (value) {
            // Re-enabling: restore previous values or use defaults
            fcStore.filterConfig.gyro_notch_hz = previousValues.value.gyroNotch1Hz;
            fcStore.filterConfig.gyro_notch_cutoff = previousValues.value.gyroNotch1Cutoff;
        } else {
            // Disabling: save current values before setting to 0
            if (fcStore.filterConfig.gyro_notch_hz > 0) {
                previousValues.value.gyroNotch1Hz = fcStore.filterConfig.gyro_notch_hz;
            }
            if (fcStore.filterConfig.gyro_notch_cutoff > 0) {
                previousValues.value.gyroNotch1Cutoff = fcStore.filterConfig.gyro_notch_cutoff;
            }
            fcStore.filterConfig.gyro_notch_hz = 0;
            fcStore.filterConfig.gyro_notch_cutoff = 0;
        }
    },
});

const gyro_notch_hz = computed({
    get: () => fcStore.filterConfig.gyro_notch_hz ?? 0,
    set: (value) => (fcStore.filterConfig.gyro_notch_hz = value),
});

const gyro_notch_cutoff = computed({
    get: () => fcStore.filterConfig.gyro_notch_cutoff ?? 0,
    set: (value) => (fcStore.filterConfig.gyro_notch_cutoff = value),
});

const gyroNotch2Enabled = computed({
    get: () => fcStore.filterConfig.gyro_notch2_hz !== 0,
    set: (value) => {
        if (value) {
            // Re-enabling: restore previous values or use defaults
            fcStore.filterConfig.gyro_notch2_hz = previousValues.value.gyroNotch2Hz;
            fcStore.filterConfig.gyro_notch2_cutoff = previousValues.value.gyroNotch2Cutoff;
        } else {
            // Disabling: save current values before setting to 0
            if (fcStore.filterConfig.gyro_notch2_hz > 0) {
                previousValues.value.gyroNotch2Hz = fcStore.filterConfig.gyro_notch2_hz;
            }
            if (fcStore.filterConfig.gyro_notch2_cutoff > 0) {
                previousValues.value.gyroNotch2Cutoff = fcStore.filterConfig.gyro_notch2_cutoff;
            }
            fcStore.filterConfig.gyro_notch2_hz = 0;
            fcStore.filterConfig.gyro_notch2_cutoff = 0;
        }
    },
});

const gyro_notch2_hz = computed({
    get: () => fcStore.filterConfig.gyro_notch2_hz ?? 0,
    set: (value) => (fcStore.filterConfig.gyro_notch2_hz = value),
});

const gyro_notch2_cutoff = computed({
    get: () => fcStore.filterConfig.gyro_notch2_cutoff ?? 0,
    set: (value) => (fcStore.filterConfig.gyro_notch2_cutoff = value),
});

// RPM Filter
const hasExtendedRpmFilter = computed(() => semver.gte(fcStore.config.apiVersion, API_VERSION_1_48));
const dshotTelemetryEnabled = computed(() => fcStore.motorConfig.use_dshot_telemetry ?? false);

const rpmFilterEnabled = computed({
    get: () => fcStore.filterConfig.gyro_rpm_notch_harmonics !== 0,
    set: (value) => {
        if (value) {
            // Re-enabling: restore previous harmonics value
            fcStore.filterConfig.gyro_rpm_notch_harmonics = previousValues.value.rpmFilterHarmonics;
        } else {
            // Disabling: save current harmonics value
            if (fcStore.filterConfig.gyro_rpm_notch_harmonics > 0) {
                previousValues.value.rpmFilterHarmonics = fcStore.filterConfig.gyro_rpm_notch_harmonics;
            }
            fcStore.filterConfig.gyro_rpm_notch_harmonics = 0;
        }
    },
});

const gyro_rpm_notch_harmonics = computed({
    get: () => fcStore.filterConfig.gyro_rpm_notch_harmonics ?? 0,
    set: (value) => (fcStore.filterConfig.gyro_rpm_notch_harmonics = value),
});

const gyro_rpm_notch_min_hz = computed({
    get: () => fcStore.filterConfig.gyro_rpm_notch_min_hz || 100,
    set: (value) => (fcStore.filterConfig.gyro_rpm_notch_min_hz = value),
});

const gyro_rpm_notch_fade_range_hz = computed({
    get: () => fcStore.filterConfig.gyro_rpm_notch_fade_range_hz ?? 0,
    set: (value) => (fcStore.filterConfig.gyro_rpm_notch_fade_range_hz = value),
});

const gyro_rpm_notch_q = computed({
    get: () => fcStore.filterConfig.gyro_rpm_notch_q ?? 0,
    set: (value) => (fcStore.filterConfig.gyro_rpm_notch_q = value),
});

const gyro_rpm_notch_weights = computed(() => fcStore.filterConfig.gyro_rpm_notch_weights ?? [0, 0, 0]);

// A cleared input emits null; keep the last weight rather than send an empty one.
function setRpmWeight(index: number, value: number | null) {
    if (value === null) {
        return;
    }
    fcStore.filterConfig.gyro_rpm_notch_weights[index] = value;
}

// Dynamic Notch Filter
const dynamicNotchEnabled = computed({
    get: () => fcStore.filterConfig.dyn_notch_count !== 0,
    set: (value) => {
        if (value) {
            // Re-enabling: restore previous notch count
            fcStore.filterConfig.dyn_notch_count = previousValues.value.dynNotchCount;
        } else {
            // Disabling: save current notch count
            if (fcStore.filterConfig.dyn_notch_count > 0) {
                previousValues.value.dynNotchCount = fcStore.filterConfig.dyn_notch_count;
            }
            fcStore.filterConfig.dyn_notch_count = 0;
        }
    },
});

// Firmware with dynamic notch CUSTOM mode: one selector for Off / Standard / Custom.
// Off = Standard with 0 notches, as the switch does; Custom leaves the STANDARD fields as they are.
const dynNotchCustomStore = useDynNotchCustomStore();

const dynNotchModeItems = computed(() => [
    { value: "OFF", label: t("pidTuningDynamicNotchModeOff") },
    { value: "STANDARD", label: t("pidTuningDynamicNotchModeStandard") },
    { value: "CUSTOM", label: t("pidTuningDynamicNotchModeCustom") },
]);

type DynNotchSelection = "OFF" | "STANDARD" | "CUSTOM";

const dynNotchSelection = computed<DynNotchSelection>({
    get: () => {
        if (dynNotchCustomStore.supported && dynNotchCustomStore.mode === "CUSTOM") {
            return "CUSTOM";
        }
        return dynamicNotchEnabled.value ? "STANDARD" : "OFF";
    },
    set: (value: DynNotchSelection) => {
        if (value === "CUSTOM") {
            dynNotchCustomStore.mode = "CUSTOM";
            return;
        }
        dynNotchCustomStore.mode = "STANDARD";
        dynamicNotchEnabled.value = value === "STANDARD";
    },
});

const showStandardDynNotch = computed(() =>
    dynNotchCustomStore.supported ? dynNotchSelection.value === "STANDARD" : dynamicNotchEnabled.value,
);

const dynNotchLayout = computed(() => dynNotchCustomStore.layout);

// also valid on a firmware without CUSTOM mode
const standardDynNotchLayout = computed(() =>
    computeStandardDynNotchLayout({
        sampleRateHz: fcStore.config.sampleRateHz,
        pidDenom: fcStore.pidAdvancedConfig.pid_process_denom,
        minHz: fcStore.filterConfig.dyn_notch_min_hz,
        maxHz: fcStore.filterConfig.dyn_notch_max_hz,
        count: fcStore.filterConfig.dyn_notch_count,
    }),
);

function dynNotchGroupPreview(index: number): string {
    const group = dynNotchLayout.value.groups[index];
    if (!dynNotchLayout.value.active || !group || group.count === 0) {
        return t("pidTuningDynamicNotchGroupOff");
    }
    return t("pidTuningDynamicNotchGroupPreview", {
        min: group.coverageMinHz.toFixed(1),
        max: group.coverageMaxHz.toFixed(1),
        firstBin: group.firstBin,
        lastBin: group.lastBin,
        firstCh: group.firstSlot + 1,
        lastCh: group.firstSlot + group.count,
    });
}

// -3 dB width of a notch sitting at each end of the coverage (the notch centres stay inside it)
function dynNotchWidthText(coverageMinHz: number, coverageMaxHz: number, q: number): string {
    const loop = { sampleRateHz: fcStore.config.sampleRateHz, pidDenom: fcStore.pidAdvancedConfig.pid_process_denom };
    const low = notchWidthHz({ centerHz: coverageMinHz, q, ...loop });
    const high = notchWidthHz({ centerHz: coverageMaxHz, q, ...loop });
    if (!low || !high) {
        return "";
    }
    return t("pidTuningDynamicNotchWidth", {
        q: (q / 100).toFixed(2).replace(/\.?0+$/, ""),
        lowCentre: Math.round(coverageMinHz),
        lowFrom: Math.round(low.lowHz),
        lowTo: Math.round(low.highHz),
        highCentre: Math.round(coverageMaxHz),
        highFrom: Math.round(high.lowHz),
        highTo: Math.round(high.highHz),
    });
}

function dynNotchGroupWidth(index: number): string {
    const group = dynNotchLayout.value.groups[index];
    if (!dynNotchLayout.value.active || !group || group.count === 0) {
        return "";
    }
    return dynNotchWidthText(group.coverageMinHz, group.coverageMaxHz, dynNotchCustomStore.groups[index].q);
}

const standardDynNotchWidth = computed(() => {
    const layout = standardDynNotchLayout.value;
    if (!layout.active) {
        return "";
    }
    return dynNotchWidthText(layout.coverageMinHz, layout.coverageMaxHz, fcStore.filterConfig.dyn_notch_q);
});

function dynNotchGroupProblems(index: number): string[] {
    const layout = dynNotchLayout.value;
    const group = layout.groups[index];
    if (!group || layout.belowMinLoop) {
        return [];
    }
    const problems: string[] = [];
    if (group.flags & DYN_NOTCH_GROUP_FLAGS.MIN_GE_MAX) {
        problems.push(t("pidTuningDynamicNotchProblemMinGeMax"));
    }
    if (group.flags & DYN_NOTCH_GROUP_FLAGS.NYQUIST) {
        problems.push(t("pidTuningDynamicNotchProblemNyquist", { max: group.maxHz }));
    }
    if (group.flags & DYN_NOTCH_GROUP_FLAGS.OVERLAP) {
        problems.push(t("pidTuningDynamicNotchProblemOverlap", { max: layout.groups[index - 1]?.maxHz ?? "-" }));
    }
    if (group.flags & DYN_NOTCH_GROUP_FLAGS.TOTAL) {
        problems.push(t("pidTuningDynamicNotchProblemTotal", { count: group.count }));
    }
    if (group.flags & DYN_NOTCH_GROUP_FLAGS.NO_BINS) {
        problems.push(t("pidTuningDynamicNotchProblemNoBins"));
    }
    return problems;
}

const dyn_notch_count = computed({
    get: () => fcStore.filterConfig.dyn_notch_count ?? 0,
    set: (value) => (fcStore.filterConfig.dyn_notch_count = value),
});

const dyn_notch_q = computed({
    get: () => fcStore.filterConfig.dyn_notch_q || 120,
    set: (value) => (fcStore.filterConfig.dyn_notch_q = value),
});

const dyn_notch_min_hz = computed({
    get: () => fcStore.filterConfig.dyn_notch_min_hz || 150,
    set: (value) => (fcStore.filterConfig.dyn_notch_min_hz = value),
});

const dyn_notch_max_hz = computed({
    get: () => fcStore.filterConfig.dyn_notch_max_hz || 600,
    set: (value) => (fcStore.filterConfig.dyn_notch_max_hz = value),
});

// D-term Lowpass
const dtermLowpassEnabled = computed({
    get: () => fcStore.filterConfig.dterm_lowpass_hz !== 0 || fcStore.filterConfig.dterm_lowpass_dyn_min_hz !== 0,
    set: (value) => {
        if (value) {
            // Re-enabling: restore based on explicitly saved mode
            if (previousValues.value.lastDtermLowpassMode === 1) {
                // Restore dynamic mode
                fcStore.filterConfig.dterm_lowpass_dyn_min_hz = previousValues.value.dtermLowpassDynMin;
                fcStore.filterConfig.dterm_lowpass_dyn_max_hz = previousValues.value.dtermLowpassDynMax;
                fcStore.filterConfig.dterm_lowpass_hz = 0;
            } else {
                // Restore static mode
                fcStore.filterConfig.dterm_lowpass_hz = previousValues.value.dtermLowpassHz;
                fcStore.filterConfig.dterm_lowpass_dyn_min_hz = 0;
                fcStore.filterConfig.dterm_lowpass_dyn_max_hz = 0;
            }
        } else {
            // Disabling: save current mode and values explicitly
            if (fcStore.filterConfig.dterm_lowpass_dyn_min_hz > 0) {
                previousValues.value.lastDtermLowpassMode = 1; // Was dynamic
                previousValues.value.dtermLowpassDynMin = fcStore.filterConfig.dterm_lowpass_dyn_min_hz;
                previousValues.value.dtermLowpassDynMax = fcStore.filterConfig.dterm_lowpass_dyn_max_hz;
            } else if (fcStore.filterConfig.dterm_lowpass_hz > 0) {
                previousValues.value.lastDtermLowpassMode = 0; // Was static
                previousValues.value.dtermLowpassHz = fcStore.filterConfig.dterm_lowpass_hz;
            }
            fcStore.filterConfig.dterm_lowpass_hz = 0;
            fcStore.filterConfig.dterm_lowpass_dyn_min_hz = 0;
            fcStore.filterConfig.dterm_lowpass_dyn_max_hz = 0;
        }
    },
});

const dterm_lowpass_hz = computed({
    get: () => fcStore.filterConfig.dterm_lowpass_hz ?? 0,
    set: (value) => (fcStore.filterConfig.dterm_lowpass_hz = value),
});

const dterm_lowpass_type = computed({
    get: () => fcStore.filterConfig.dterm_lowpass_type ?? 0,
    set: (value) => (fcStore.filterConfig.dterm_lowpass_type = value),
});

const dterm_lowpass_dyn_min_hz = computed({
    get: () => fcStore.filterConfig.dterm_lowpass_dyn_min_hz ?? 0,
    set: (value) => (fcStore.filterConfig.dterm_lowpass_dyn_min_hz = value),
});

const dterm_lowpass_dyn_max_hz = computed({
    get: () => fcStore.filterConfig.dterm_lowpass_dyn_max_hz ?? 0,
    set: (value) => (fcStore.filterConfig.dterm_lowpass_dyn_max_hz = value),
});

const dyn_lpf_curve_expo = computed({
    get: () => fcStore.filterConfig.dyn_lpf_curve_expo ?? 5,
    set: (value) => (fcStore.filterConfig.dyn_lpf_curve_expo = value),
});

// D-term Lowpass 2
const dtermLowpass2Enabled = computed({
    get: () => fcStore.filterConfig.dterm_lowpass2_hz !== 0,
    set: (value) => {
        if (value) {
            // Re-enabling: restore previous value or use default
            fcStore.filterConfig.dterm_lowpass2_hz = previousValues.value.dtermLowpass2Hz;
        } else {
            // Disabling: save current value before setting to 0
            if (fcStore.filterConfig.dterm_lowpass2_hz > 0) {
                previousValues.value.dtermLowpass2Hz = fcStore.filterConfig.dterm_lowpass2_hz;
            }
            fcStore.filterConfig.dterm_lowpass2_hz = 0;
        }
    },
});

const dterm_lowpass2_hz = computed({
    get: () => fcStore.filterConfig.dterm_lowpass2_hz ?? 0,
    set: (value) => (fcStore.filterConfig.dterm_lowpass2_hz = value),
});

const dterm_lowpass2_type = computed({
    get: () => fcStore.filterConfig.dterm_lowpass2_type ?? 0,
    set: (value) => (fcStore.filterConfig.dterm_lowpass2_type = value),
});

// D-term Notch Filter
const dtermNotchEnabled = computed({
    get: () => fcStore.filterConfig.dterm_notch_hz !== 0,
    set: (value) => {
        if (value) {
            // Re-enabling: restore previous values or use defaults
            fcStore.filterConfig.dterm_notch_hz = previousValues.value.dtermNotchHz;
            fcStore.filterConfig.dterm_notch_cutoff = previousValues.value.dtermNotchCutoff;
        } else {
            // Disabling: save current values before setting to 0
            if (fcStore.filterConfig.dterm_notch_hz > 0) {
                previousValues.value.dtermNotchHz = fcStore.filterConfig.dterm_notch_hz;
            }
            if (fcStore.filterConfig.dterm_notch_cutoff > 0) {
                previousValues.value.dtermNotchCutoff = fcStore.filterConfig.dterm_notch_cutoff;
            }
            fcStore.filterConfig.dterm_notch_hz = 0;
            fcStore.filterConfig.dterm_notch_cutoff = 0;
        }
    },
});

const dterm_notch_hz = computed({
    get: () => fcStore.filterConfig.dterm_notch_hz ?? 0,
    set: (value) => (fcStore.filterConfig.dterm_notch_hz = value),
});

const dterm_notch_cutoff = computed({
    get: () => fcStore.filterConfig.dterm_notch_cutoff ?? 0,
    set: (value) => (fcStore.filterConfig.dterm_notch_cutoff = value),
});

// Yaw Lowpass Filter
const yawLowpassEnabled = computed({
    get: () => fcStore.filterConfig.yaw_lowpass_hz !== 0,
    set: (value) => {
        if (value) {
            fcStore.filterConfig.yaw_lowpass_hz = previousValues.value.yawLowpassHz;
        } else {
            if (fcStore.filterConfig.yaw_lowpass_hz > 0) {
                previousValues.value.yawLowpassHz = fcStore.filterConfig.yaw_lowpass_hz;
            }
            fcStore.filterConfig.yaw_lowpass_hz = 0;
        }
    },
});

const yaw_lowpass_hz = computed({
    get: () => fcStore.filterConfig.yaw_lowpass_hz ?? 0,
    set: (value) => (fcStore.filterConfig.yaw_lowpass_hz = value),
});

// Watchers for filter sliders to trigger MSP calculations
// Master fires MSP directly on every input — MSP's serial queue handles sequencing
watch(gyroFilterMultiplier, (newValue, oldValue) => {
    if (isUpdatingSliders) {
        return;
    }

    // Clamp to safe zone in non-expert mode (matches original pid_tuning.js)
    if (!props.expertMode) {
        const min = NON_EXPERT_SLIDER_MIN_GYRO / 100;
        const max = NON_EXPERT_SLIDER_MAX_GYRO / 100;
        if (newValue > max) {
            gyroFilterMultiplier.value = max;
            return;
        }
        if (newValue < min) {
            gyroFilterMultiplier.value = min;
            return;
        }
    }

    if (Math.abs(newValue - oldValue) < 0.001) {
        return;
    }

    // Compute new gyro filter cutoffs (via FC on a real connection, or
    // client-side in virtual mode).
    calculateNewGyroFilters(newValue).catch((error) => {
        console.error("Failed to calculate simplified gyro filters:", error);
    });
});

watch(dtermFilterMultiplier, (newValue, oldValue) => {
    if (isUpdatingSliders) {
        return;
    }

    // Clamp to safe zone in non-expert mode (matches original pid_tuning.js)
    if (!props.expertMode) {
        const min = NON_EXPERT_SLIDER_MIN_DTERM / 100;
        const max = NON_EXPERT_SLIDER_MAX_DTERM / 100;
        if (newValue > max) {
            dtermFilterMultiplier.value = max;
            return;
        }
        if (newValue < min) {
            dtermFilterMultiplier.value = min;
            return;
        }
    }

    if (Math.abs(newValue - oldValue) < 0.001) {
        return;
    }

    // Compute new D-term filter cutoffs (via FC on a real connection, or
    // client-side in virtual mode).
    calculateNewDTermFilters(newValue).catch((error) => {
        console.error("Failed to calculate simplified dterm filters:", error);
    });
});

// Re-sync local slider refs from FC state (called by parent after loadData/refresh)
function forceUpdateSliders() {
    isUpdatingSliders = true;
    gyroFilterMultiplier.value = (fcStore.tuningSliders.slider_gyro_filter_multiplier || 100) / 100;
    dtermFilterMultiplier.value = (fcStore.tuningSliders.slider_dterm_filter_multiplier || 100) / 100;
    isUpdatingSliders = false;
}

defineExpose({
    forceUpdateSliders,
});
</script>
