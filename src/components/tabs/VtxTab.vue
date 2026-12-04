<template>
    <BaseTab tab-name="vtx">
        <div class="content_wrapper">
            <!-- Title -->
            <div class="tab_title" v-html="$t('tabVtx')"></div>
            <WikiButton docUrl="vtx" />

            <div class="mt-4 flex flex-wrap items-start gap-4">
                <!-- Help note -->
                <UiBox highlight v-show="vtxSupported" class="mt-3 w-full sm:max-w-xl">
                    <p v-html="$t('vtxHelp')"></p>
                </UiBox>

                <!-- Not supported: guidance depends on where this firmware sets the VTX protocol and port -->
                <UiBox highlight v-show="!vtxSupported" class="mt-3 w-full sm:w-96">
                    <div v-html="$t(notSupportedMessageKey)"></div>
                </UiBox>

                <!-- Table not configured / factory bands warnings -->
                <UiBox v-show="vtxTableNotConfigured" highlight class="mt-3 w-full sm:w-96">
                    <div v-html="$t('vtxMessageTableNotConfigured')"></div>
                </UiBox>
                <UiBox v-show="factoryBandsNotSupported" highlight class="mt-3 w-full sm:w-96">
                    <div v-html="$t('vtxMessageFactoryBandsNotSupported')"></div>
                </UiBox>

                <!-- Configuration Panel -->
                <UiBox
                    v-show="vtxSupported"
                    :title="$t('vtxSelectedMode')"
                    type="neutral"
                    collapsible
                    class="w-full sm:w-fit"
                >
                    <div class="flex flex-col gap-2">
                        <!-- Frequency/Channel toggle -->
                        <SettingRow :label="$t('vtxFrequencyChannel')" :help="$t('vtxFrequencyChannelHelp')">
                            <USwitch v-model="frequencyMode" size="xs" />
                        </SettingRow>

                        <!-- Band select -->
                        <SettingRow v-show="!frequencyMode" :label="$t('vtxBand')" :help="$t('vtxBandHelp')">
                            <USelect v-model="vtxConfig.vtx_band" :items="bandOptions" class="w-32" />
                        </SettingRow>

                        <!-- Channel select -->
                        <SettingRow v-show="!frequencyMode" :label="$t('vtxChannel')" :help="$t('vtxChannelHelp')">
                            <USelect v-model="vtxConfig.vtx_channel" :items="channelOptions" class="w-32" />
                        </SettingRow>

                        <!-- Frequency input -->
                        <SettingRow v-show="frequencyMode" :label="$t('vtxFrequency')" :help="$t('vtxFrequencyHelp')">
                            <UInputNumber
                                v-model="vtxConfig.vtx_frequency"
                                :min="64"
                                :max="5999"
                                :step="1"
                                :format-options="{ useGrouping: false }"
                                size="xs"
                                orientation="vertical"
                                class="w-20"
                            />
                        </SettingRow>

                        <!-- Power select -->
                        <SettingRow :label="$t('vtxPower')" :help="$t('vtxPowerHelp')">
                            <USelect v-model="vtxConfig.vtx_power" :items="powerOptions" class="w-32" />
                        </SettingRow>

                        <!-- Pit mode -->
                        <SettingRow :label="$t('vtxPitMode')" :help="$t('vtxPitModeHelp')">
                            <USwitch v-model="vtxConfig.vtx_pit_mode" size="xs" />
                        </SettingRow>

                        <!-- Pit mode frequency -->
                        <SettingRow :label="$t('vtxPitModeFrequency')" :help="$t('vtxPitModeFrequencyHelp')">
                            <UInputNumber
                                v-model="vtxConfig.vtx_pit_mode_frequency"
                                :min="0"
                                :max="5999"
                                :step="1"
                                :format-options="{ useGrouping: false }"
                                size="xs"
                                orientation="vertical"
                                class="w-20"
                            />
                        </SettingRow>

                        <!-- Low power disarm -->
                        <SettingRow :label="$t('vtxLowPowerDisarm')" :help="$t('vtxLowPowerDisarmHelp')">
                            <USelect
                                v-model="vtxConfig.vtx_low_power_disarm"
                                :items="lowPowerDisarmOptions"
                                class="w-36"
                            />
                        </SettingRow>
                    </div>
                </UiBox>

                <!-- VTX Info Panel -->
                <UiBox
                    v-show="vtxSupported"
                    :title="$t('vtxActualState')"
                    type="neutral"
                    collapsible
                    class="w-full sm:w-80"
                >
                    <div class="flex flex-col text-xs">
                        <div class="flex justify-between py-1.5 border-b border-(--ui-border)">
                            <span v-html="$t('vtxDeviceReady')"></span>
                            <span class="colorToggle" :class="{ ready: deviceReady }">{{ deviceReadyText }}</span>
                        </div>
                        <div class="flex justify-between py-1.5 border-b border-(--ui-border)">
                            <span v-html="$t('vtxType')"></span>
                            <span>{{ vtxTypeString }}</span>
                        </div>
                        <div class="flex justify-between py-1.5 border-b border-(--ui-border)">
                            <span v-html="$t('vtxBand')"></span>
                            <span>{{ bandDescription }}</span>
                        </div>
                        <div class="flex justify-between py-1.5 border-b border-(--ui-border)">
                            <span v-html="$t('vtxChannel')"></span>
                            <span>{{ vtxConfig.vtx_channel }}</span>
                        </div>
                        <div class="flex justify-between py-1.5 border-b border-(--ui-border)">
                            <span v-html="$t('vtxFrequency')"></span>
                            <span>{{ vtxConfig.vtx_frequency }}</span>
                        </div>
                        <div class="flex justify-between py-1.5 border-b border-(--ui-border)">
                            <span v-html="$t('vtxPower')"></span>
                            <span>{{ powerDescription }}</span>
                        </div>
                        <div class="flex justify-between py-1.5 border-b border-(--ui-border)">
                            <span v-html="$t('vtxPitMode')"></span>
                            <span>{{ pitModeDescription }}</span>
                        </div>
                        <div class="flex justify-between py-1.5 border-b border-(--ui-border)">
                            <span v-html="$t('vtxPitModeFrequency')"></span>
                            <span>{{ vtxConfig.vtx_pit_mode_frequency }}</span>
                        </div>
                        <div class="flex justify-between py-1.5">
                            <span v-html="$t('vtxLowPowerDisarm')"></span>
                            <span>{{ lowPowerDisarmDescription }}</span>
                        </div>
                    </div>
                </UiBox>

                <!-- Device: protocol and port stay reachable before a VTX answers -->
                <UiBox
                    v-if="vtxPortAvailable"
                    :title="$t('vtxDeviceSetup')"
                    type="neutral"
                    collapsible
                    class="w-full sm:w-fit"
                >
                    <div class="flex flex-col gap-2">
                        <SettingRow :label="$t('vtxProtocol')" :help="$t('vtxProtocolHelp')">
                            <USelect
                                :model-value="vtxProtocol ?? undefined"
                                @update:model-value="(v: string) => (vtxProtocol = v)"
                                :items="vtxProtocolOptions"
                                class="w-36"
                            />
                        </SettingRow>

                        <SettingRow
                            :label="$t('vtxSerialPort')"
                            :help="vtxPortFollowsOsd ? $t('vtxSerialPortMspHelp') : $t('vtxSerialPortHelp')"
                        >
                            <USelect
                                :model-value="vtxPortShown"
                                @update:model-value="(v: number) => (vtxPortIdentifier = v)"
                                :items="vtxPortOptions"
                                :disabled="!vtxPortWritable || vtxPortFollowsOsd"
                                class="min-w-40"
                            />
                        </SettingRow>
                    </div>
                </UiBox>

                <!-- VTX Table -->
                <div class="max-w-full overflow-x-auto">
                    <UiBox :title="$t('vtxTable')" type="neutral" collapsible class="w-fit">
                        <div class="flex flex-col gap-4">
                            <!-- Bands and channels count -->
                            <div class="flex flex-wrap items-end gap-4">
                                <div class="flex flex-col gap-1">
                                    <div class="flex items-center gap-1">
                                        <span class="text-xs" v-html="$t('vtxTableBands')"></span>
                                        <HelpIcon :text="$t('vtxTableBandsHelp')" />
                                    </div>
                                    <UInputNumber
                                        :model-value="vtxConfig.vtx_table_bands"
                                        @update:model-value="setTableBands"
                                        :min="0"
                                        :max="8"
                                        :step="1"
                                        :format-options="{ useGrouping: false }"
                                        size="xs"
                                        orientation="vertical"
                                        class="w-14"
                                    />
                                </div>
                                <div class="flex flex-col gap-1">
                                    <div class="flex items-center gap-1">
                                        <span class="text-xs" v-html="$t('vtxTableChannels')"></span>
                                        <HelpIcon :text="$t('vtxTableBandsChannelsHelp')" />
                                    </div>
                                    <UInputNumber
                                        :model-value="vtxConfig.vtx_table_channels"
                                        @update:model-value="setTableChannels"
                                        :min="0"
                                        :max="8"
                                        :step="1"
                                        :format-options="{ useGrouping: false }"
                                        size="xs"
                                        orientation="vertical"
                                        class="w-14"
                                    />
                                </div>
                            </div>

                            <!-- Bands/Channels table -->
                            <div v-if="vtxConfig.vtx_table_bands > 0 && vtxConfig.vtx_table_channels > 0">
                                <div class="flex items-center gap-1 mb-2">
                                    <HelpIcon :text="$t('vtxTableBandsChannelsTableHelp')" />
                                </div>
                                <div class="grid gap-x-2 gap-y-1 items-center" :style="bandGridStyle">
                                    <!-- Header -->
                                    <div
                                        class="text-xs font-semibold text-center"
                                        v-html="$t('vtxTableBandTitleName')"
                                    ></div>
                                    <div
                                        class="text-xs font-semibold text-center"
                                        v-html="$t('vtxTableBandTitleLetter')"
                                    ></div>
                                    <div
                                        v-if="factoryBandsSupported"
                                        class="text-xs font-semibold text-center"
                                        v-html="$t('vtxTableBandTitleFactory')"
                                    ></div>
                                    <div
                                        v-for="ch in vtxConfig.vtx_table_channels"
                                        :key="'hdr-ch-' + ch"
                                        class="text-xs font-semibold text-center"
                                    >
                                        {{ ch }}
                                    </div>
                                    <div></div>

                                    <!-- Band rows -->
                                    <template v-for="bandIdx in vtxConfig.vtx_table_bands" :key="'band-' + bandIdx">
                                        <div>
                                            <UInput
                                                :model-value="getBandName(bandIdx)"
                                                @update:model-value="setBandName(bandIdx, String($event).toUpperCase())"
                                                @blur="setBandName(bandIdx, getBandName(bandIdx).trim())"
                                                maxlength="8"
                                                size="xs"
                                                class="uppercase"
                                            />
                                        </div>
                                        <div>
                                            <UInput
                                                :model-value="getBandLetter(bandIdx)"
                                                @update:model-value="
                                                    setBandLetter(bandIdx, String($event).toUpperCase())
                                                "
                                                @blur="setBandLetter(bandIdx, getBandLetter(bandIdx).trim())"
                                                maxlength="1"
                                                size="xs"
                                                class="uppercase w-8"
                                            />
                                        </div>
                                        <div v-if="factoryBandsSupported" class="flex justify-center">
                                            <USwitch
                                                size="xs"
                                                :model-value="getBandFactory(bandIdx)"
                                                @update:model-value="setBandFactory(bandIdx, $event)"
                                            />
                                        </div>
                                        <div
                                            v-for="chIdx in vtxConfig.vtx_table_channels"
                                            :key="'band-' + bandIdx + '-ch-' + chIdx"
                                        >
                                            <UInputNumber
                                                :model-value="getBandChannelFreq(bandIdx, chIdx)"
                                                @update:model-value="setBandChannelFreq(bandIdx, chIdx, $event)"
                                                :min="0"
                                                :max="5999"
                                                :step="1"
                                                :format-options="{ useGrouping: false }"
                                                size="xs"
                                                orientation="vertical"
                                                class="w-full"
                                            />
                                        </div>
                                        <div
                                            class="text-xs text-dimmed whitespace-nowrap"
                                            v-html="$t('vtxBand_X', { bandName: bandIdx })"
                                        ></div>
                                    </template>
                                </div>
                            </div>

                            <!-- Power levels count -->
                            <div class="flex flex-col gap-1">
                                <div class="flex items-center gap-1">
                                    <span class="text-xs" v-html="$t('vtxTablePowerLevels')"></span>
                                    <HelpIcon :text="$t('vtxTablePowerLevelsHelp')" />
                                </div>
                                <UInputNumber
                                    :model-value="vtxConfig.vtx_table_powerlevels"
                                    @update:model-value="setTablePowerLevels"
                                    :min="0"
                                    :max="8"
                                    :step="1"
                                    :format-options="{ useGrouping: false }"
                                    size="xs"
                                    orientation="vertical"
                                    class="w-14"
                                />
                            </div>

                            <!-- Power levels table -->
                            <div v-if="vtxConfig.vtx_table_powerlevels > 0">
                                <div class="flex items-center gap-1 mb-2">
                                    <HelpIcon :text="$t('vtxTablePowerLevelsTableHelp')" />
                                </div>
                                <div class="grid gap-x-2 gap-y-1 items-center" :style="powerGridStyle">
                                    <!-- Header -->
                                    <div
                                        v-for="i in vtxConfig.vtx_table_powerlevels"
                                        :key="'pl-hdr-' + i"
                                        class="text-xs font-semibold text-center"
                                    >
                                        {{ i }}
                                    </div>
                                    <div></div>

                                    <!-- Values row -->
                                    <div v-for="i in vtxConfig.vtx_table_powerlevels" :key="'pl-val-' + i">
                                        <UInputNumber
                                            :model-value="getPowerLevelValue(i)"
                                            @update:model-value="setPowerLevelValue(i, $event)"
                                            :min="0"
                                            :max="65535"
                                            :step="1"
                                            :format-options="{ useGrouping: false }"
                                            size="xs"
                                            orientation="vertical"
                                            class="w-full"
                                        />
                                    </div>
                                    <div
                                        class="text-xs text-dimmed whitespace-nowrap"
                                        v-html="$t('vtxTablePowerLevelsValue')"
                                    ></div>

                                    <!-- Labels row -->
                                    <div v-for="i in vtxConfig.vtx_table_powerlevels" :key="'pl-lbl-' + i">
                                        <UInput
                                            :model-value="getPowerLevelLabel(i)"
                                            @update:model-value="setPowerLevelLabel(i, String($event).toUpperCase())"
                                            @blur="setPowerLevelLabel(i, getPowerLevelLabel(i).trim())"
                                            maxlength="3"
                                            size="xs"
                                            class="uppercase w-full"
                                        />
                                    </div>
                                    <div
                                        class="text-xs text-dimmed whitespace-nowrap"
                                        v-html="$t('vtxTablePowerLevelsLabel')"
                                    ></div>
                                </div>
                            </div>
                        </div>
                    </UiBox>
                </div>
            </div>

            <!-- Save pending warning -->
            <UiBox highlight v-show="savePending">
                <div v-html="$t('vtxMessageVerifyTable')"></div>
            </UiBox>
        </div>

        <!-- Toolbar -->
        <div class="content_toolbar toolbar_fixed_bottom">
            <UFieldGroup orientation="horizontal">
                <UButton :label="$t('loadFromFile')" :disabled="isSaving" @click="loadJsonFile" variant="soft" />
                <UDropdownMenu v-slot="{ open }" :items="loadMenuItems" :content="{ align: 'end', side: 'top' }">
                    <UButton
                        :icon="open ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
                        :aria-label="$t('vtxButtonLoadOptions')"
                        :disabled="isSaving"
                        square
                        variant="soft"
                    />
                </UDropdownMenu>
            </UFieldGroup>
            <UFieldGroup orientation="horizontal">
                <UButton :label="$t('saveToFile')" :disabled="isSaving" @click="saveJsonFile" variant="soft" />
                <UDropdownMenu v-slot="{ open }" :items="saveFileMenuItems" :content="{ align: 'end', side: 'top' }">
                    <UButton
                        :icon="open ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
                        :aria-label="$t('vtxButtonSaveFileOptions')"
                        :disabled="isSaving"
                        square
                        variant="soft"
                    />
                </UDropdownMenu>
            </UFieldGroup>
            <UButton :label="$t('save')" :disabled="saveButtonDisabled" :loading="isSaving" @click="handleSave" />
        </div>
    </BaseTab>
