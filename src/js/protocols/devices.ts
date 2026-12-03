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

import BuildApi from "../BuildApi";
import { get as getConfig, set as setConfig } from "../ConfigStorage";

/** A Bluetooth serial module: the GATT service it exposes and the characteristics to talk through. */
export interface BluetoothDeviceProfile {
    name: string;
    serviceUuid: string;
    writeCharacteristic: string;
    readCharacteristic: string;
    /** The module corrupts MSP frames often enough that CRC failures are expected. */
    susceptibleToCrcCorruption?: boolean;
}

/** A USB device by its vendor and product id. */
export interface UsbDeviceId {
    vendorId: number;
    productId: number;
}

/** A USB device id spelled the way the Web Serial API's port filters take it. */
export interface WebSerialFilter {
    usbVendorId: number;
    usbProductId: number;
}

const STORAGE_KEY = "device-filters";

// A 16-bit Bluetooth SIG identifier expanded against the Base UUID.
const bt16 = (id: string) => `0000${id}-0000-1000-8000-00805f9b34fb`;

/**
 * @param uuids - service, write and read, in that order.
 * @param extra - additional per-profile flags.
 */
const profile = (
    name: string,
    [service, write, read]: readonly [string, string, string],
    extra: Partial<BluetoothDeviceProfile> = {},
): BluetoothDeviceProfile => ({
    name,
    serviceUuid: service,
    writeCharacteristic: write,
    readCharacteristic: read,
    ...extra,
});

// Nordic UART is a vendor 128-bit service rather than a SIG identifier.
const NORDIC_UART = [
    "6e400001-b5a3-f393-e0a9-e50e24dcca9e",
    "6e400002-b5a3-f393-e0a9-e50e24dcca9e",
    "6e400003-b5a3-f393-e0a9-e50e24dcca9e",
] as const;

// Order matters: a board exposing more than one of these services matches the first
// entry that resolves, so the SpeedyBee variants are listed in the order the Android
// native implementation prefers them.
const defaultBluetoothDevices: BluetoothDeviceProfile[] = [
    profile("CC2541", [bt16("ffe0"), bt16("ffe1"), bt16("ffe2")], { susceptibleToCrcCorruption: true }),
    profile("HC-05", [bt16("1101"), bt16("1101"), bt16("1101")]),
    profile("HM-10", [bt16("ffe1"), bt16("ffe1"), bt16("ffe1")]),
    profile("HM-11", NORDIC_UART),
    profile("Nordic NRF", NORDIC_UART),
    profile("SpeedyBee FF00", [bt16("00ff"), bt16("ff01"), bt16("ff02")]),
    profile("SpeedyBee V2", [bt16("abf0"), bt16("abf1"), bt16("abf2")]),
    profile("SpeedyBee V1", [bt16("1000"), bt16("1001"), bt16("1002")]),
    profile("DroneBridge", [bt16("db32"), bt16("db33"), bt16("db34")]),
];

/** A characteristic of a profile's service, as far as choosing which way data flows through it. */
export interface CharacteristicCapabilities {
    uuid: string;
    writable: boolean;
    notifies: boolean;
}

/**
 * Chooses the characteristics to write to and subscribe to. Modules disagree on which way round a
 * profile's two characteristics go (Nordic UART clones in particular), so each direction takes the
 * first of the two that can carry it, the profile's own choice first. Many CC2541 modules (HM-10
 * firmware, MLT-BT05, T-Motor's TMFC) share the FFE0 service with the CC2541 profile but carry both
 * directions on FFE1 and have no FFE2.
 */
export function pickCharacteristics(
    profile: Pick<BluetoothDeviceProfile, "writeCharacteristic" | "readCharacteristic">,
    characteristics: readonly CharacteristicCapabilities[],
): { write: string; read: string } | null {
    const find = (uuids: string[], can: (c: CharacteristicCapabilities) => boolean) =>
        uuids.map((uuid) => characteristics.find((c) => c.uuid === uuid && can(c))).find(Boolean)?.uuid;
    const { writeCharacteristic: write, readCharacteristic: read } = profile;
    const writeUuid = find([write, read], (c) => c.writable);
    const readUuid = find([read, write], (c) => c.notifies);
    return writeUuid && readUuid ? { write: writeUuid, read: readUuid } : null;
}

