<template>
    <div class="p-5 grid grid-cols-1 xl:grid-cols-2 gap-4">
        <!-- SAS Table -->
        <UiBox :title="$t('psasMainSettings')" type="neutral">
            <span class="text-sm font-semibold" v-html="$t('psasTuningMainGainsGroup')"></span>
            <div
                class="grid grid-cols-[3rem_repeat(3,minmax(4rem,6rem))] gap-x-3 gap-y-1 items-center justify-items-center min-w-0"
            >
                <!-- Header -->
                <div></div>
                <div class="flex items-center justify-center gap-0.5 text-xs">
                    <span v-html="$t('psasTuningPilot')"></span>
                    <HelpIcon :text="$t('psasTuningPilotHelp')" />
                </div>
                <div class="flex items-center justify-center gap-0.5 text-xs">
                    <span v-html="$t('psasTuningDamping')"></span>
                    <HelpIcon :text="$t('psasTuningDampingHelp')" />
                </div>
                <div class="flex items-center justify-center gap-0.5 text-xs">
                    <span v-html="$t('psasTuningStability')"></span>
                    <HelpIcon :text="$t('psasTuningStabilityHelp')" />
                </div>

                <!-- ROLL -->
                <div class="font-bold text-white text-center py-0.5 px-1 bg-[#e24761] rounded text-xs w-full">ROLL</div>

                <UInputNumber
                    v-model="psasRollPilot"
                    :aria-label="$t('psasRollPilotHelp')"
                    :step="1"
                    :min="5"
                    :max="200"
                    size="xs"
                    orientation="vertical"
                    class="w-full"
                />

                <UInputNumber
                    v-model="psasRollDamping"
                    :aria-label="$t('psasRollDampingHelp')"
                    :step="1"
                    :min="0"
                    :max="300"
                    size="xs"
                    orientation="vertical"
                    class="w-full"
                />

                <div>---</div>

                <!-- PITCH -->
                <div class="font-bold text-white text-center py-0.5 px-1 bg-[#49c747] rounded text-xs w-full">
                    PITCH
                </div>
                <UInputNumber
                    v-model="psasPitchPilot"
                    :step="1"
                    :min="5"
                    :max="200"
                    :aria-label="$t('psasPitchPilotHelp')"
                    size="xs"
                    orientation="vertical"
                    class="w-full"
                />

                <UInputNumber
                    v-model="psasPitchDamping"
                    :step="1"
                    :min="0"
                    :max="500"
                    :aria-label="$t('psasPitchDampingHelp')"
                    size="xs"
                    orientation="vertical"
                    class="w-full"
                />

                <UInputNumber
                    v-model="psasPitchStability"
                    :step="1"
                    :min="0"
                    :max="300"
                    :aria-label="$t('psasPitchStabilityHelp')"
                    size="xs"
                    orientation="vertical"
                    class="w-full"
                />

                <!-- YAW -->
                <div class="font-bold text-white text-center py-0.5 px-1 bg-[#477ac7] rounded text-xs w-full">YAW</div>
                <UInputNumber
                    v-model="psasYawPilot"
                    :step="1"
                    :min="0"
                    :max="200"
                    :aria-label="$t('psasYawPilotHelp')"
                    size="xs"
                    orientation="vertical"
                    class="w-full"
                />

                <UInputNumber
                    v-model="psasYawDamping"
                    :step="1"
                    :min="0"
                    :max="500"
                    :aria-label="$t('psasYawDampingHelp')"
                    size="xs"
                    orientation="vertical"
                    class="w-full"
                />

                <UInputNumber
                    v-model="psasYawStability"
                    :step="1"
                    :min="0"
                    :max="300"
                    :aria-label="$t('psasYawStabilityHelp')"
                    size="xs"
                    orientation="vertical"
                    class="w-full"
                />
            </div>
            <span class="text-sm font-semibold" v-html="$t('psasTuningMainFiltersGroup')"></span>
            <div
                class="grid grid-cols-[3rem_repeat(2,minmax(4rem,8rem))] gap-x-3 gap-y-1 items-center justify-items-center min-w-0"
            >
                <!-- Header -->
                <div></div>
                <div class="flex items-center justify-center gap-0.5 text-xs">
                    <span v-html="$t('psasTuningMainGyroFilters')"></span>
                    <HelpIcon :text="$t('psasTuningMainGyroFiltersHelp')" />
                </div>
                <div class="flex items-center justify-center gap-0.5 text-xs">
                    <span v-html="$t('psasTuningMainAccelFilters')"></span>
                    <HelpIcon :text="$t('psasTuningMainAccelFiltersHelp')" />
                </div>

                <div class="font-bold text-white text-center py-0.5 px-1 bg-[#49c747] rounded text-xs w-full">
                    PITCH
                </div>
                <UInputNumber
                    v-model="psasPitchGyroHPF"
                    :step="1"
                    :min="0"
                    :max="1000"
                    :aria-label="$t('psasPitchGyroHighPassFilterHelp')"
                    size="xs"
                    orientation="vertical"
                    class="w-full"
                />
                <UInputNumber
                    v-model="psasPitchAccelZLPF"
                    :step="1"
                    :min="0"
                    :max="100"
                    :aria-label="$t('psasAccelZLowPassFilterHelp')"
                    size="xs"
                    orientation="vertical"
                    class="w-full"
                />
                <div class="font-bold text-white text-center py-0.5 px-1 bg-[#477ac7] rounded text-xs w-full">YAW</div>
                <UInputNumber
                    v-model="psasYawGyroHPF"
                    :step="1"
                    :min="0"
                    :max="100"
                    :aria-label="$t('psasYawGyroHighPassFilterHelp')"
                    size="xs"
                    orientation="vertical"
                    class="w-full"
                />
                <UInputNumber
                    v-model="psasYawAccelYLPF"
                    :step="1"
                    :min="0"
                    :max="100"
                    :aria-label="$t('psasAccelYLowPassFilterHelp')"
                    size="xs"
                    orientation="vertical"
                    class="w-full"
                />
            </div>
        </UiBox>

        <UiBox :title="$t('psasSpeedCurvesSettings')" type="neutral">
            <div class="flex flex-col gap-2">
                <span class="text-sm font-semibold" v-html="$t('psasSpeedCurvesEnableGroup')"></span>
                <div
                    class="grid grid-cols-[3rem_repeat(2,minmax(4rem,6rem))] gap-x-3 gap-y-1 items-center justify-items-center min-w-0"
                >
                    <!-- Header -->
                    <div></div>
                    <div class="flex items-center justify-center gap-0.5 text-xs">
                        <span v-html="$t('psasSpeedCurvesEnableMain')"></span>
                    </div>
                    <div class="flex items-center justify-center gap-0.5 text-xs">
                        <span v-html="$t('psasSpeedCurvesEnableStick')"></span>
                    </div>
                    <div class="font-bold text-white text-center py-0.5 px-1 bg-[#e24761] rounded text-xs w-full">
                        ROLL
                    </div>
                    <USwitch
                        v-model="psasSpeedCurvesMainRollEnabled"
                        size="sm"
                        :aria-label="$t('psasSpeedCurvesMainRollEnabledHelp')"
                    />
                    <USwitch
                        v-model="psasSpeedCurvesPilotRollEnabled"
                        size="sm"
                        :aria-label="$t('psasSpeedCurvesPilotRollEnabledHelp')"
                    />
                    <div class="font-bold text-white text-center py-0.5 px-1 bg-[#49c747] rounded text-xs w-full">
                        PITCH
                    </div>
                    <USwitch
                        v-model="psasSpeedCurvesMainPitchEnabled"
                        size="sm"
                        :aria-label="$t('psasSpeedCurvesMainPitchEnabledHelp')"
                    />
                    <USwitch
                        v-model="psasSpeedCurvesPilotPitchEnabled"
                        size="sm"
                        :aria-label="$t('psasSpeedCurvesPilotPitchEnabledHelp')"
                    />
                    <div class="font-bold text-white text-center py-0.5 px-1 bg-[#477ac7] rounded text-xs w-full">
                        YAW
                    </div>
                    <USwitch
                        v-model="psasSpeedCurvesMainYawEnabled"
                        size="sm"
                        :aria-label="$t('psasSpeedCurvesMainYawEnabledHelp')"
                    />
                    <USwitch
                        v-model="psasSpeedCurvesPilotYawEnabled"
                        size="sm"
                        :aria-label="$t('psasSpeedCurvesPilotYawEnabledHelp')"
                    />
                </div>
                <span class="text-sm font-semibold" v-html="$t('psasSpeedCurvesParametersGroup')"></span>
                <div class="flex flex-wrap items-end gap-3 pl-4">
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasSpeedCurvesMode')"></span>
                            <HelpIcon :text="$t('psasSpeedCurvesModeHelp')" />
                        </div>
                        <USelect
                            v-model="psasSpeedCurvesMode"
                            :items="psasSpeedCurvesModeList"
                            :aria-label="$t('psasSpeedCurvesModeHelp')"
                        />
                    </div>
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasSpeedCurvesReferenceSpeed')"></span>
                            <HelpIcon :text="$t('psasSpeedCurvesReferenceSpeedHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasSpeedCurvesVref"
                            :step="1"
                            :min="1"
                            :max="255"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :aria-label="$t('psasSpeedCurvesReferenceSpeedHelp')"
                        />
                    </div>
                </div>
                <div class="flex flex-wrap items-end gap-3 pl-4">
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasSpeedCurvesMainPower')"></span>
                            <HelpIcon :text="$t('psasSpeedCurvesMainPowerHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasSpeedCurvesMainPower"
                            :step="1"
                            :min="5"
                            :max="30"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :disabled="!(psasSpeedCurvesMainEnabled || psasSpeedCurvesPilotEnabled)"
                            :class="{ 'opacity-50': !(psasSpeedCurvesMainEnabled || psasSpeedCurvesPilotEnabled) }"
                            :aria-label="$t('psasSpeedCurvesMainPowerHelp')"
                        />
                    </div>
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasSpeedCurvesRollPilotPower')"></span>
                            <HelpIcon :text="$t('psasSpeedCurvesRollPilotPowerHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasSpeedCurvesRollPilotPower"
                            :step="1"
                            :min="5"
                            :max="30"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :disabled="!psasSpeedCurvesPilotRollEnabled"
                            :class="{ 'opacity-50': !psasSpeedCurvesPilotRollEnabled }"
                            :aria-label="$t('psasSpeedCurvesRollPilotPowerHelp')"
                        />
                    </div>
                </div>
                <div class="flex flex-wrap items-end gap-3 pl-4">
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasSpeedCurvesMainCurveMin')"></span>
                            <HelpIcon :text="$t('psasSpeedCurvesMainCurveMinHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasSpeedCurvesMainCurveMin"
                            :step="1"
                            :min="1"
                            :max="100"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :disabled="!psasSpeedCurvesMainEnabled"
                            :class="{ 'opacity-50': !psasSpeedCurvesMainEnabled }"
                            :aria-label="$t('psasSpeedCurvesMainCurveMinHelp')"
                        />
                    </div>
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasSpeedCurvesMainCurveMax')"></span>
                            <HelpIcon :text="$t('psasSpeedCurvesMainCurveMaxHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasSpeedCurvesMainCurveMax"
                            :step="1"
                            :min="100"
                            :max="500"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :disabled="!psasSpeedCurvesMainEnabled"
                            :class="{ 'opacity-50': !psasSpeedCurvesMainEnabled }"
                            :aria-label="$t('psasSpeedCurvesMainCurveMaxHelp')"
                        />
                    </div>
                </div>
                <div class="flex flex-wrap items-end gap-3 pl-4">
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasSpeedCurvesPilotCurveMin')"></span>
                            <HelpIcon :text="$t('psasSpeedCurvesPilotCurveMinHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasSpeedCurvesPilotCurveMin"
                            :step="1"
                            :min="10"
                            :max="100"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :disabled="!(psasSpeedCurvesPilotEnabled || psasSpeedCurvesPilotRollEnabled)"
                            :class="{ 'opacity-50': !(psasSpeedCurvesPilotEnabled || psasSpeedCurvesPilotRollEnabled) }"
                            :aria-label="$t('psasSpeedCurvesPilotCurveMinHelp')"
                        />
                    </div>
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasSpeedCurvesPilotCurveMax')"></span>
                            <HelpIcon :text="$t('psasSpeedCurvesPilotCurveMaxHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasSpeedCurvesPilotCurveMax"
                            :step="1"
                            :min="100"
                            :max="500"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :disabled="!(psasSpeedCurvesPilotEnabled || psasSpeedCurvesPilotRollEnabled)"
                            :class="{ 'opacity-50': !(psasSpeedCurvesPilotEnabled || psasSpeedCurvesPilotRollEnabled) }"
                            :aria-label="$t('psasSpeedCurvesPilotCurveMaxHelp')"
                        />
                    </div>
                </div>
            </div>

            <details>
                <summary class="text-xs cursor-pointer text-dimmed hover:text-default select-none">
                    {{ $t("psasSpeedCurvesChartDetails") }}
                </summary>
                <div
                    class="relative bg-white dark:bg-neutral-900 border border-default p-1"
                    style="height: 362px; min-width: 200px"
                >
                    <WingCurvesChart :chartCurves="chartCurves" :showLegend="true" :showGrid="true" />
                </div>
            </details>
        </UiBox>

        <UiBox :title="$t('psasAccelZControllerSettings')" type="neutral">
            <!-- Controller Group -->
            <div class="flex flex-col gap-2">
                <span class="text-sm font-semibold" v-html="$t('psasTuningAccelZControllerGroup')"></span>
                <div class="flex flex-wrap items-end gap-3 pl-4">
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasTuningAccelZControllerI')"></span>
                            <HelpIcon :text="$t('psasTuningAccelZControllerIHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasAccelI"
                            :step="1"
                            :min="0"
                            :max="255"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :aria-label="$t('psasTuningAccelZControllerIHelp')"
                        />
                    </div>
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasTuningAccelZControllerP')"></span>
                            <HelpIcon :text="$t('psasTuningAccelZControllerPHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasAccelP"
                            :step="1"
                            :min="0"
                            :max="1000"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :aria-label="$t('psasTuningAccelZControllerPHelp')"
                        />
                    </div>
                </div>
                <span class="text-sm font-semibold" v-html="$t('psasTuningAccelZLimitGroup')"></span>
                <div class="flex flex-wrap items-end gap-3 pl-4">
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasTuningAccelZLimitMax')"></span>
                            <HelpIcon :text="$t('psasTuningAccelZLimitMaxHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasGLoadMax"
                            :step="1"
                            :min="20"
                            :max="255"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :aria-label="$t('psasTuningAccelZLimitMaxHelp')"
                        />
                    </div>
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasTuningAccelZLimitMin')"></span>
                            <HelpIcon :text="$t('psasTuningAccelZLimitMinHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasGLoadMin"
                            :step="1"
                            :min="10"
                            :max="255"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :aria-label="$t('psasTuningAccelZLimitMinHelp')"
                        />
                    </div>
                </div>
                <span class="text-sm font-semibold" v-html="$t('psasTuningAccelZServosGroup')"></span>
                <div class="flex flex-wrap items-end gap-3 pl-4">
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasTuningAccelZServoTime')"></span>
                            <HelpIcon :text="$t('psasTuningAccelZServoTimeHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasServoTime"
                            :step="1"
                            :min="5"
                            :max="1000"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :aria-label="$t('psasTuningAccelZServoTimeHelp')"
                        />
                    </div>
                </div>
            </div>
        </UiBox>
        <UiBox :title="$t('psasAoALimiterSettings')" type="neutral">
            <!-- AoA estimation Group -->
            <div class="flex flex-col gap-2">
                <span class="text-sm font-semibold" v-html="$t('psasTuningAoAEstimationGroup')"></span>
                <div class="flex flex-wrap items-end gap-3 pl-4">
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasTuningAoAWingLoading')"></span>
                            <HelpIcon :text="$t('psasTuningAoAWingLoadingHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasWingLoading"
                            :step="1"
                            :min="0"
                            :max="1500"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :aria-label="$t('psasTuningAoAWingLoadingHelp')"
                        />
                    </div>
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasTuningAoAAirDensity')"></span>
                            <HelpIcon :text="$t('psasTuningAoAAirDensityHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasAirDensity"
                            :step="1"
                            :min="800"
                            :max="1300"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :aria-label="$t('psasTuningAoAAirDensityHelp')"
                        />
                    </div>
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasTuningAoALiftCoefLPF')"></span>
                            <HelpIcon :text="$t('psasTuningAoALiftCoefLPFHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasLiftCoefLPF"
                            :step="1"
                            :min="10"
                            :max="255"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :aria-label="$t('psasTuningAoALiftCoefLPFHelp')"
                        />
                    </div>
                </div>
                <span class="text-sm font-semibold" v-html="$t('psasTuningAoALimiterGroup')"></span>
                <div class="flex flex-wrap items-end gap-3 pl-4">
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasTuningAoAControllerI')"></span>
                            <HelpIcon :text="$t('psasTuningAoAControllerIHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasLimiterGain"
                            :step="1"
                            :min="0"
                            :max="255"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :aria-label="$t('psasTuningAoAControllerIHelp')"
                        />
                    </div>
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasTuningAoALimitLiftCoef')"></span>
                            <HelpIcon :text="$t('psasTuningAoALimitLiftCoefHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasLimiterCliftLimit"
                            :step="1"
                            :min="5"
                            :max="20"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :aria-label="$t('psasTuningAoALimitLiftCoefHelp')"
                        />
                    </div>
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasTuningAoAForecast')"></span>
                            <HelpIcon :text="$t('psasTuningAoAForecastHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasLimiterForecast"
                            :step="1"
                            :min="0"
                            :max="255"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :aria-label="$t('psasTuningAoAForecastHelp')"
                        />
                    </div>
                    <div class="flex flex-col gap-1">
                        <div class="flex items-center gap-1">
                            <span class="text-xs text-dimmed" v-html="$t('psasTuningAoATauReturn')"></span>
                            <HelpIcon :text="$t('psasTuningAoATauReturnHelp')" />
                        </div>
                        <UInputNumber
                            v-model="psasLimiterTauReturn"
                            :step="1"
                            :min="1"
                            :max="50"
                            size="xs"
                            orientation="vertical"
                            class="w-full"
                            :aria-label="$t('psasTuningAoATauReturnHelp')"
                        />
                    </div>
                </div>
            </div>
        </UiBox>
        <UiBox :title="$t('psasCrossLinkSettings')" type="neutral">
            <SettingRow :label="$t('psasTuningCrossLinkGain')" :help="$t('psasTuningCrossLinkGainHelp')">
                <UInputNumber
                    v-model="psasRollToYawLink"
                    :step="1"
                    :min="0"
                    :max="255"
                    size="xs"
                    orientation="vertical"
                    class="w-16"
                    :aria-label="$t('psasTuningCrossLinkGainHelp')"
                />
            </SettingRow>
            <SettingRow
                :label="$t('psasTuningCrossLinkLiftCoefStart')"
                :help="$t('psasTuningCrossLinkLiftCoefStartHelp')"
            >
                <UInputNumber
                    v-model="psasRollToYawLiftCoefStart"
                    :step="1"
                    :min="0"
                    :max="20"
                    size="xs"
                    orientation="vertical"
                    class="w-16"
                    :aria-label="$t('psasTuningCrossLinkLiftCoefStartHelp')"
                />
            </SettingRow>
            <SettingRow
                :label="$t('psasTuningCrossLinkLiftCoefStop')"
                :help="$t('psasTuningCrossLinkLiftCoefStopHelp')"
            >
                <UInputNumber
                    v-model="psasRollToYawLiftCoefStop"
                    :step="1"
                    :min="0"
                    :max="20"
                    size="xs"
                    orientation="vertical"
                    class="w-16"
                    :aria-label="$t('psasTuningCrossLinkLiftCoefStopHelp')"
                />
            </SettingRow>
        </UiBox>
        <UiBox :title="$t('psasTrimmingAssistantSettings')" type="neutral">
            <div class="flex flex-col gap-2">
                <span class="text-sm font-semibold" v-html="$t('psasTrimmingEnableGroup')"></span>
                <div
                    class="grid grid-cols-[repeat(3,minmax(4rem,4rem))] gap-x-3 gap-y-1 items-center justify-items-center min-w-0"
                >
                    <!-- Header -->
                    <div class="font-bold text-white text-center py-0.5 px-1 bg-[#e24761] rounded text-xs w-full">
                        ROLL
                    </div>
                    <div class="font-bold text-white text-center py-0.5 px-1 bg-[#49c747] rounded text-xs w-full">
                        PITCH
                    </div>
                    <div class="font-bold text-white text-center py-0.5 px-1 bg-[#477ac7] rounded text-xs w-full">
                        YAW
                    </div>
                    <USwitch
                        v-model="psasTrimmingRollEnabled"
                        size="sm"
                        :aria-label="$t('psasTrimmingRollEnabledHelp')"
                    />
                    <USwitch
                        v-model="psasTrimmingPitchEnabled"
                        size="sm"
                        :aria-label="$t('psasTrimmingPitchEnabledHelp')"
                    />
                    <USwitch
                        v-model="psasTrimmingYawEnabled"
                        size="sm"
                        :aria-label="$t('psasTrimmingYawEnabledHelp')"
                    />
                </div>
                <span class="text-sm font-semibold" v-html="$t('psasTrimmingParametersGroup')"></span>
                <SettingRow :label="$t('psasTrimmingLowpassTime')" :help="$t('psasTrimmingLowpassTimeHelp')">
                    <UInputNumber
                        v-model="psasTrimmingLowpassTime"
                        :step="100"
                        :min="200"
                        :max="3000"
                        size="xs"
                        orientation="vertical"
                        class="w-18"
                        :aria-label="$t('psasTrimmingLowpassTimeHelp')"
                    />
                </SettingRow>
                <SettingRow :label="$t('psasTrimmingStickDeadband')" :help="$t('psasTrimmingStickDeadbandHelp')">
                    <UInputNumber
                        v-model="psasTrimmingStickDeadband"
                        :step="1"
                        :min="5"
                        :max="100"
                        size="xs"
                        orientation="vertical"
                        class="w-16"
                        :aria-label="$t('psasTrimmingStickDeadbandHelp')"
                    />
                </SettingRow>
                <SettingRow :label="$t('psasTrimmingRate')" :help="$t('psasTrimmingRateHelp')">
                    <UInputNumber
                        v-model="psasTrimmingRate"
                        :step="1"
                        :min="5"
                        :max="100"
                        size="xs"
                        orientation="vertical"
                        class="w-16"
                        :aria-label="$t('psasTrimmingRateHelp')"
                    />
                </SettingRow>
                <SettingRow :label="$t('psasTrimmingLimit')" :help="$t('psasTrimmingLimitHelp')">
                    <UInputNumber
                        v-model="psasTrimmingLimit"
                        :step="1"
                        :min="10"
                        :max="80"
                        size="xs"
                        orientation="vertical"
                        class="w-16"
                        :aria-label="$t('psasTrimmingLimitHelp')"
                    />
                </SettingRow>
                <SettingRow :label="$t('psasTrimmingTauReset')" :help="$t('psasTrimmingTauResetHelp')">
                    <UInputNumber
                        v-model="psasTrimmingTauReset"
                        :step="50"
                        :min="50"
                        :max="2000"
                        size="xs"
                        orientation="vertical"
                        class="w-16"
                        :aria-label="$t('psasTrimmingTauResetHelp')"
                    />
                </SettingRow>
            </div>
        </UiBox>
    </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useTranslation } from "i18next-vue";