</template>

<script lang="ts">
import { defineComponent, onMounted, computed } from "vue";
import BaseTab from "./BaseTab.vue";
import WikiButton from "../elements/WikiButton.vue";
import UiBox from "../elements/UiBox.vue";
import HelpIcon from "../elements/HelpIcon.vue";
import SettingRow from "../elements/SettingRow.vue";
import { i18n } from "../../js/localization";
import { useVtx } from "../../composables/useVtx";
import { useInterval } from "../../composables/useInterval";
import { useSaving } from "../../composables/useSaving";
import { useFeaturePort } from "@/composables/ports/useFeaturePort";
import { usePortConflicts } from "@/composables/ports/usePortConflicts";
import { usePortsReadOnly } from "@/composables/ports/usePortsReadOnly";
import { PORT_NONE } from "@/composables/ports/portNames";
import { useTranslation } from "i18next-vue";
import { registerTabSave } from "@/js/unsaved_changes";

export default defineComponent({
    name: "VtxTab",
    components: {
        BaseTab,
        WikiButton,
        UiBox,
        HelpIcon,
        SettingRow,
    },
    setup() {
        const { t } = useTranslation();

        const {
            MAX_POWERLEVEL_VALUES,
            MAX_BAND_VALUES,
            MAX_BAND_CHANNELS_VALUES,
            savePending,
            factoryBandsSupported,
            frequencyMode,
            vtxConfig,
            bandList,
            powerLevelList,
            deviceReady,
            vtxTypeString,
            saveButtonDisabled: vtxConfigSaveDisabled,
            vtxSupported,
            vtxTableNotConfigured,
            factoryBandsNotSupported,
            bandOptions,
            channelOptions,
            powerOptions,
            bandDescription,
            powerDescription,
            pitModeDescription,
            lowPowerDisarmDescription,
            deviceReadyText,
            loadVtxConfig,
            updateDeviceStatus,
            saveVtx,
            saveJsonFile,
            saveLuaFile,
            loadJsonFile,
            loadClipboardJson,
            onVtxTableChange,
        } = useVtx();

        const { addInterval } = useInterval();
        const { isSaving, runSave } = useSaving();

        // The mask bit a VTX claims is chosen by its protocol, so all three are its own.
        const {
            available: vtxPortAvailable,
            writable: vtxPortWritable,
            options: vtxPortOptions,
            selectedIdentifier: vtxPortIdentifier,
            changed: vtxPortChanged,
            conflict: vtxPortConflict,
            load: loadVtxPort,
            write: writeVtxPort,
            markSaved: markVtxPortSaved,
            selectedProtocol: vtxProtocol,
            protocolOptions: vtxProtocolValues,
        } = useFeaturePort({
            setting: "vtx_uart",
            protocol: { setting: "vtx_type" },
        });

        const { confirmPortConflicts } = usePortConflicts(() => [vtxPortConflict]);

        // An MSP VTX answers on the goggles' MSP link rather than a port of its own, so the
        // firmware falls back to the OSD's UART and the row follows the OSD tab, read-only.
        const { selectedIdentifier: osdPortIdentifier, load: loadOsdPort } = useFeaturePort({
            setting: "osd_uart",
        });

        const mspVtx = computed(() => vtxProtocol.value === "MSP");
        const vtxPortShown = computed(() =>
            mspVtx.value && vtxPortIdentifier.value === PORT_NONE ? osdPortIdentifier.value : vtxPortIdentifier.value,
        );

        // Only the fallback is locked: an MSP VTX with no port of its own rides
        // the OSD's UART, which is assigned on the OSD tab. A dedicated port
        // stays editable whatever the protocol.
        const vtxPortFollowsOsd = computed(
            () => mspVtx.value && vtxPortIdentifier.value === PORT_NONE && osdPortIdentifier.value !== PORT_NONE,
        );

        // Before API 1.49 the protocol and port are serial functions on the Ports tab. From 1.49 they
        // are settings shown in the device box below; if it is missing, vtx_uart could not be read:
        // the build lacks VTX support or the CLI read failed, and this cannot tell which.
        const portsReadOnly = usePortsReadOnly();
        const notSupportedMessageKey = computed(() => {
            if (!portsReadOnly.value) {
                return "vtxMessageNotSupportedPortsTab";
            }
            return vtxPortAvailable.value ? "vtxMessageNotSupported" : "vtxMessageNotSupportedPortUnreadable";
        });

        // vtxDevType_e keeps index 2 open, so the firmware lookup names it RESERVED.
        const vtxProtocolOptions = computed(() => vtxProtocolValues.value.filter(({ value }) => value !== "RESERVED"));

        // A port-only change still has to enable Save; the VTX config's own dirty state cannot see it.
        const saveButtonDisabled = computed(() => vtxConfigSaveDisabled.value && !vtxPortChanged.value);

        const lowPowerDisarmOptions = computed(() => [
            { value: 0, label: t("vtxLowPowerDisarmOption_0") },
            { value: 1, label: t("vtxLowPowerDisarmOption_1") },
            { value: 2, label: t("vtxLowPowerDisarmOption_2") },
        ]);

        // Dynamic grid column styles for band and power tables
        const bandGridStyle = computed(() => {
            const cols = ["minmax(5rem,auto)", "2.5rem"];
            if (factoryBandsSupported.value) {
                cols.push("2.5rem");
            }
            const channelCount = vtxConfig.vtx_table_channels || 0;
            for (let i = 0; i < channelCount; i++) {
                cols.push("minmax(4rem,auto)");
            }
            cols.push("auto");
            return { gridTemplateColumns: cols.join(" ") };
        });

        const powerGridStyle = computed(() => {
            const count = vtxConfig.vtx_table_powerlevels || 0;
            const cols = new Array(count).fill("minmax(5rem,1fr)");
            cols.push("auto");
            return { gridTemplateColumns: cols.join(" ") };
        });

        const loadMenuItems = computed(() => [
            [
                {
                    label: t("loadFromFile"),
                    icon: "i-lucide-hard-drive-download",
                    disabled: isSaving.value,
                    onSelect: loadJsonFile,
                },
                {
                    label: t("loadFromClipboard"),
                    icon: "i-lucide-clipboard-paste",
                    disabled: isSaving.value,
                    onSelect: loadClipboardJson,
                },
            ],
        ]);

        const saveFileMenuItems = computed(() => [
            [
                {
                    label: t("saveToFile"),
                    icon: "i-lucide-hard-drive-upload",
                    disabled: isSaving.value,
                    onSelect: saveJsonFile,
                },
                {
                    label: t("vtxButtonSaveLua"),
                    icon: "i-lucide-file-code",
                    disabled: isSaving.value,
                    onSelect: saveLuaFile,
                },
            ],
        ]);

        onMounted(async () => {
            await loadVtxConfig();
            await loadVtxPort();
            await loadOsdPort();
            addInterval("vtx_device_status_pull", updateDeviceStatus, 1000);
            i18n.localizePage();
        });

        const handleSave = async () => {
            // Warn before a pick that would take a port from another feature; a cancel here
            // leaves the save untouched, before anything has been written to the FC, and counts
            // as not saved.
            if (!(await confirmPortConflicts())) {
                return false;
            }

            return runSave(async () => {
                await saveVtx(writeVtxPort);
                // saveVtx throws before here when the persist fails, so the change stays marked.
                markVtxPortSaved();
                await loadVtxConfig();
                await loadVtxPort();
                await loadOsdPort();
            });
        };
        registerTabSave(() => handleSave());

        // --- VTX Table count setters (with change tracking) ---

        function setTableBands(value: number | null) {
            const count = Math.min(MAX_BAND_VALUES, Math.max(0, Number.parseInt(String(value)) || 0));
            vtxConfig.vtx_table_bands = count;
            for (let i = 1; i <= count; i++) {
                ensureBandExists(i);
                ensureBandFrequencies(i, vtxConfig.vtx_table_channels);
            }
            onVtxTableChange();
        }

        function setTableChannels(value: number | null) {
            const count = Math.min(MAX_BAND_CHANNELS_VALUES, Math.max(0, Number.parseInt(String(value)) || 0));
            vtxConfig.vtx_table_channels = count;
            for (let i = 1; i <= vtxConfig.vtx_table_bands; i++) {
                ensureBandExists(i);
                ensureBandFrequencies(i, count);
            }
            onVtxTableChange();
        }

        function setTablePowerLevels(value: number | null) {
            const count = Math.min(MAX_POWERLEVEL_VALUES, Math.max(0, Number.parseInt(String(value)) || 0));
            vtxConfig.vtx_table_powerlevels = count;
            for (let i = 1; i <= count; i++) {
                ensurePowerLevelExists(i);
            }
            onVtxTableChange();
        }

        // --- Band table accessors ---

        function ensureBandExists(bandIdx: number) {
            const idx = bandIdx - 1;
            if (!bandList[idx]) {
                bandList[idx] = {
                    vtxtable_band_number: bandIdx,
                    vtxtable_band_name: "",
                    vtxtable_band_letter: "",
                    vtxtable_band_is_factory_band: false,
                    vtxtable_band_frequencies: [],
                };
            }
        }

        function ensureBandFrequencies(bandIdx: number, channelCount: number) {
            const freqs = bandList[bandIdx - 1].vtxtable_band_frequencies;
            while (freqs.length < channelCount) {
                freqs.push(0);
            }
        }

        function getBandName(bandIdx: number) {
            return bandList[bandIdx - 1]?.vtxtable_band_name ?? "";
        }

        function setBandName(bandIdx: number, value: string) {
            ensureBandExists(bandIdx);
            bandList[bandIdx - 1].vtxtable_band_name = value;
            onVtxTableChange();
        }

        function getBandLetter(bandIdx: number) {
            return bandList[bandIdx - 1]?.vtxtable_band_letter ?? "";
        }

        function setBandLetter(bandIdx: number, value: string) {
            ensureBandExists(bandIdx);
            bandList[bandIdx - 1].vtxtable_band_letter = value;
            onVtxTableChange();
        }

        function getBandFactory(bandIdx: number) {
            return bandList[bandIdx - 1]?.vtxtable_band_is_factory_band ?? false;
        }

        function setBandFactory(bandIdx: number, value: boolean) {
            ensureBandExists(bandIdx);
            bandList[bandIdx - 1].vtxtable_band_is_factory_band = value;
            onVtxTableChange();
        }

        function getBandChannelFreq(bandIdx: number, chIdx: number) {
            return bandList[bandIdx - 1]?.vtxtable_band_frequencies?.[chIdx - 1] ?? 0;
        }

        function setBandChannelFreq(bandIdx: number, chIdx: number, value: number | null) {
            ensureBandExists(bandIdx);
            const freqs = bandList[bandIdx - 1].vtxtable_band_frequencies;
            while (freqs.length < chIdx) {
                freqs.push(0);
            }
            freqs[chIdx - 1] = Number.parseInt(String(value)) || 0;
            onVtxTableChange();
        }

        // --- Power level table accessors ---

        function ensurePowerLevelExists(idx: number) {
            const i = idx - 1;
            if (!powerLevelList[i]) {
                powerLevelList[i] = {
                    vtxtable_powerlevel_number: idx,
                    vtxtable_powerlevel_value: 0,
                    vtxtable_powerlevel_label: "",
                };
            }
        }

        function getPowerLevelValue(idx: number) {
            return powerLevelList[idx - 1]?.vtxtable_powerlevel_value ?? 0;
        }

        function setPowerLevelValue(idx: number, value: number | null) {
            ensurePowerLevelExists(idx);
            powerLevelList[idx - 1].vtxtable_powerlevel_value = Number.parseInt(String(value)) || 0;
            onVtxTableChange();
        }

        function getPowerLevelLabel(idx: number) {
            return powerLevelList[idx - 1]?.vtxtable_powerlevel_label ?? "";
        }

        function setPowerLevelLabel(idx: number, value: string) {
            ensurePowerLevelExists(idx);
            powerLevelList[idx - 1].vtxtable_powerlevel_label = value;
            onVtxTableChange();
        }

        return {
            // State
            vtxPortAvailable,
            vtxPortWritable,
            vtxPortOptions,
            vtxPortIdentifier,
            vtxProtocol,
            vtxProtocolOptions,
            vtxPortFollowsOsd,
            vtxPortShown,
            notSupportedMessageKey,
            savePending,
            factoryBandsSupported,
            frequencyMode,
            vtxConfig,
            deviceReady,
            vtxTypeString,
            saveButtonDisabled,
            isSaving,

            // Computed
            vtxSupported,
            vtxTableNotConfigured,
            factoryBandsNotSupported,
            bandOptions,
            channelOptions,
            powerOptions,
            lowPowerDisarmOptions,
            bandDescription,
            powerDescription,
            pitModeDescription,
            lowPowerDisarmDescription,
            deviceReadyText,
            bandGridStyle,
            powerGridStyle,
            loadMenuItems,
            saveFileMenuItems,

            // Actions
            handleSave,
            saveJsonFile,
            saveLuaFile,
            loadJsonFile,
            loadClipboardJson,

            // Table count setters
            setTableBands,
            setTableChannels,
            setTablePowerLevels,

            // Band table accessors
            getBandName,
            setBandName,
            getBandLetter,
            setBandLetter,
            getBandFactory,
            setBandFactory,
            getBandChannelFreq,
            setBandChannelFreq,

            // Power level table accessors
            getPowerLevelValue,
            setPowerLevelValue,
            getPowerLevelLabel,
            setPowerLevelLabel,
        };
    },
});
</script>