const defaultSerialDevices: UsbDeviceId[] = [
    { vendorId: 1027, productId: 24577 }, // FT232R USB UART
    { vendorId: 1155, productId: 12886 }, // STM32 in HID mode
    { vendorId: 1155, productId: 14158 }, // 0483:374e STM Electronics STLink Virtual COM Port (NUCLEO boards)
    { vendorId: 1155, productId: 22336 }, // STM Electronics Virtual COM Port
    { vendorId: 4292, productId: 60000 }, // CP210x
    { vendorId: 4292, productId: 60001 }, // CP210x
    { vendorId: 4292, productId: 60002 }, // CP210x
    { vendorId: 10473, productId: 394 }, // GD32 VCP
    { vendorId: 11836, productId: 22336 }, // AT32 VCP
    { vendorId: 12619, productId: 22336 }, // APM32 VCP
    { vendorId: 11914, productId: 9 }, // Raspberry Pi Pico VCP
    { vendorId: 6790, productId: 29986 }, // CH340 USB-to-Serial (variant)
    { vendorId: 6790, productId: 29987 }, // CH340 USB-to-Serial
    { vendorId: 6790, productId: 21795 }, // CH341 USB-to-Serial
    { vendorId: 6790, productId: 30084 }, // CH340S USB-to-Serial
    { vendorId: 14743, productId: 22336 }, // X32 VCP
    { vendorId: 14698, productId: 4096 }, // UM32 VCP
    { vendorId: 1027, productId: 24592 }, // FT2232H (also ESP-Prog)
    { vendorId: 1027, productId: 24593 }, // FT4232H
    { vendorId: 1027, productId: 24596 }, // FT232H
    { vendorId: 1027, productId: 24597 }, // FT230X / FT231X
    { vendorId: 4292, productId: 60016 }, // CP2105
    { vendorId: 4292, productId: 60017 }, // CP2108
    { vendorId: 6790, productId: 21971 }, // CH343 USB-to-Serial
    { vendorId: 6790, productId: 21972 }, // CH9102 USB-to-Serial
    { vendorId: 6790, productId: 57861 }, // 1a86:e205 WCH VCP
    { vendorId: 1659, productId: 8963 }, // PL2303
    { vendorId: 1659, productId: 9123 }, // PL2303GC
    { vendorId: 1240, productId: 221 }, // MCP2221
    { vendorId: 1240, productId: 223 }, // MCP2200
    { vendorId: 12346, productId: 4097 }, // ESP32-S3/C3 USB-Serial/JTAG
];

/** A USB device id; without a productId it matches every product of the vendor. */
interface UsbIdPattern {
    vendorId: number;
    productId?: number;
}

// USB-UART bridges whose USB side is independent of the FC MCU, so an FC reset never
// re-enumerates the port. A vendor that also makes MCUs with native USB (which do
// re-enumerate) is listed by product. ESP32-S3/C3 USB Serial/JTAG intentionally
// omitted here, as it can be programmed to re-enumerate after normal or unexpected reboot
const persistentUsbBridges: UsbIdPattern[] = [
    { vendorId: 0x0403 }, // FTDI
    { vendorId: 0x067b }, // Prolific PL2303
    { vendorId: 0x10c4 }, // Silicon Labs CP210x
    { vendorId: 0x1a86, productId: 0x7522 }, // WCH CH340 (variant)
    { vendorId: 0x1a86, productId: 0x7523 }, // WCH CH340
    { vendorId: 0x1a86, productId: 0x5523 }, // WCH CH341
    { vendorId: 0x1a86, productId: 0x7584 }, // WCH CH340S
    { vendorId: 0x1a86, productId: 0x55d3 }, // WCH CH343
    { vendorId: 0x1a86, productId: 0x55d4 }, // WCH CH9102
    { vendorId: 0x04d8, productId: 0x00dd }, // Microchip MCP2221
    { vendorId: 0x04d8, productId: 0x00df }, // Microchip MCP2200
];

/**
 * Whether a port sits behind a USB-UART bridge that stays enumerated across an FC reboot.
 * @param vendorId - USB vendor id from the port listing (absent for non-USB ports)
 * @param productId - USB product id from the port listing
 */