import { useFlightControllerStore } from "@/stores/fc";
import UiBox from "@/components/elements/UiBox.vue";
import HelpIcon from "@/components/elements/HelpIcon.vue";
import SettingRow from "@/components/elements/SettingRow.vue";
import WingCurvesChart from "./WingCurvesChart.vue";
import getPsasHyperbolicCurves from "./WingPsasCurvesData";
import type { PsasCurvesState } from "../../../stores/fc.types";

const { t } = useTranslation();
const fcStore = useFlightControllerStore();

// PSAS - Individual per-cell computed properties to avoid array destruction.
// v-model.number writes a single number, so using array-level computeds would
// replace the sub-array reference with that number. Instead, read/write each
// element directly.

// Main settings
// Roll
const psasRollPilot = computed({
    get: () => fcStore.psasConfig.stick_gain[0],
    set: (val) => {
        fcStore.psasConfig.stick_gain[0] = val;
    },
});

const psasRollDamping = computed({
    get: () => fcStore.psasConfig.damping_gain[0],
    set: (val) => {
        fcStore.psasConfig.damping_gain[0] = val;
    },
});

// Pitch
const psasPitchPilot = computed({
    get: () => fcStore.psasConfig.stick_gain[1],
    set: (val) => {
        fcStore.psasConfig.stick_gain[1] = val;
    },
});

