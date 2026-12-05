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
import { computed, toRaw } from "vue";

// ---------------------------------------------------------------------------
// device_handler pulls in ConfigStorage, the serial facade, the DFU protocol,
// the EventBus and compatibility probes. We mock each so the singleton loads in
// isolation and we can exercise selectActivePort() directly.
//
// This file pins behavior around the "preset -> virtual" regression: after a
// save/reboot with expert mode + showVirtualMode enabled, if the real port is
// transiently gone, selectActivePort() must NOT silently pick the "virtual"
// device. The durable fix gates the expert-mode virtual/manual fallback on
// getConnectionState().isReconnecting being false — see the tests below.
// ---------------------------------------------------------------------------

const { serial, dfuProtocol, isExpertModeEnabled, isAndroid, CapacitorDfuTransportMock, TauriDfuTransportMock } =
    vi.hoisted(() => {
        return {
            CapacitorDfuTransportMock: class {},
            TauriDfuTransportMock: class {},
            serial: {
                connected: false,
                connectionId: null as string | null,
                // Transport-specific: a raw port, a native handle or a string.
                getConnectedDevice: vi.fn((): unknown => null),
                addEventListener: vi.fn(),
                removeEventListener: vi.fn(),
                getDevices: vi.fn(async (): Promise<Array<{ path: string; displayName: string }>> => []),
                requestPermissionDevice: vi.fn(),
            },
            dfuProtocol: {
                usbDevice: null,
                getConnectedDevice: vi.fn(() => null),
                getDevices: vi.fn(async () => []),
                requestPermission: vi.fn(),
                addEventListener: vi.fn(),
                removeEventListener: vi.fn(),
            },
            isExpertModeEnabled: vi.fn(() => true),
            isAndroid: vi.fn(() => false),
        };
    });

vi.mock("../../src/js/serial", () => ({
    __esModule: true,
    serial,
}));

vi.mock("../../src/js/protocols/usbdfu", () => ({
    __esModule: true,
    default: dfuProtocol,
    // Captures the transport it wraps so the createDfuProtocol() routing tests can
    // assert which transport was chosen; the listener API is what DeviceHandler's
    // constructor touches.
    UsbDfuProtocol: class {
        transport: unknown;
        usbDevice = null;
        getConnectedDevice = vi.fn(() => null);
        getDevices = vi.fn(async () => []);
        requestPermission = vi.fn();
        addEventListener = vi.fn();
        removeEventListener = vi.fn();

        constructor(transport: unknown) {
            this.transport = transport;
        }
    },
}));

vi.mock("../../src/js/protocols/CapacitorDfuTransport", () => ({
    __esModule: true,
    default: CapacitorDfuTransportMock,
}));

vi.mock("../../src/js/protocols/TauriDfuTransport", () => ({
    __esModule: true,
    default: TauriDfuTransportMock,
}));

vi.mock("../../src/js/utils/isExpertModeEnabled", () => ({
    __esModule: true,
    isExpertModeEnabled,
}));

vi.mock("../../src/components/eventBus", () => ({
    __esModule: true,
    EventBus: { $on: vi.fn(), $emit: vi.fn() },
}));

vi.mock("../../src/js/ConfigStorage", () => ({
    __esModule: true,
    get: (key: string, fallback: unknown) => ({ [key]: fallback }),
}));

vi.mock("../../src/js/utils/checkCompatibility", () => ({
    __esModule: true,
    checkCompatibility: vi.fn(),
    checkBluetoothSupport: () => true,
    checkSerialSupport: () => true,
    checkUsbSupport: () => true,
    isAndroid,
    isNetworkOnlyBrowser: () => false,
    isTauri: () => true,
    usesNativeDfu: () => false,
}));

import DeviceHandler from "../../src/js/device_handler";
import { getConnectionState, __resetConnectionStateForTests } from "../../src/js/connection_state";

// "Reconnect in progress" is now the connection state being in REBOOTING/RECONNECTING
// while the previously-selected port stays put (was a frozen reconnect token, and
// before that DeviceHandler.pinnedReconnectTarget). Helper to simulate it: select the
// device, then enter the reconnect window.
function pinReconnectTarget(path: string) {
    DeviceHandler.devicePicker.selectedDevice = path;
    getConnectionState().requestReboot();
}