export function isPersistentUsbBridge(vendorId: unknown, productId: unknown): boolean {
    return matchesUsbId(persistentUsbBridges, vendorId, productId);
}

// The USB ids a flight controller enumerates with, in its firmware (VCP) or its bootloader (DFU):
// the MCU vendors Betaflight supports, and the CP210x bridge that older boards carry. Generic
// USB-UART bridges (FTDI, CH340, PL2303) are left out: they are as often a GPS, a receiver or a
// programmer as an FC, so a port behind one is only selected when it is the one just plugged in.
const flightControllerUsbIds: UsbIdPattern[] = [
    { vendorId: 0x0483 }, // STMicroelectronics STM32
    { vendorId: 0x2e3c }, // Artery AT32
    { vendorId: 0x314b }, // Geehy APM32
    { vendorId: 0x28e9 }, // GigaDevice GD32
    { vendorId: 0x2e8a }, // Raspberry Pi RP2350
    { vendorId: 0x3997 }, // X-CORE X32
    { vendorId: 0x396a }, // UnicMicro UM32
    { vendorId: 0x1a86, productId: 0xe204 }, // WCH DFU bootloader
    { vendorId: 0x1a86, productId: 0xe205 }, // WCH VCP
    { vendorId: 0x10c4 }, // Silicon Labs CP210x
];

/**
 * Whether a USB device is one a flight controller enumerates as, so it may be selected
 * without the user picking it.
 * @param vendorId - USB vendor id from the port listing (absent for non-USB ports)
 * @param productId - USB product id from the port listing
 */
export function isFlightControllerUsbDevice(vendorId: unknown, productId: unknown): boolean {
    return matchesUsbId(flightControllerUsbIds, vendorId, productId);
}

function matchesUsbId(patterns: UsbIdPattern[], vendorId: unknown, productId: unknown): boolean {
    return patterns.some(
        (pattern) =>
            pattern.vendorId === vendorId && (pattern.productId === undefined || pattern.productId === productId),
    );
}

const defaultUsbFilters: UsbDeviceId[] = [
    { vendorId: 1155, productId: 57105 }, // STM Device in DFU Mode || Digital Radio in USB mode
    { vendorId: 10473, productId: 393 }, // GD32 DFU Bootloader
    { vendorId: 11836, productId: 57105 }, // AT32F435 DFU Bootloader
    { vendorId: 12619, productId: 262 }, // APM32 DFU Bootloader
    { vendorId: 11914, productId: 15 }, // Raspberry Pi Pico in Bootloader mode
    { vendorId: 14743, productId: 57105 }, // X32 DFU Bootloader
    { vendorId: 14698, productId: 57088 }, // UM32 DFU Bootloader
    { vendorId: 6790, productId: 57860 }, // 1a86:e204 WCH DFU Bootloader
];

const defaultVendorIdNames: Record<string, string> = {
    1027: "FTDI",
    1155: "STM Electronics",
    1240: "Microchip",
    1659: "Prolific",
    4292: "Silicon Labs",
    12346: "Espressif",
    6790: "WCH (QinHeng Electronics)",
    11836: "AT32",
    12619: "Geehy Semiconductor",
    11914: "Raspberry Pi Pico",
    14743: "X-CORE LABS",
    10473: "GDMicroelectronics",
    14698: "UnicMicro",
};