const psasPitchDamping = computed({
    get: () => fcStore.psasConfig.damping_gain[1],
    set: (val) => {
        fcStore.psasConfig.damping_gain[1] = val;
    },
});

const psasPitchGyroHPF = computed({
    get: () => fcStore.psasConfig.pitch_damping_filter_freq,
    set: (val) => {
        fcStore.psasConfig.pitch_damping_filter_freq = val;
    },
});

const psasPitchStability = computed({
    get: () => fcStore.psasConfig.pitch_stability_gain,
    set: (val) => {
        fcStore.psasConfig.pitch_stability_gain = val;
    },
});

const psasPitchAccelZLPF = computed({
    get: () => fcStore.psasConfig.accel_z_filter_freq,
    set: (val) => {
        fcStore.psasConfig.accel_z_filter_freq = val;
    },
});

// Yaw
const psasYawPilot = computed({
    get: () => fcStore.psasConfig.stick_gain[2],
    set: (val) => {
        fcStore.psasConfig.stick_gain[2] = val;
    },
});

const psasYawDamping = computed({
    get: () => fcStore.psasConfig.damping_gain[2],
    set: (val) => {
        fcStore.psasConfig.damping_gain[2] = val;
    },
});

const psasYawGyroHPF = computed({
    get: () => fcStore.psasConfig.yaw_damping_filter_freq,
    set: (val) => {
        fcStore.psasConfig.yaw_damping_filter_freq = val;
    },
});