function resetPortHandler() {
    vi.clearAllMocks();
    __resetConnectionStateForTests();
    serial.connected = false;
    serial.connectionId = null;
    dfuProtocol.usbDevice = null;
    isExpertModeEnabled.mockReturnValue(true);
    isAndroid.mockReturnValue(false);
    DeviceHandler.currentSerialPorts = [];
    DeviceHandler.currentUsbPorts = [];
    DeviceHandler.currentBluetoothPorts = [];
    DeviceHandler.currentTcpPorts = [];
    DeviceHandler.tcpAvailable = false;
    DeviceHandler.showVirtualMode = false;
    DeviceHandler.showManualMode = false;
    DeviceHandler.devicePicker.selectedDevice = "noselection";
}

describe("DeviceHandler.selectActivePort — preset/reboot -> virtual regression", () => {
    beforeEach(() => {
        resetPortHandler();
    });

    // FIXED behavior. While a reconnect is in progress (isReconnecting), the rebooting device
    // is only transiently gone from the lists. selectActivePort() must NOT hijack the selection
    // with the expert-mode "virtual" fallback; it keeps the previously-selected real target so
    // the device re-selects itself once it re-enumerates.
    it("does NOT select 'virtual' when the real port is transiently gone during a reboot (expert + showVirtualMode on)", () => {
        // Reboot in progress: the real serial device has briefly dropped off the list, and the
        // connection state is in the reconnect window aimed at the device we are reconnecting to.
        DeviceHandler.currentSerialPorts = [];
        DeviceHandler.currentUsbPorts = [];
        DeviceHandler.currentBluetoothPorts = [];
        pinReconnectTarget("/dev/ttyACM0");

        // Expert mode + virtual mode are both enabled (the regression's precondition).
        isExpertModeEnabled.mockReturnValue(true);
        DeviceHandler.showVirtualMode = true;

        const selected = DeviceHandler.selectActivePort();

        // The selection must not be hijacked to "virtual" mid-reboot — it stays on the pinned target.
        expect(selected).not.toBe("virtual");
        expect(DeviceHandler.devicePicker.selectedDevice).not.toBe("virtual");
        expect(DeviceHandler.devicePicker.selectedDevice).toBe("/dev/ttyACM0");
    });

    // Companion: when NO reconnect is in progress (isReconnecting false), the normal startup
    // expert-mode fallback still surfaces "virtual". This pins that the guard is scoped to the
    // reconnect window and does not break ordinary virtual-mode selection.
    it("still falls back to 'virtual' on normal startup (no reconnect pinned)", () => {
        DeviceHandler.currentSerialPorts = [];
        __resetConnectionStateForTests(); // IDLE => not reconnecting
        isExpertModeEnabled.mockReturnValue(true);
        DeviceHandler.showVirtualMode = true;

        const selected = DeviceHandler.selectActivePort();

        expect(selected).toBe("virtual");
        expect(DeviceHandler.devicePicker.selectedDevice).toBe("virtual");
    });

    // The same guard applies to the "manual" fallback during a reconnect.
    it("does NOT select 'manual' while a reconnect is pinned (expert + showManualMode on)", () => {
        DeviceHandler.currentSerialPorts = [];
        pinReconnectTarget("bluetooth-0011");
        isExpertModeEnabled.mockReturnValue(true);
        DeviceHandler.showManualMode = true;

        const selected = DeviceHandler.selectActivePort();

        expect(selected).not.toBe("manual");
        expect(DeviceHandler.devicePicker.selectedDevice).toBe("bluetooth-0011");
    });

    it("does NOT select 'virtual' when expert mode is off (even if showVirtualMode is on)", () => {
        DeviceHandler.currentSerialPorts = [];
        isExpertModeEnabled.mockReturnValue(false);
        DeviceHandler.showVirtualMode = true;

        const selected = DeviceHandler.selectActivePort();

        expect(selected).not.toBe("virtual");
        expect(DeviceHandler.devicePicker.selectedDevice).toBe("noselection");
    });

    // On Android, Connect asks for USB permission only while nothing is selected. A virtual or
    // manual default would take that press, so a fresh install could never reach the FC.
    it("leaves 'noselection' on Android so Connect requests USB permission (expert + virtual + manual on)", () => {
        isAndroid.mockReturnValue(true);
        isExpertModeEnabled.mockReturnValue(true);
        DeviceHandler.showVirtualMode = true;
        DeviceHandler.showManualMode = true;

        const selected = DeviceHandler.selectActivePort();

        expect(selected).toBeFalsy();
        expect(DeviceHandler.devicePicker.selectedDevice).toBe("noselection");
    });

    it("still selects a permitted serial port on Android", () => {
        isAndroid.mockReturnValue(true);
        DeviceHandler.showVirtualMode = true;
        DeviceHandler.currentSerialPorts = [{ path: "capacitor-1155:22336:2002", displayName: "Betaflight STM32" }];

        expect(DeviceHandler.selectActivePort()).toBe("capacitor-1155:22336:2002");
    });

    // Regression for the connected-device highlight: getConnectedDevice() returns
    // transport-specific values (raw Web Serial ports, native handles, strings) that never
    // equal the wrapper objects in currentSerialPorts, so the old object-identity match was
    // dead for every transport. Matching on the stable connectionId (== device path) fixes it.
    it("selects the connected serial device by connectionId, not object identity", () => {
        const connected = { path: "/dev/ttyACM0", displayName: "Betaflight STM32" };
        DeviceHandler.currentSerialPorts = [{ path: "/dev/ttyUSB9", displayName: "other" }, connected];
        serial.connected = true;
        serial.connectionId = "/dev/ttyACM0";
        // Transport returns something that is NOT the wrapper object held in the list.
        serial.getConnectedDevice.mockReturnValue({ rawHandle: true });

        const selected = DeviceHandler.selectActivePort();

        expect(selected).toBe("/dev/ttyACM0");
    });

    // BLE-connected devices live in currentBluetoothPorts, not currentSerialPorts, but
    // still carry connectionId == path. The connected lookup must search both lists.
    it("selects the connected Bluetooth device by connectionId", () => {
        const connected = { path: "bluetooth_ab12", displayName: "Betaflight BLE" };
        DeviceHandler.currentBluetoothPorts = [connected];
        serial.connected = true;
        serial.connectionId = "bluetooth_ab12";
        serial.getConnectedDevice.mockReturnValue({ rawBleHandle: true });

        const selected = DeviceHandler.selectActivePort();

        expect(selected).toBe("bluetooth_ab12");
    });

    // Bridges found over mDNS live in currentTcpPorts under a tcp:// path.
    it("selects the connected bridge by connectionId", () => {
        const connected = { path: "tcp://10.1.1.208:5761", displayName: "betaflight-bridge-f8a260" };
        DeviceHandler.currentTcpPorts = [connected];
        serial.connected = true;
        serial.connectionId = "tcp://10.1.1.208:5761";
        serial.getConnectedDevice.mockReturnValue({ rawSocket: true });

        const selected = DeviceHandler.selectActivePort();

        expect(selected).toBe("tcp://10.1.1.208:5761");
    });
});

