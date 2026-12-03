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

import { beforeEach, describe, expect, it, vi } from "vitest";

type Devices = typeof import("../../src/js/protocols/devices");

const STORAGE_KEY = "device-filters";

/** A fresh copy of the module, since its lists are module-level state that loadDeviceFilters mutates. */
async function freshDevices(): Promise<Devices> {
    vi.resetModules();
    return import("../../src/js/protocols/devices");
}

function buildApiReturning(payload: unknown) {
    return { loadDeviceFilters: vi.fn().mockResolvedValue(payload) };
}

function cache(payload: unknown) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
}

function cached(): unknown {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw === null ? null : JSON.parse(raw);
}

const SERIAL = { vendorId: 0x1234, productId: 0x5678 };
const BLE = {
    name: "Test BLE",
    serviceUuid: "0000aaaa-0000-1000-8000-00805f9b34fb",
    writeCharacteristic: "w",
    readCharacteristic: "r",
};

describe("devices", () => {
    beforeEach(() => {
        localStorage.clear();
    });

    describe("defaults", () => {
        it("derives the Web Serial filters from the serial device list", async () => {
            const devices = await freshDevices();

            expect(devices.webSerialDevices).toEqual(
                devices.serialDevices.map(({ vendorId, productId }) => ({
                    usbVendorId: vendorId,
                    usbProductId: productId,
                })),
            );
        });

        it("expands 16-bit Bluetooth ids against the SIG base UUID and keeps Nordic UART's own", async () => {
            const { bluetoothDevices } = await freshDevices();
            const cc2541 = bluetoothDevices.find((d) => d.name === "CC2541")!;
            const nordic = bluetoothDevices.find((d) => d.name === "Nordic NRF")!;

            expect(cc2541).toEqual({
                name: "CC2541",
                serviceUuid: "0000ffe0-0000-1000-8000-00805f9b34fb",
                writeCharacteristic: "0000ffe1-0000-1000-8000-00805f9b34fb",
                readCharacteristic: "0000ffe2-0000-1000-8000-00805f9b34fb",
                susceptibleToCrcCorruption: true,
            });
            // Nordic's spec: the central writes RX (0002) and subscribes to TX (0003).
            expect(nordic.writeCharacteristic).toBe("6e400002-b5a3-f393-e0a9-e50e24dcca9e");
            expect(nordic.readCharacteristic).toBe("6e400003-b5a3-f393-e0a9-e50e24dcca9e");
        });
    });

    describe("pickCharacteristics", () => {
        const profile = { writeCharacteristic: "rx", readCharacteristic: "tx" };

        it("follows the profile when the module does", async () => {
            const { pickCharacteristics } = await freshDevices();
            const picked = pickCharacteristics(profile, [
                { uuid: "rx", writable: true, notifies: false },
                { uuid: "tx", writable: false, notifies: true },
            ]);
            expect(picked).toEqual({ write: "rx", read: "tx" });
        });

        it("swaps for a module wired the other way round", async () => {
            const { pickCharacteristics } = await freshDevices();
            const picked = pickCharacteristics(profile, [
                { uuid: "rx", writable: false, notifies: true },
                { uuid: "tx", writable: true, notifies: false },
            ]);
            expect(picked).toEqual({ write: "tx", read: "rx" });
        });

        it("keeps the profile's order when both characteristics can do both", async () => {
            const { pickCharacteristics } = await freshDevices();
            const picked = pickCharacteristics(profile, [
                { uuid: "tx", writable: true, notifies: true },
                { uuid: "rx", writable: true, notifies: true },
            ]);
            expect(picked).toEqual({ write: "rx", read: "tx" });
        });

        it("carries both directions on one characteristic when the other is missing", async () => {
            const { pickCharacteristics } = await freshDevices();
            const picked = pickCharacteristics(profile, [{ uuid: "rx", writable: true, notifies: true }]);
            expect(picked).toEqual({ write: "rx", read: "rx" });
        });

        it("ignores characteristics outside the profile and fails without a direction", async () => {
            const { pickCharacteristics } = await freshDevices();
            expect(
                pickCharacteristics(profile, [
                    { uuid: "rx", writable: true, notifies: false },
                    { uuid: "other", writable: false, notifies: true },
                ]),
            ).toBeNull();
        });
    });

    describe("isPersistentUsbBridge", () => {
        it("matches every product of a bridge-only vendor", async () => {
            const { isPersistentUsbBridge } = await freshDevices();

            expect(isPersistentUsbBridge(0x10c4, 0xea60)).toBe(true); // CP2102
            expect(isPersistentUsbBridge(0x0403, 0x1234)).toBe(true); // FTDI, unknown product
            expect(isPersistentUsbBridge(0x067b, 0x2303)).toBe(true); // PL2303
        });

        it("matches a vendor that also makes native-USB MCUs only by listed product", async () => {
            const { isPersistentUsbBridge } = await freshDevices();

            expect(isPersistentUsbBridge(0x04d8, 0x00dd)).toBe(true); // MCP2221
            expect(isPersistentUsbBridge(0x04d8, 0x000a)).toBe(false); // PIC native CDC
            expect(isPersistentUsbBridge(0x04d8, undefined)).toBe(false);
            expect(isPersistentUsbBridge(0x1a86, 0x55d4)).toBe(true); // CH9102
            expect(isPersistentUsbBridge(0x1a86, 0xe205)).toBe(false); // WCH native VCP
        });

        it("rejects ports that re-enumerate on an FC reboot", async () => {
            const { isPersistentUsbBridge } = await freshDevices();

            expect(isPersistentUsbBridge(0x0483, 0x5740)).toBe(false); // STM32 VCP
            expect(isPersistentUsbBridge(0x0483, 0x374e)).toBe(false); // ST-Link, deliberately not a bridge
            expect(isPersistentUsbBridge(0x303a, 0x1001)).toBe(false); // ESP32 USB-Serial/JTAG
            expect(isPersistentUsbBridge(0x2e8a, 0x0009)).toBe(false); // Pico VCP
        });

        it("rejects a port without USB ids", async () => {
            const { isPersistentUsbBridge } = await freshDevices();

            expect(isPersistentUsbBridge(undefined, undefined)).toBe(false);
            expect(isPersistentUsbBridge("4292", "60000")).toBe(false);
        });
    });

    describe("isFlightControllerUsbDevice", () => {
        it("matches the MCU vendors a flight controller enumerates as, in firmware or bootloader", async () => {
            const { isFlightControllerUsbDevice } = await freshDevices();

            expect(isFlightControllerUsbDevice(0x0483, 0x5740)).toBe(true); // STM32 VCP
            expect(isFlightControllerUsbDevice(0x0483, 0xdf11)).toBe(true); // STM32 DFU
            expect(isFlightControllerUsbDevice(0x2e3c, 0x5740)).toBe(true); // AT32 VCP
            expect(isFlightControllerUsbDevice(0x314b, 0x5740)).toBe(true); // APM32 VCP
            expect(isFlightControllerUsbDevice(0x28e9, 0x018a)).toBe(true); // GD32 VCP
            expect(isFlightControllerUsbDevice(0x2e8a, 0x0009)).toBe(true); // RP2350 VCP
            expect(isFlightControllerUsbDevice(0x3997, 0x5740)).toBe(true); // X32 VCP
            expect(isFlightControllerUsbDevice(0x396a, 0x1000)).toBe(true); // UM32 VCP
            expect(isFlightControllerUsbDevice(0x396a, 0xdf00)).toBe(true); // UM32 DFU
            expect(isFlightControllerUsbDevice(0x10c4, 0xea60)).toBe(true); // CP2102 on older boards
        });

        it("matches WCH only by its MCU products, not its USB-UART bridges", async () => {
            const { isFlightControllerUsbDevice } = await freshDevices();

            expect(isFlightControllerUsbDevice(0x1a86, 0xe204)).toBe(true); // WCH DFU
            expect(isFlightControllerUsbDevice(0x1a86, 0xe205)).toBe(true); // WCH VCP
            expect(isFlightControllerUsbDevice(0x1a86, 0x7523)).toBe(false); // CH340
        });

        it("rejects generic USB-UART bridges and ports without USB ids", async () => {
            const { isFlightControllerUsbDevice } = await freshDevices();

            expect(isFlightControllerUsbDevice(0x0403, 0x6001)).toBe(false); // FTDI
            expect(isFlightControllerUsbDevice(0x067b, 0x2303)).toBe(false); // PL2303
            expect(isFlightControllerUsbDevice(undefined, undefined)).toBe(false);
            expect(isFlightControllerUsbDevice("14698", "4096")).toBe(false);
        });
    });

    describe("loadDeviceFilters", () => {
        it("applies the build server's lists in place and caches them", async () => {
            const devices = await freshDevices();
            const { bluetoothDevices, serialDevices, usbDevices, vendorIdNames, webSerialDevices } = devices;
            const remote = {
                bluetoothDevices: [BLE],
                serialDevices: [SERIAL],
                usbDevices: { filters: [{ vendorId: 1, productId: 2 }] },
                vendorIdNames: { 4660: "Test Vendor" },
            };

            await devices.loadDeviceFilters(buildApiReturning(remote));

            // Same objects as before: the transports imported these references at startup.
            expect(devices.bluetoothDevices).toBe(bluetoothDevices);
            expect(devices.vendorIdNames).toBe(vendorIdNames);
            expect(bluetoothDevices).toEqual([BLE]);
            expect(serialDevices).toEqual([SERIAL]);
            expect(webSerialDevices).toEqual([{ usbVendorId: 0x1234, usbProductId: 0x5678 }]);
            expect(usbDevices.filters).toEqual([{ vendorId: 1, productId: 2 }]);
            expect(vendorIdNames).toEqual({ 4660: "Test Vendor" });
            expect(cached()).toEqual({ [STORAGE_KEY]: remote });
        });

        it("replaces only the lists the payload carries", async () => {
            const devices = await freshDevices();
            const defaultBle = [...devices.bluetoothDevices];
            const defaultNames = { ...devices.vendorIdNames };

            await devices.loadDeviceFilters(buildApiReturning({ serialDevices: [SERIAL] }));

            expect(devices.serialDevices).toEqual([SERIAL]);
            expect(devices.bluetoothDevices).toEqual(defaultBle);
            expect(devices.vendorIdNames).toEqual(defaultNames);
        });

        it("drops malformed entries", async () => {
            const devices = await freshDevices();

            await devices.loadDeviceFilters(
                buildApiReturning({
                    bluetoothDevices: [BLE, { name: "no uuid" }, null, "HM-10", [BLE]],
                    serialDevices: [SERIAL, { vendorId: "1234", productId: 1 }, { vendorId: 1 }, null],
                    usbDevices: { filters: [{ vendorId: 1, productId: 2 }, { productId: 2 }] },
                }),
            );

            expect(devices.bluetoothDevices).toEqual([BLE]);
            expect(devices.serialDevices).toEqual([SERIAL]);
            expect(devices.webSerialDevices).toEqual([{ usbVendorId: 0x1234, usbProductId: 0x5678 }]);
            expect(devices.usbDevices.filters).toEqual([{ vendorId: 1, productId: 2 }]);
        });

        it("drops Bluetooth profiles without a name or both characteristics, or with a non-boolean CRC flag", async () => {
            const devices = await freshDevices();
            const { writeCharacteristic: _write, ...noWrite } = BLE;
            const flagged = { ...BLE, serviceUuid: "flagged", susceptibleToCrcCorruption: true };

            await devices.loadDeviceFilters(
                buildApiReturning({
                    bluetoothDevices: [
                        BLE,
                        noWrite,
                        { ...BLE, name: 3 },
                        { ...BLE, readCharacteristic: null },
                        { ...BLE, susceptibleToCrcCorruption: "false" },
                        flagged,
                    ],
                }),
            );

            expect(devices.bluetoothDevices).toEqual([BLE, flagged]);
        });

        it("ignores a non-empty list with nothing valid in it, keeping the current list out of the cache", async () => {
            const devices = await freshDevices();
            const defaults = {
                bluetoothDevices: [...devices.bluetoothDevices],
                usbFilters: [...devices.usbDevices.filters],
                vendorIdNames: { ...devices.vendorIdNames },
            };

            await devices.loadDeviceFilters(
                buildApiReturning({
                    serialDevices: [SERIAL],
                    bluetoothDevices: [{ uuid: "renamed field" }],
                    usbDevices: { filters: [{ vid: 1, pid: 2 }] },
                    vendorIdNames: { 1155: { name: "STM" } },
                }),
            );

            expect(devices.serialDevices).toEqual([SERIAL]);
            expect(devices.bluetoothDevices).toEqual(defaults.bluetoothDevices);
            expect(devices.usbDevices.filters).toEqual(defaults.usbFilters);
            expect(devices.vendorIdNames).toEqual(defaults.vendorIdNames);
            expect(cached()).toEqual({ [STORAGE_KEY]: { serialDevices: [SERIAL] } });
        });

        it("falls back to the cache when the payload's only list is unusable", async () => {
            cache({ [STORAGE_KEY]: { serialDevices: [SERIAL] } });
            const devices = await freshDevices();

            await devices.loadDeviceFilters(buildApiReturning({ serialDevices: [{ vendorId: "1234" }] }));

            expect(devices.serialDevices).toEqual([SERIAL]);
            expect(cached()).toEqual({ [STORAGE_KEY]: { serialDevices: [SERIAL] } });
        });

        it("clears a list the server sends empty, and caches the empty list", async () => {
            const devices = await freshDevices();

            await devices.loadDeviceFilters(buildApiReturning({ usbDevices: { filters: [] }, vendorIdNames: {} }));

            expect(devices.usbDevices.filters).toEqual([]);
            expect(devices.vendorIdNames).toEqual({});
            expect(cached()).toEqual({ [STORAGE_KEY]: { usbDevices: { filters: [] }, vendorIdNames: {} } });
        });

        it("keeps lists loaded earlier when the server sends only some, and caches the merge", async () => {
            const OLD_SERIAL = { vendorId: 1, productId: 1 };
            cache({ [STORAGE_KEY]: { bluetoothDevices: [BLE], serialDevices: [OLD_SERIAL] } });
            const devices = await freshDevices();

            await devices.loadDeviceFilters(buildApiReturning({ serialDevices: [SERIAL] }));

            expect(devices.bluetoothDevices).toEqual([BLE]);
            expect(devices.serialDevices).toEqual([SERIAL]);
            expect(cached()).toEqual({ [STORAGE_KEY]: { bluetoothDevices: [BLE], serialDevices: [SERIAL] } });
        });

        it("does not cache the built-in defaults of lists the server never sent", async () => {
            const devices = await freshDevices();

            await devices.loadDeviceFilters(buildApiReturning({ serialDevices: [SERIAL] }));

            expect(cached()).toEqual({ [STORAGE_KEY]: { serialDevices: [SERIAL] } });
        });

        it("validates a cached copy written by an older version", async () => {
            cache({
                [STORAGE_KEY]: { serialDevices: [SERIAL, { vendorId: 1 }], bluetoothDevices: [{ serviceUuid: "x" }] },
            });
            const devices = await freshDevices();
            const defaultBle = [...devices.bluetoothDevices];

            await devices.loadDeviceFilters(buildApiReturning(null));

            expect(devices.serialDevices).toEqual([SERIAL]);
            expect(devices.bluetoothDevices).toEqual(defaultBle);
        });

        it("keeps prototype keys and non-string names out of the vendor names", async () => {
            const devices = await freshDevices();
            // JSON.parse makes "__proto__" an own key, as it would arrive from the server.
            const vendorIdNames = JSON.parse('{"__proto__": "x", "constructor": "y", "1": "One", "2": 2}');

            await devices.loadDeviceFilters(buildApiReturning({ vendorIdNames }));

            expect(devices.vendorIdNames).toEqual({ 1: "One" });
            expect(Object.getPrototypeOf(devices.vendorIdNames)).toBe(Object.prototype);
        });

        it.each([
            ["offline", null],
            ["not an object", "devices"],
            ["no list it knows", { somethingElse: [] }],
        ])("falls back to the cached lists when the server's answer is unusable (%s)", async (_case, remote) => {
            cache({ [STORAGE_KEY]: { serialDevices: [SERIAL] } });
            const devices = await freshDevices();

            await devices.loadDeviceFilters(buildApiReturning(remote));

            expect(devices.serialDevices).toEqual([SERIAL]);
            expect(cached()).toEqual({ [STORAGE_KEY]: { serialDevices: [SERIAL] } });
        });

        it("keeps the defaults when offline with nothing cached", async () => {
            const devices = await freshDevices();
            const defaults = [...devices.serialDevices];

            await devices.loadDeviceFilters(buildApiReturning(null));

            expect(devices.serialDevices).toEqual(defaults);
            expect(cached()).toBeNull();
        });

        it("ignores a corrupt cache", async () => {
            cache({ [STORAGE_KEY]: "garbage" });
            const devices = await freshDevices();
            const defaults = [...devices.serialDevices];

            await expect(devices.loadDeviceFilters(buildApiReturning(null))).resolves.toBeUndefined();

            expect(devices.serialDevices).toEqual(defaults);
        });
    });
});