const psasYawStability = computed({
    get: () => fcStore.psasConfig.yaw_stability_gain,
    set: (val) => {
        fcStore.psasConfig.yaw_stability_gain = val;
    },
});

const psasYawAccelYLPF = computed({
    get: () => fcStore.psasConfig.accel_y_filter_freq,
    set: (val) => {
        fcStore.psasConfig.accel_y_filter_freq = val;
    },
});

// Accel Z controller
const psasAccelI = computed({
    get: () => fcStore.psasConfig.pitch_accel_i_gain,
    set: (val) => {
        fcStore.psasConfig.pitch_accel_i_gain = val;
    },
});

const psasAccelP = computed({
    get: () => fcStore.psasConfig.pitch_accel_p_gain,
    set: (val) => {
        fcStore.psasConfig.pitch_accel_p_gain = val;
    },
});

const psasGLoadMax = computed({
    get: () => fcStore.psasConfig.pitch_accel_max,
    set: (val) => {
        fcStore.psasConfig.pitch_accel_max = val;
    },
});

const psasGLoadMin = computed({
    get: () => fcStore.psasConfig.pitch_accel_min,
    set: (val) => {
        fcStore.psasConfig.pitch_accel_min = val;
    },
});

const psasServoTime = computed({
    get: () => fcStore.psasConfig.servo_time,
    set: (val) => {
        fcStore.psasConfig.servo_time = val;
    },
});