// Regression. On Linux the FC gives two ports quickly, because udev and ModemManager remove
// the CDC-ACM node and add it again. Only the second port stays in the list after the refresh.
// The addedDevice event of the first port put a dead path in the selection. Auto-connect then
// used that path and failed with "[WEBSERIAL] Device not found: serial_5".
describe("DeviceHandler.selectActivePort — stale addedDevice suggestion", () => {
    beforeEach(() => {
        resetPortHandler();
    });

    it("ignores a suggested device that is no longer in the refreshed lists", () => {
        const ghost = { path: "serial_5", displayName: "Betaflight STM Electronics" };
        const real = { path: "serial_6", displayName: "Betaflight STM Electronics" };
        // The refresh removed the first port. The list holds the second port only.
        DeviceHandler.currentSerialPorts = [real];

        const selected = DeviceHandler.selectActivePort(ghost);

        expect(selected).not.toBe("serial_5");
        expect(DeviceHandler.devicePicker.selectedDevice).toBe("serial_6");
    });

    it("still honours a suggested device that is present in the refreshed lists", () => {
        const real = { path: "serial_6", displayName: "Betaflight STM Electronics" };
        DeviceHandler.currentSerialPorts = [real];

        const selected = DeviceHandler.selectActivePort(real);

        expect(selected).toBe("serial_6");
        expect(DeviceHandler.devicePicker.selectedDevice).toBe("serial_6");
    });

    // Only the suggestion can select a device that neither the USB ids nor the AT32/CP210/SPR/STM
    // names recognise. The check on the suggestion must not apply that filter too.
    it("honours a present suggestion whose displayName does not match the device filter", () => {
        const odd = { path: "serial_7", displayName: "Betaflight VID:1234 PID:5678" };
        DeviceHandler.currentSerialPorts = [odd];

        const selected = DeviceHandler.selectActivePort(odd);

        expect(selected).toBe("serial_7");
    });

    it("falls through to 'noselection' when the only suggestion is a ghost", () => {
        DeviceHandler.currentSerialPorts = [];
        isExpertModeEnabled.mockReturnValue(false);

        const ghost = { path: "serial_5", displayName: "Betaflight STM" };
        const selected = DeviceHandler.selectActivePort(ghost);

        expect(selected).toBeUndefined();
        expect(DeviceHandler.devicePicker.selectedDevice).toBe("noselection");
    });
});