// Updated in place by loadDeviceFilters, so every importer sees the build server's lists.
export const bluetoothDevices: BluetoothDeviceProfile[] = [...defaultBluetoothDevices];
export const serialDevices: UsbDeviceId[] = [...defaultSerialDevices];
export const usbDevices: { filters: UsbDeviceId[] } = { filters: [...defaultUsbFilters] };
/** Display names keyed by USB vendor id. */
export const vendorIdNames: Record<string, string> = { ...defaultVendorIdNames };
export const webSerialDevices: WebSerialFilter[] = serialDevices.map(toWebSerialFilter);

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function toWebSerialFilter({ vendorId, productId }: UsbDeviceId): WebSerialFilter {
    return { usbVendorId: vendorId, usbProductId: productId };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isUsbDeviceId(entry: unknown): entry is UsbDeviceId {
    return isPlainObject(entry) && typeof entry.vendorId === "number" && typeof entry.productId === "number";
}

function isBluetoothProfile(entry: unknown): entry is BluetoothDeviceProfile {
    return (
        isPlainObject(entry) &&
        typeof entry.name === "string" &&
        typeof entry.serviceUuid === "string" &&
        typeof entry.writeCharacteristic === "string" &&
        typeof entry.readCharacteristic === "string" &&
        (entry.susceptibleToCrcCorruption === undefined || typeof entry.susceptibleToCrcCorruption === "boolean")
    );
}

/** The lists a payload carries, each validated; a list it omits, or one it garbled, is absent. */
interface DeviceFilters {
    bluetoothDevices?: BluetoothDeviceProfile[];
    serialDevices?: UsbDeviceId[];
    usbDevices?: { filters: UsbDeviceId[] };
    vendorIdNames?: Record<string, string>;
}

// An empty list is an instruction to clear it. A non-empty one with nothing valid in it is a
// format this version does not understand, so it is ignored rather than allowed to wipe the list.
function validList<T>(value: unknown, isValid: (entry: unknown) => entry is T): T[] | undefined {
    if (!Array.isArray(value)) {
        return undefined;
    }
    const valid = value.filter(isValid);
    return value.length > 0 && valid.length === 0 ? undefined : valid;
}

function validVendorNames(value: unknown): Record<string, string> | undefined {
    if (!isPlainObject(value)) {
        return undefined;
    }
    const names: Record<string, string> = {};
    for (const [key, name] of Object.entries(value)) {
        if (!UNSAFE_KEYS.has(key) && typeof name === "string") {
            names[key] = name;
        }
    }
    return Object.keys(value).length > 0 && Object.keys(names).length === 0 ? undefined : names;
}

function parseDeviceFilters(data: unknown): DeviceFilters {
    if (!isPlainObject(data)) {
        return {};
    }
    const filters: DeviceFilters = {};
    const bluetooth = validList(data.bluetoothDevices, isBluetoothProfile);
    if (bluetooth) {
        filters.bluetoothDevices = bluetooth;
    }
    const serial = validList(data.serialDevices, isUsbDeviceId);
    if (serial) {
        filters.serialDevices = serial;
    }
    const usb = validList(isPlainObject(data.usbDevices) ? data.usbDevices.filters : undefined, isUsbDeviceId);
    if (usb) {
        filters.usbDevices = { filters: usb };
    }
    const names = validVendorNames(data.vendorIdNames);
    if (names) {
        filters.vendorIdNames = names;
    }
    return filters;
}

/** Replace each list the filters carry; the others keep their contents. */
function applyFilters(filters: DeviceFilters) {
    if (filters.bluetoothDevices) {
        bluetoothDevices.splice(0, bluetoothDevices.length, ...filters.bluetoothDevices);
    }
    if (filters.serialDevices) {
        serialDevices.splice(0, serialDevices.length, ...filters.serialDevices);
        webSerialDevices.splice(0, webSerialDevices.length, ...filters.serialDevices.map(toWebSerialFilter));
    }
    if (filters.usbDevices) {
        usbDevices.filters.splice(0, usbDevices.filters.length, ...filters.usbDevices.filters);
    }
    if (filters.vendorIdNames) {
        for (const key of Object.keys(vendorIdNames)) {
            delete vendorIdNames[key];
        }
        Object.assign(vendorIdNames, filters.vendorIdNames);
    }
}

/**
 * Take the device lists from the build server, on top of those cached from earlier loads, and
 * cache the result. A list neither has sent keeps the built-in default, which is not cached, so
 * a newer app version's defaults still apply to it.
 */
export async function loadDeviceFilters(buildApi: Pick<BuildApi, "loadDeviceFilters"> = new BuildApi()): Promise<void> {
    const cached = parseDeviceFilters(getConfig(STORAGE_KEY)?.[STORAGE_KEY]);
    const remote = parseDeviceFilters(await buildApi.loadDeviceFilters());
    const merged: DeviceFilters = { ...cached, ...remote };

    applyFilters(merged);
    if (Object.keys(remote).length > 0) {
        setConfig({ [STORAGE_KEY]: merged });
    }
}