// AoA limiter
const psasWingLoading = computed({
    get: () => fcStore.psasConfig.wing_load,
    set: (val) => {
        fcStore.psasConfig.wing_load = val;
    },
});

const psasAirDensity = computed({
    get: () => fcStore.psasConfig.air_density,
    set: (val) => {
        fcStore.psasConfig.air_density = val;
    },
});

const psasLiftCoefLPF = computed({
    get: () => fcStore.psasConfig.lift_coef_filter_freq,
    set: (val) => {
        fcStore.psasConfig.lift_coef_filter_freq = val;
    },
});

const psasLimiterGain = computed({
    get: () => fcStore.psasConfig.aoa_limiter_gain,
    set: (val) => {
        fcStore.psasConfig.aoa_limiter_gain = val;
    },
});

const psasLimiterCliftLimit = computed({
    get: () => fcStore.psasConfig.lift_c_limit,
    set: (val) => {
        fcStore.psasConfig.lift_c_limit = val;
    },
});

const psasLimiterForecast = computed({
    get: () => fcStore.psasConfig.aoa_limiter_forecast_time,
    set: (val) => {
        fcStore.psasConfig.aoa_limiter_forecast_time = val;
    },
});

const psasLimiterTauReturn = computed({
    get: () => fcStore.psasConfig.aoa_limiter_tau_return,
    set: (val) => {
        fcStore.psasConfig.aoa_limiter_tau_return = val;
    },
});