// With nothing suggested (the start-up scan, a refresh), only a recognised flight controller is
// selected. The vendor name in a Web Serial or Tauri port name does not say which MCU it is, so
// recognition goes by USB ids.
describe("DeviceHandler.selectActivePort — recognising a flight controller", () => {
    beforeEach(() => {
        resetPortHandler();
        isExpertModeEnabled.mockReturnValue(false);
    });

    it.each([
        ["UM32", "Betaflight UnicMicro", 0x396a, 0x1000],
        ["APM32", "Betaflight Geehy Semiconductor", 0x314b, 0x5740],
        ["GD32", "Betaflight GDMicroelectronics", 0x28e9, 0x018a],
        ["X32", "Betaflight X-CORE LABS", 0x3997, 0x5740],
        ["RP2350", "Betaflight Raspberry Pi Pico", 0x2e8a, 0x0009],
    ])("selects the %s board found at start-up", (_mcu, displayName, vendorId, productId) => {
        DeviceHandler.currentSerialPorts = [{ path: "/dev/ttyACM0", displayName, vendorId, productId }];

        expect(DeviceHandler.selectActivePort()).toBe("/dev/ttyACM0");
        expect(DeviceHandler.devicePicker.selectedDevice).toBe("/dev/ttyACM0");
    });

    it("prefers the flight controller over a generic USB-UART bridge listed before it", () => {
        DeviceHandler.currentSerialPorts = [
            { path: "/dev/ttyUSB0", displayName: "Betaflight FTDI", vendorId: 0x0403, productId: 0x6001 },
            { path: "/dev/ttyACM0", displayName: "Betaflight UnicMicro", vendorId: 0x396a, productId: 0x1000 },
        ];

        expect(DeviceHandler.selectActivePort()).toBe("/dev/ttyACM0");
    });

    it("leaves a generic USB-UART bridge for the user to pick", () => {
        DeviceHandler.currentSerialPorts = [
            { path: "/dev/ttyUSB0", displayName: "Betaflight FTDI", vendorId: 0x0403, productId: 0x6001 },
        ];

        expect(DeviceHandler.selectActivePort()).toBeUndefined();
        expect(DeviceHandler.devicePicker.selectedDevice).toBe("noselection");
    });

    it("still recognises a port by name where it carries no USB ids", () => {
        // A Bluetooth module has its own name and no USB ids.
        DeviceHandler.currentSerialPorts = [
            { path: "bluetooth_1", displayName: "SPRacing BLE", vendorId: "unknown", productId: "1" },
        ];

        expect(DeviceHandler.selectActivePort()).toBe("bluetooth_1");
    });

    it("does not recognise a port by name when its USB ids are not a flight controller's", () => {
        // Android names a port by its USB product string, which may contain a filter name.
        DeviceHandler.currentSerialPorts = [
            {
                path: "capacitor-1027:24577:1",
                displayName: "Betaflight STM32 UART",
                vendorId: 0x0403,
                productId: 0x6001,
            },
        ];

        expect(DeviceHandler.selectActivePort()).toBeUndefined();
    });
});

