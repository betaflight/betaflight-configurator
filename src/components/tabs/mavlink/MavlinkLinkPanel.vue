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
    <UiBox type="neutral" :title="$t('mavlinkLinkTitle')" :help="$t('mavlinkLinkHelp')">
        <SettingRow :label="$t('mavlinkTarget')" :help="$t('mavlinkTargetHelp')">
            <!-- The add-port button sits inside the field, so the field is as wide as the select below. -->
            <UInput
                v-model="target"
                :placeholder="$t('mavlinkTargetPlaceholder')"
                :disabled="connected || connecting"
                size="xs"
                class="w-40"
                :ui="{ trailing: 'pe-0.5' }"
                list="mavlink-ports"
                data-testid="mavlink-target"
            >
                <template #trailing>
                    <UButton
                        size="xs"
                        variant="link"
                        icon="i-lucide-plus"
                        :disabled="connected || connecting"
                        :title="$t('mavlinkAddPort')"
                        :aria-label="$t('mavlinkAddPort')"
                        @click="requestPort"
                    />
                </template>
            </UInput>
            <datalist id="mavlink-ports">
                <option v-for="port in ports" :key="port.path" :value="port.path">{{ port.displayName }}</option>
            </datalist>
        </SettingRow>

        <SettingRow v-if="isSerialTarget" :label="$t('mavlinkBaudRate')">
            <USelect
                v-model="baudRate"
                :items="baudItems"
                :disabled="connected || connecting"
                size="xs"
                class="min-w-40"
            />
        </SettingRow>

        <UiBox v-if="!targetSupported && target.trim() !== ''" highlight>
            <p class="text-sm">
                {{ $t("mavlinkTcpUnsupported") }}
            </p>
        </UiBox>
        <p v-if="error" class="text-sm text-error" role="alert">{{ $t("mavlinkConnectFailed", { target: error }) }}</p>
        <UiBox v-if="connected && failsafeState === 'on'" role="note" highlight>
            <p class="text-sm">
                {{ $t("mavlinkGcsFailsafeWarning") }}
            </p>
        </UiBox>

        <div class="flex justify-end">
            <UButton
                v-if="!connected"
                :loading="connecting"
                :disabled="!targetSupported"
                data-testid="mavlink-connect"
                @click="connect"
            >
                {{ connecting ? $t("mavlinkConnecting") : $t("mavlinkConnect") }}
            </UButton>
            <UButton v-else color="neutral" variant="soft" data-testid="mavlink-disconnect" @click="requestDisconnect">
                {{ $t("mavlinkDisconnect") }}
            </UButton>
        </div>

        <Dialog v-model="confirmOpen" :title="$t('mavlinkDisconnectArmedTitle')">
            <p>{{ $t("mavlinkDisconnectArmedBody") }}</p>
            <template #footer>
                <div class="flex gap-2 justify-end">
                    <UButton variant="soft" color="neutral" @click="confirmOpen = false">{{ $t("cancel") }}</UButton>
                    <UButton color="error" data-testid="mavlink-disconnect-confirm" @click="confirmDisconnect">
                        {{ $t("mavlinkDisconnect") }}
                    </UButton>
                </div>
            </template>
        </Dialog>
    </UiBox>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import UiBox from "@/components/elements/UiBox.vue";
import SettingRow from "@/components/elements/SettingRow.vue";
import Dialog from "@/components/elements/Dialog.vue";
import { MAVLINK_BAUD_RATES, useMavlinkConnection } from "@/composables/useMavlinkConnection";
import { useMavlinkGcsFailsafe } from "@/composables/useMavlinkGcsFailsafe";

const {
    target,
    baudRate,
    ports,
    error,
    isSerialTarget,
    targetSupported,
    connected,
    connecting,
    refreshPorts,
    requestPort,
    connect,
    disconnect,
} = useMavlinkConnection();
const { failsafeState, disconnectNeedsConfirm } = useMavlinkGcsFailsafe();

const baudItems = MAVLINK_BAUD_RATES.map((rate) => ({ label: String(rate), value: rate }));
const confirmOpen = ref(false);

function requestDisconnect(): void {
    // Closing the link in flight is what the GCS-loss failsafe acts on, so ask first.
    if (disconnectNeedsConfirm.value) {
        confirmOpen.value = true;
    } else {
        void disconnect();
    }
}

function confirmDisconnect(): void {
    confirmOpen.value = false;
    void disconnect();
}

onMounted(() => {
    void refreshPorts();
});
</script>