const psasRollToYawLink = computed({
    get: () => fcStore.psasConfig.roll_to_yaw_link,
    set: (val) => {
        fcStore.psasConfig.roll_to_yaw_link = val;
    },
});

const psasRollToYawLiftCoefStart = computed({
    get: () => fcStore.psasConfig.roll_yaw_clift_start,
    set: (val) => {
        fcStore.psasConfig.roll_yaw_clift_start = val;
    },
});

const psasRollToYawLiftCoefStop = computed({
    get: () => fcStore.psasConfig.roll_yaw_clift_stop,
    set: (val) => {
        fcStore.psasConfig.roll_yaw_clift_stop = val;
    },
});

// Speed curves settings

enum CurvesEnabled {
    MainRoll = 1,
    MainPitch = 2,
    MainYaw = 4,
    PilotRoll = 8,
    PilotPitch = 16,
    PilotYaw = 32,
}

const psasSpeedCurvesMainRollEnabled = computed({
    get: () => (fcStore.psasConfig.speed_curve_enabled_mask & CurvesEnabled.MainRoll) !== 0,
    set: (val) => {
        if (val) {
            fcStore.psasConfig.speed_curve_enabled_mask |= CurvesEnabled.MainRoll;
        } else {
            fcStore.psasConfig.speed_curve_enabled_mask &= ~CurvesEnabled.MainRoll;
        }
    },
});