// Each serial transport names its ports its own way, so "is this a serial port?" is asked of the
// list, not read from a path prefix.
describe("DeviceHandler.isSerialDevicePath", () => {
    beforeEach(() => {
        resetPortHandler();
    });

    it("accepts every listed serial port, whatever the transport calls it", () => {
        DeviceHandler.currentSerialPorts = [
            { path: "serial_1", displayName: "Betaflight STM Electronics" },
            { path: "/dev/ttyACM0", displayName: "Betaflight STM Electronics" },
            { path: "COM8", displayName: "Betaflight STM Electronics" },
            { path: "capacitor-1155:22336:2002", displayName: "Betaflight STM32" },
        ];

        for (const path of ["serial_1", "/dev/ttyACM0", "COM8", "capacitor-1155:22336:2002"]) {
            expect(DeviceHandler.isSerialDevicePath(path)).toBe(true);
        }
    });

    it("rejects a port that is not listed as serial, and no selection", () => {
        DeviceHandler.currentSerialPorts = [{ path: "/dev/ttyACM0", displayName: "Betaflight STM Electronics" }];
        DeviceHandler.currentUsbPorts = [{ path: "usb_316B387E3331", displayName: "Betaflight DFU" }];

        expect(DeviceHandler.isSerialDevicePath("usb_316B387E3331")).toBe(false);
        expect(DeviceHandler.isSerialDevicePath("/dev/ttyACM1")).toBe(false);
        expect(DeviceHandler.isSerialDevicePath("noselection")).toBe(false);
        expect(DeviceHandler.isSerialDevicePath(null)).toBe(false);
    });
});

// A rebooting device usually comes back under a NEW path — the browser mints a fresh
// SerialPort object — so "is it back?" cannot be a path comparison, and it must not degrade
// into "is anything back?" either.
describe("DeviceHandler reboot-target identity", () => {
    beforeEach(() => {
        resetPortHandler();
    });

    const fc = { path: "serial_6", displayName: "Betaflight STM Electronics", vendorId: 1155, productId: 22336 };
    const other = { path: "serial_2", displayName: "Betaflight CP210", vendorId: 4292, productId: 60000 };

    it("describes a listed device, and nothing for one that is not listed", () => {
        DeviceHandler.currentSerialPorts = [fc];

        expect(DeviceHandler.describeDevice("serial_6")).toEqual({
            path: "serial_6",
            vendorId: 1155,
            productId: 22336,
        });
        expect(DeviceHandler.describeDevice("serial_99")).toBeNull();
    });

    it("finds the device again under a new path, by make", () => {
        const target = { path: "serial_6", vendorId: 1155, productId: 22336 };
        DeviceHandler.currentSerialPorts = [other, { ...fc, path: "serial_13" }];

        expect(DeviceHandler.findDescribedDevice(target)?.path).toBe("serial_13");
    });

    it("does not match on absent USB ids — a port without them is not 'the same make'", () => {
        // SerialPortInfo has usbVendorId/usbProductId for USB ports only. Two platform-native
        // ports (built-in COM, Bluetooth SPP) both carry undefined, and undefined === undefined
        // would pair them up.
        const target = { path: "serial_6", vendorId: undefined, productId: undefined };
        DeviceHandler.currentSerialPorts = [{ path: "serial_1", displayName: "COM3" }];

        expect(DeviceHandler.findDescribedDevice(target)).toBeUndefined();
    });

    it("does not mistake another device for it", () => {
        const target = { path: "serial_6", vendorId: 1155, productId: 22336 };
        DeviceHandler.currentSerialPorts = [other];

        expect(DeviceHandler.findDescribedDevice(target)).toBeUndefined();
        expect(DeviceHandler.findDescribedDevice(null)).toBeUndefined();
    });

    it("selectActivePort prefers the rebooted device over another that just appeared", () => {
        // The burst case: our FC comes back as serial_13 while an unrelated device is added
        // too. Without the preference the selection follows whichever event arrived last.
        DeviceHandler.currentSerialPorts = [other, { ...fc, path: "serial_13" }];
        getConnectionState().requestReboot(10000, { path: "serial_6", vendorId: 1155, productId: 22336 });

        const selected = DeviceHandler.selectActivePort(other);

        expect(selected).toBe("serial_13");
    });

    it("is a preference, not a lock: an unrecognised return still gets selected", () => {
        // A board that comes back as something else (different USB descriptor) must not be
        // locked out — the normal rules still apply when the target is not found.
        DeviceHandler.currentSerialPorts = [other];
        getConnectionState().requestReboot(10000, { path: "serial_6", vendorId: 1155, productId: 22336 });

        expect(DeviceHandler.selectActivePort(other)).toBe("serial_2");
    });
});

