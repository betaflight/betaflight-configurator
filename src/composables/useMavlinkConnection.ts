/*
 * This file is part of Betaflight.
 *
 * Betaflight is free software. You can redistribute this software
 * and/or modify this software under the terms of the GNU General
 * Public License as published by the Free Software Foundation,
 * either version 3 of the License, or (at your option) any later
 * version.
 *
 * Betaflight is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 *
 * See the GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public
 * License along with this software.
 *
 * If not, see <http://www.gnu.org/licenses/>.
 */

import { computed, ref, watch } from "vue";
import { get as getConfig, set as setConfig } from "../js/ConfigStorage";
import { serial, type SerialDevice } from "../js/serial";
import { mavlinkTransportKind } from "../js/protocols/mavlink/transport";
import { isAndroid, isTauri } from "../js/utils/checkCompatibility";
import { useMavlinkStore } from "../stores/mavlink";

/** Rates MAVLink radios and receivers commonly run at: SiK 57600, SITL and most UARTs 115200, ELRS up to 460800. */
export const MAVLINK_BAUD_RATES: readonly number[] = [57600, 115200, 230400, 460800, 921600];
const DEFAULT_BAUD_RATE = 57600;
/** SITL serves UART2, where MAVLink usually goes, on this port; a browser reaches it through websockify. */
const DEFAULT_TARGET = isTauri() || isAndroid() ? "tcp://127.0.0.1:5762" : "ws://127.0.0.1:5862";

const TARGET_KEY = "mavlinkTarget";
const BAUD_KEY = "mavlinkBaudRate";

/** The MAVLink connection panel's state: where to connect, the serial ports on offer, and the link actions. */
export function useMavlinkConnection() {
    const mavlink = useMavlinkStore();

    const stored = getConfig([TARGET_KEY, BAUD_KEY]) as Record<string, unknown>;
    const target = ref<string>(typeof stored[TARGET_KEY] === "string" ? stored[TARGET_KEY] : DEFAULT_TARGET);
    const baudRate = ref<number>(typeof stored[BAUD_KEY] === "number" ? stored[BAUD_KEY] : DEFAULT_BAUD_RATE);
    const ports = ref<SerialDevice[]>([]);
    const error = ref<string | null>(null);

    watch(target, (value) => setConfig({ [TARGET_KEY]: value }));
    watch(baudRate, (value) => setConfig({ [BAUD_KEY]: value }));

    const isSerialTarget = computed(() => mavlinkTransportKind(target.value.trim()) === "serial");
    /** A browser has no raw TCP; a tcp:// target needs the desktop or Android app. */
    const targetSupported = computed(() => target.value.trim() !== "" && serial.canOpen(target.value.trim()));
    const connected = computed(() => mavlink.status === "connected");
    const connecting = computed(() => mavlink.status === "connecting");

    async function refreshPorts(): Promise<void> {
        ports.value = await serial.getDevices("serial");
    }

    /** Asks the browser or OS for access to another serial port and selects it. */
    async function requestPort(): Promise<void> {
        const device = await serial.requestPermissionDevice(false, "serial");
        await refreshPorts();
        if (device) {
            target.value = device.path;
        }
    }

    async function connect(): Promise<boolean> {
        error.value = null;
        const path = target.value.trim();
        const ok = await mavlink.connect(path, isSerialTarget.value ? { baudRate: baudRate.value } : undefined);
        if (!ok) {
            error.value = path;
        }
        return ok;
    }

    function disconnect(): Promise<void> {
        return mavlink.disconnect();
    }

    return {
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
    };
}