const psasSpeedCurvesMainPitchEnabled = computed({
    get: () => (fcStore.psasConfig.speed_curve_enabled_mask & CurvesEnabled.MainPitch) !== 0,
    set: (val) => {
        if (val) {
            fcStore.psasConfig.speed_curve_enabled_mask |= CurvesEnabled.MainPitch;
        } else {
            fcStore.psasConfig.speed_curve_enabled_mask &= ~CurvesEnabled.MainPitch;
        }
    },
});

const psasSpeedCurvesMainYawEnabled = computed({
    get: () => (fcStore.psasConfig.speed_curve_enabled_mask & CurvesEnabled.MainYaw) !== 0,
    set: (val) => {
        if (val) {
            fcStore.psasConfig.speed_curve_enabled_mask |= CurvesEnabled.MainYaw;
        } else {
            fcStore.psasConfig.speed_curve_enabled_mask &= ~CurvesEnabled.MainYaw;
        }
    },
});

const psasSpeedCurvesPilotRollEnabled = computed({
    get: () => (fcStore.psasConfig.speed_curve_enabled_mask & CurvesEnabled.PilotRoll) !== 0,
    set: (val) => {
        if (val) {
            fcStore.psasConfig.speed_curve_enabled_mask |= CurvesEnabled.PilotRoll;
        } else {
            fcStore.psasConfig.speed_curve_enabled_mask &= ~CurvesEnabled.PilotRoll;
        }
    },
});

const psasSpeedCurvesPilotPitchEnabled = computed({
    get: () => (fcStore.psasConfig.speed_curve_enabled_mask & CurvesEnabled.PilotPitch) !== 0,
    set: (val) => {
        if (val) {
            fcStore.psasConfig.speed_curve_enabled_mask |= CurvesEnabled.PilotPitch;
        } else {
            fcStore.psasConfig.speed_curve_enabled_mask &= ~CurvesEnabled.PilotPitch;
        }
    },
});

const psasSpeedCurvesPilotYawEnabled = computed({
    get: () => (fcStore.psasConfig.speed_curve_enabled_mask & CurvesEnabled.PilotYaw) !== 0,
    set: (val) => {
        if (val) {
            fcStore.psasConfig.speed_curve_enabled_mask |= CurvesEnabled.PilotYaw;
        } else {
            fcStore.psasConfig.speed_curve_enabled_mask &= ~CurvesEnabled.PilotYaw;
        }
    },
});

const psasSpeedCurvesMainEnabled = computed(
    () =>
        psasSpeedCurvesMainPitchEnabled.value ||
        psasSpeedCurvesMainRollEnabled.value ||
        psasSpeedCurvesMainYawEnabled.value,
);

const psasSpeedCurvesPilotEnabled = computed(
    () => psasSpeedCurvesPilotPitchEnabled.value || psasSpeedCurvesPilotYawEnabled.value,
);

const psasSpeedCurvesModeList = computed(() => [
    { value: 0, label: t("psasSpeedCurvesModeTpa") },
    { value: 1, label: t("psasSpeedCurvesModeTpaEstAirspeed") },
    { value: 2, label: t("psasSpeedCurvesModeGpsSpeed") },
    { value: 3, label: t("psasSpeedCurvesModePitotAirspeed") },
]);