describe("DeviceHandler show* setters", () => {
    beforeEach(() => {
        resetPortHandler();
    });

    // setShowAllSerialDevices must refresh the active selection like its siblings
    // (setShowVirtualMode / setShowManualMode) — toggling the filter changes which
    // devices are visible, so the active device has to be re-evaluated.
    it("setShowAllSerialDevices triggers selectActivePort, matching the other show* setters", () => {
        const spy = vi.spyOn(DeviceHandler, "selectActivePort");

        DeviceHandler.setShowAllSerialDevices(true);

        expect(DeviceHandler.showAllSerialDevices).toBe(true);
        expect(spy).toHaveBeenCalledTimes(1);

        spy.mockRestore();
    });
});

describe("createDfuProtocol routing", () => {
    it("uses the default WebUSB protocol outside Android", () => {
        expect(toRaw(DeviceHandler.dfuProtocol)).toBe(dfuProtocol);
    });

    // dfuProtocol is chosen at module scope, so exercising the Android branch needs a
    // fresh module graph with isAndroid flipped before the re-import.
    it("wraps the Capacitor transport on Android", async () => {
        vi.resetModules();
        vi.doMock("../../src/js/utils/checkCompatibility", () => ({
            __esModule: true,
            checkCompatibility: vi.fn(),
            checkBluetoothSupport: () => true,
            checkSerialSupport: () => true,
            checkUsbSupport: () => true,
            isAndroid: () => true,
            isNetworkOnlyBrowser: () => false,
            isTauri: () => false,
            usesNativeDfu: () => false,
        }));

        try {
            const { default: handler } = await import("../../src/js/device_handler");

            expect(handler.dfuProtocol).not.toBe(dfuProtocol);
            expect(handler.dfuProtocol.transport).toBeInstanceOf(CapacitorDfuTransportMock);
        } finally {
            vi.doUnmock("../../src/js/utils/checkCompatibility");
            vi.resetModules();
        }
    });

    // Tauri on Linux and macOS: the webview has no WebUSB (#5863).
    it("wraps the native Tauri transport where the webview has no WebUSB", async () => {
        vi.resetModules();
        vi.doMock("../../src/js/utils/checkCompatibility", () => ({
            __esModule: true,
            checkCompatibility: vi.fn(),
            checkBluetoothSupport: () => true,
            checkSerialSupport: () => true,
            checkUsbSupport: () => true,
            isAndroid: () => false,
            isNetworkOnlyBrowser: () => false,
            isTauri: () => true,
            usesNativeDfu: () => true,
        }));

        try {
            const { default: handler } = await import("../../src/js/device_handler");

            expect(handler.dfuProtocol).not.toBe(dfuProtocol);
            expect(handler.dfuProtocol.transport).toBeInstanceOf(TauriDfuTransportMock);
        } finally {
            vi.doUnmock("../../src/js/utils/checkCompatibility");
            vi.resetModules();
        }
    });
});

// The connect menu reads the bridge list through a computed over DeviceHandler. The module
// default-exports reactive(DeviceHandler), so a refresh must invalidate that computed.
describe("DeviceHandler.currentTcpPorts reactivity", () => {
    beforeEach(() => {
        resetPortHandler();
    });

    it("invalidates a computed over currentTcpPorts when a refresh finds a bridge", async () => {
        const tcpPorts = computed(() => DeviceHandler.currentTcpPorts);
        expect(tcpPorts.value).toHaveLength(0);

        serial.getDevices.mockResolvedValue([
            { path: "tcp://10.1.1.208:5761", displayName: "betaflight-bridge-f8a260" },
        ]);
        await DeviceHandler.updateDeviceList("tcp");

        expect(tcpPorts.value).toHaveLength(1);
        expect(DeviceHandler.tcpAvailable).toBe(true);
    });
});