const psasSpeedCurvesVref = computed({
    get: () => fcStore.psasConfig.speed_optimum_vref,
    set: (val) => {
        fcStore.psasConfig.speed_optimum_vref = val;
    },
});

const psasSpeedCurvesMainPower = computed({
    get: () => fcStore.psasConfig.speed_main_curve_power,
    set: (val) => {
        fcStore.psasConfig.speed_main_curve_power = val;
    },
});

const psasSpeedCurvesRollPilotPower = computed({
    get: () => fcStore.psasConfig.speed_roll_stick_curve_power,
    set: (val) => {
        fcStore.psasConfig.speed_roll_stick_curve_power = val;
    },
});

const psasSpeedCurvesMainCurveMin = computed({
    get: () => fcStore.psasConfig.speed_main_curve_min,
    set: (val) => {
        fcStore.psasConfig.speed_main_curve_min = val;
    },
});

const psasSpeedCurvesMainCurveMax = computed({
    get: () => fcStore.psasConfig.speed_main_curve_max,
    set: (val) => {
        fcStore.psasConfig.speed_main_curve_max = val;
    },
});

const psasSpeedCurvesPilotCurveMin = computed({
    get: () => fcStore.psasConfig.speed_stick_curve_min,
    set: (val) => {
        fcStore.psasConfig.speed_stick_curve_min = val;
    },
});

const psasSpeedCurvesPilotCurveMax = computed({
    get: () => fcStore.psasConfig.speed_stick_curve_max,
    set: (val) => {
        fcStore.psasConfig.speed_stick_curve_max = val;
    },
});

const psasSpeedCurvesMode = computed({
    get: () => fcStore.psasConfig.speed_curve_mode,
    set: (val) => {
        fcStore.psasConfig.speed_curve_mode = val;
    },
});

// Trimming assistant
enum TrimmingEnabled {
    Roll = 1,
    Pitch = 2,
    Yaw = 4,
}

const psasTrimmingRollEnabled = computed({
    get: () => (fcStore.psasConfig.psas_trim_enabled_mask & TrimmingEnabled.Roll) !== 0,
    set: (val) => {
        if (val) {
            fcStore.psasConfig.psas_trim_enabled_mask |= TrimmingEnabled.Roll;
        } else {
            fcStore.psasConfig.psas_trim_enabled_mask &= ~TrimmingEnabled.Roll;
        }
    },
});

const psasTrimmingPitchEnabled = computed({
    get: () => (fcStore.psasConfig.psas_trim_enabled_mask & TrimmingEnabled.Pitch) !== 0,
    set: (val) => {
        if (val) {
            fcStore.psasConfig.psas_trim_enabled_mask |= TrimmingEnabled.Pitch;
        } else {
            fcStore.psasConfig.psas_trim_enabled_mask &= ~TrimmingEnabled.Pitch;
        }
    },
});

const psasTrimmingYawEnabled = computed({
    get: () => (fcStore.psasConfig.psas_trim_enabled_mask & TrimmingEnabled.Yaw) !== 0,
    set: (val) => {
        if (val) {
            fcStore.psasConfig.psas_trim_enabled_mask |= TrimmingEnabled.Yaw;
        } else {
            fcStore.psasConfig.psas_trim_enabled_mask &= ~TrimmingEnabled.Yaw;
        }
    },
});

const psasTrimmingLowpassTime = computed({
    get: () => fcStore.psasConfig.psas_trim_lowpass_time,
    set: (val) => {
        fcStore.psasConfig.psas_trim_lowpass_time = val;
    },
});

const psasTrimmingStickDeadband = computed({
    get: () => fcStore.psasConfig.psas_trim_deadband,
    set: (val) => {
        fcStore.psasConfig.psas_trim_deadband = val;
    },
});

const psasTrimmingRate = computed({
    get: () => fcStore.psasConfig.psas_trim_rate,
    set: (val) => {
        fcStore.psasConfig.psas_trim_rate = val;
    },
});

const psasTrimmingLimit = computed({
    get: () => fcStore.psasConfig.psas_trim_limit,
    set: (val) => {
        fcStore.psasConfig.psas_trim_limit = val;
    },
});

const psasTrimmingTauReset = computed({
    get: () => fcStore.psasConfig.psas_trim_tau_reset,
    set: (val) => {
        fcStore.psasConfig.psas_trim_tau_reset = val;
    },
});

// PSAS config - reactive reference
const chartCurves = computed(() => {
    const curvesState: PsasCurvesState = {
        showMain: true,
        mainActive: psasSpeedCurvesMainEnabled.value,
        showStick: true,
        stickActive: psasSpeedCurvesPilotEnabled.value,
        showRollStick: true,
        rollStickActive: psasSpeedCurvesPilotRollEnabled.value,
    };
    return getPsasHyperbolicCurves(fcStore.psasConfig, curvesState);
});
</script>
