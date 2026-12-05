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

import { get as getConfig } from "./ConfigStorage";
import { EventBus } from "../components/eventBus";
import { serial } from "./serial";
import { getConnectionState } from "./connection_state";
import defaultDfu, { UsbDfuProtocol } from "./protocols/usbdfu";
import CapacitorDfuTransport from "./protocols/CapacitorDfuTransport";
import TauriDfuTransport from "./protocols/TauriDfuTransport";
import { isFlightControllerUsbDevice } from "./protocols/devices";
import { isExpertModeEnabled } from "./utils/isExpertModeEnabled";
import { reactive } from "vue";
import {
    checkCompatibility,
    checkBluetoothSupport,
    checkSerialSupport,
    checkUsbSupport,
    isAndroid,
    isNetworkOnlyBrowser,
    isTauri,
    usesNativeDfu,
} from "./utils/checkCompatibility";

const DEFAULT_PORT = "noselection";
const DEFAULT_BAUDS = 115200;
// Where a network-only browser starts looking. A browser has no raw sockets, so it reaches
// SITL through the websockify proxy's own port rather than the raw 5761 — the same address
// the seeded SITL bookmark uses, see sitlBookmark() in stores/connectionBookmarks.ts.
const DEFAULT_NETWORK_TARGET = "ws://127.0.0.1:6761";

const networkOnly = isNetworkOnlyBrowser();

// Create the platform-appropriate DFU protocol instance.
// On Android, use the native Capacitor transport. In the Tauri app on Linux and
// macOS, whose webviews have no WebUSB, use the native Tauri transport. Everywhere
// else, use the default WEBUSBDFU singleton (WebUSB).
function createDfuProtocol() {
    if (isAndroid()) {
        return new UsbDfuProtocol(new CapacitorDfuTransport());
    }
    if (usesNativeDfu()) {
        return new UsbDfuProtocol(new TauriDfuTransport());
    }
    return defaultDfu;
}

const dfuProtocol = createDfuProtocol();

/** A listed port, as the serial facade and the DFU protocol report it. */
export interface PortDevice {
    path: string;
    displayName: string;
    vendorId?: unknown;
    productId?: unknown;
}

/** From describeDevice(): the USB ids let a rebooted device be matched under a new path. */
export interface DeviceDescriptor {
    path: string;
    vendorId: unknown;
    productId: unknown;
}

export type DeviceType = "serial" | "bluetooth" | "usb" | "tcp";

function deviceTypeForPath(path: string): DeviceType {
    if (path.startsWith("bluetooth")) {
        return "bluetooth";
    }
    if (path.startsWith("tcp://")) {
        return "tcp";
    }
    return "serial";
}

// Names a flight controller shows up under where the port carries no USB ids to check, such as
// a Bluetooth module, which has its own name.
const DEVICE_FILTER = ["AT32", "CP210", "SPR", "STM"];

// Transports mark a port without USB ids differently: undefined (Tauri), "unknown" (Bluetooth)
// or 0 (TCP, WebSocket, Capacitor BLE).
function hasUsbIds(device: PortDevice): boolean {
    return typeof device.vendorId === "number" && device.vendorId !== 0;
}

/** Whether a port is recognisably a flight controller: by its USB ids, or by name where it has none. */
function isRecognisedDevice(device: PortDevice): boolean {
    if (hasUsbIds(device)) {
        return isFlightControllerUsbDevice(device.vendorId, device.productId);
    }
    return DEVICE_FILTER.some((filter) => device.displayName.includes(filter));
}

function firstRecognisedPath(ports: PortDevice[]): string | undefined {
    return ports.find(isRecognisedDevice)?.path;
}

// The serial facade and the DFU protocol announce devices as CustomEvents carrying the device.
function eventDetail<T>(event: Event): T {
    return (event as CustomEvent<T>).detail;
}

/** True when both lists hold the same paths in the same order. */
function samePaths(a: PortDevice[], b: PortDevice[]) {
    return a.length === b.length && a.every((device, index) => device.path === b[index].path);
}

class DeviceHandler {
    logHead = "[DEVICEHANDLER]";

    currentSerialPorts: PortDevice[] = [];
    currentUsbPorts: PortDevice[] = [];
    currentBluetoothPorts: PortDevice[] = [];
    currentTcpPorts: PortDevice[] = [];

    // "Reconnect in progress" is the connection state being in REBOOTING/RECONNECTING,
    // read in selectActivePort() via getConnectionState().isReconnecting; the
    // previously-selected port stays put as the reconnect target.

    devicePicker = {
        selectedDevice: DEFAULT_PORT as string,
        selectedBauds: DEFAULT_BAUDS,
        portOverride: getConfig("portOverride", networkOnly ? DEFAULT_NETWORK_TARGET : "/dev/rfcomm0").portOverride,
        virtualMspVersion: getConfig("virtualMspVersion", "1.46.0").virtualMspVersion,
        autoConnect: getConfig("autoConnect", false).autoConnect,
    };

    devicePickerDisabled = false;

    bluetoothAvailable = false;
    dfuAvailable = false;
    portAvailable = false;
    tcpAvailable = false;

    showBluetoothOption: boolean;
    showSerialOption: boolean;
    showUsbOption: boolean;
    showTcpOption: boolean;

    showVirtualMode: boolean;
    showManualMode: boolean;
    showAllSerialDevices: boolean;

    // Expose the DFU protocol instance for other modules
    dfuProtocol = dfuProtocol;

    constructor() {
        checkCompatibility();

        this.showBluetoothOption = checkBluetoothSupport();
        this.showSerialOption = checkSerialSupport();
        this.showUsbOption = checkUsbSupport();
        this.showTcpOption = isTauri();

        console.log(`${this.logHead} Bluetooth available: ${this.showBluetoothOption}`);
        console.log(`${this.logHead} Serial available: ${this.showSerialOption}`);
        console.log(`${this.logHead} DFU available: ${this.showUsbOption}`);

        this.showVirtualMode = getConfig("showVirtualMode", false).showVirtualMode;
        this.showManualMode = getConfig("showManualMode", false).showManualMode;
        this.showAllSerialDevices = getConfig("showAllSerialDevices", false).showAllSerialDevices;
    }

    initialize() {
        EventBus.$on("ports-input:request-permission-bluetooth", () => this.requestDevicePermission("bluetooth"));
        EventBus.$on("ports-input:request-permission-serial", () => this.requestDevicePermission("serial"));
        EventBus.$on("ports-input:request-permission-usb", () => this.requestDevicePermission("usb"));
        EventBus.$on("ports-input:change", this.onChangeSelectedPort.bind(this));

        // Use serial for all protocol events
        serial.addEventListener("addedDevice", (event) => {
            const detail = eventDetail<PortDevice | undefined>(event);

            if (detail?.path?.startsWith("bluetooth")) {
                this.handleDeviceAdded(detail, "bluetooth");
            } else if (detail?.path?.startsWith("tcp://")) {
                this.handleDeviceAdded(detail, "tcp");
            } else {
                this.handleDeviceAdded(detail, "serial");
            }
        });

        serial.addEventListener("removedDevice", (event) => {
            this.removedSerialDevice(eventDetail(event));
        });

        // Keep USB listener separate as it's not part of the serial protocols
        dfuProtocol.addEventListener("addedDevice", (event) => this.addedUsbDevice(eventDetail(event)));
        dfuProtocol.addEventListener("removedDevice", (event) => this.removedUsbDevice(eventDetail(event)));

        // Initial device discovery using the serial facade
        void this.refreshAllDeviceLists();
    }

    // Refactored refreshAllDeviceLists to use updateDeviceList
    async refreshAllDeviceLists() {
        // Update all device lists in parallel
        return Promise.all([
            this.updateDeviceList("serial"),
            this.updateDeviceList("bluetooth"),
            this.updateDeviceList("usb"),
            this.updateDeviceList("tcp"),
        ]).then(() => {
            this.selectActivePort();
        });
    }

    setShowVirtualMode(showVirtualMode: boolean) {
        this.showVirtualMode = showVirtualMode;
        this.selectActivePort();
    }

    setShowManualMode(showManualMode: boolean) {
        this.showManualMode = showManualMode;
        this.selectActivePort();
    }

    /**
     * The manual entry is a development option behind expert mode, except on a network-only
     * browser. There it is the only way to reach a flight controller, so neither expert mode nor
     * a development-option reset may take it away.
     *
     * @returns {boolean} Whether to offer manual/network targets in the UI.
     */
    manualModeAvailable(): boolean {
        return networkOnly || (this.showManualMode && isExpertModeEnabled());
    }

    setShowAllSerialDevices(showAllSerialDevices: boolean) {
        this.showAllSerialDevices = showAllSerialDevices;
        this.selectActivePort();
    }

    removedSerialDevice(device: { path?: string } | string | null | undefined) {
        console.log(`${this.logHead} Device removal event received:`, device);

        // Get device path safely
        const devicePath = (typeof device === "string" ? device : device?.path) || null;

        if (!devicePath) {
            console.warn(`${this.logHead} Device removal event missing path information`, device);
            // Still update ports, but don't try to use the undefined path
            void this.updateDeviceList("serial").then(() => {
                this.selectActivePort();
            });
            return;
        }

        // Update the appropriate ports list based on the device type
        const updatePromise = this.updateDeviceList(deviceTypeForPath(devicePath));

        const wasSelectedPort = this.devicePicker.selectedDevice === devicePath;

        void updatePromise.then(() => {
            if (wasSelectedPort) {
                this.selectActivePort();

                // Send event for UI components that might need to update
                EventBus.$emit("device-handler:device-removed", devicePath);
            }
        });
    }

    addedUsbDevice(device: PortDevice | null | undefined) {
        void this.updateDeviceList("usb").then(() => {
            const selectedDevice = this.selectActivePort(device);
            if (selectedDevice === device?.path) {
                // Send event when the port handler auto selects a new USB device
                EventBus.$emit("device-handler:auto-select-usb-device", selectedDevice);
            }
        });
    }

    removedUsbDevice(device: { path?: string } | string | null | undefined) {
        console.log(`${this.logHead} USB device removal event received:`, device);

        const devicePath = (typeof device === "string" ? device : device?.path) || null;

        if (!devicePath) {
            console.warn(`${this.logHead} USB device removal event missing path information`, device);
            void this.updateDeviceList("usb").then(() => {
                this.selectActivePort();
            });
            return;
        }

        const wasSelectedPort = this.devicePicker.selectedDevice === devicePath;

        void this.updateDeviceList("usb").then(() => {
            this.selectActivePort();

            if (wasSelectedPort) {
                EventBus.$emit("device-handler:device-removed", devicePath);
            }
        });
    }

    onChangeSelectedPort(port: string) {
        this.devicePicker.selectedDevice = port;
    }

    /**
     * Request permission for a device of the specified type
     * @param {string} deviceType - Type of device ('serial', 'bluetooth', 'usb')
     */
    async requestDevicePermission(protocol: "serial" | "bluetooth" | "usb") {
        try {
            const port = await (protocol === "usb"
                ? dfuProtocol.requestPermission()
                : serial.requestPermissionDevice(this.showAllSerialDevices, protocol));

            if (port) {
                console.log(`${this.logHead} Permission granted for ${protocol} device:`, port);

                await this.updateDeviceList(protocol);

                this.selectActivePort(port);
            } else {
                console.log(`${this.logHead} Permission request cancelled or failed for ${protocol} device`);
            }
        } catch (error) {
            console.error(`${this.logHead} Error requesting permission for ${protocol} device:`, error);
        }
    }

    sortPorts(ports: PortDevice[]) {
        return ports.sort(function (a, b) {
            const locale = typeof window !== "undefined" && window.navigator ? window.navigator.language : "en";

            return a.path.localeCompare(b.path, locale, {
                numeric: true,
                sensitivity: "base",
            });
        });
    }

    /**
     * Describe a listed device well enough to recognise it after a reboot. A re-enumerating
     * device usually comes back under a NEW path (the browser mints a fresh SerialPort object),
     * so the USB ids travel with it.
     * @param {string} path - a device path
     * @returns {?{path: string, vendorId: *, productId: *}} null when the path is not listed
     */
    describeDevice(path: string): DeviceDescriptor | null {
        const device = [...this.currentSerialPorts, ...this.currentBluetoothPorts].find((port) => port.path === path);

        return device ? { path: device.path, vendorId: device.vendorId, productId: device.productId } : null;
    }

    /**
     * The listed device matching a descriptor: the same path if it came back as itself, otherwise
     * the same make. Undefined while it is away.
     *
     * The make comparison needs both ids: SerialPortInfo carries usbVendorId/usbProductId for USB
     * ports only, so a platform-native port (a built-in COM port, a Bluetooth SPP one) has neither
     * and `undefined === undefined` would match it to any other port without ids.
     * @param {?{path: string, vendorId: *, productId: *}} target - from describeDevice()
     * @returns {object|undefined} the device wrapper
     */
    findDescribedDevice(target: DeviceDescriptor | null | undefined): PortDevice | undefined {
        if (!target) {
            return undefined;
        }

        const devices = [...this.currentSerialPorts, ...this.currentBluetoothPorts];
        const byPath = devices.find((device) => device.path === target.path);

        if (byPath || target.vendorId === undefined || target.productId === undefined) {
            return byPath;
        }

        return devices.find((device) => device.vendorId === target.vendorId && device.productId === target.productId);
    }

    /**
     * Whether a path is one of the listed serial ports. Asked of the list rather than read
     * from the path: each serial transport names its ports its own way (Web Serial
     * "serial_N", Capacitor "capacitor-...", Tauri the OS path such as "/dev/ttyACM0" or
     * "COM8"), and a prefix check misses the ones it does not know.
     * @param path - a device path
     * @returns true when the serial list holds this path
     */
    isSerialDevicePath(path: string | null | undefined): boolean {
        return !!path && this.currentSerialPorts.some((device) => device.path === path);
    }

    /**
     * @param {string} path - a device path
     * @returns {boolean} true when the serial, Bluetooth or USB list holds this path
     */
    isKnownDevicePath(path: string | null | undefined): boolean {
        if (!path) {
            return false;
        }

        return [this.currentSerialPorts, this.currentBluetoothPorts, this.currentUsbPorts, this.currentTcpPorts].some(
            (devices) => devices.some((device) => device.path === path),
        );
    }

    /**
     * The device a live connection is on. A DFU connection overrides the serial match, even when
     * its device is not listed.
     */
    private connectedDevice(): PortDevice | undefined {
        let device: PortDevice | undefined;

        // Match on the stable connectionId (which every serial/BLE transport sets to the device
        // path on connect) rather than object identity — getConnectedDevice() returns
        // transport-specific values (raw handles, strings) that never equal the wrapper objects
        // held in the device lists. Search both the serial and Bluetooth lists so a BLE-connected
        // device is selected too (BLE paths live in currentBluetoothPorts).
        if (serial.connected) {
            device =
                this.currentSerialPorts.find((port) => port.path === serial.connectionId) ||
                this.currentBluetoothPorts.find((port) => port.path === serial.connectionId) ||
                this.currentTcpPorts.find((port) => port.path === serial.connectionId);
        }

        if (dfuProtocol.usbDevice) {
            const connectedPortPath = dfuProtocol.getConnectedDevice();
            device = this.currentUsbPorts.find((port) => port.path === connectedPortPath);
        }

        return device;
    }

    /**
     * The device to pick when nothing is connected, in order of preference. Falls back to the
     * last rule's (falsy) result, exactly as the sequential checks did.
     */
    private fallbackDevicePath(suggestedDevice: { path: string } | false | null | undefined): string | undefined {
        const recognised =
            // Mid-reboot, prefer the device that was rebooted. A plug-in raises a burst of events
            // and another device can be added while the FC is away; without this the selection
            // follows whichever event arrived last, and the reconnect aims at a device nobody
            // asked for. A preference, not a restriction: if the rebooted device is not back, the
            // rules below still apply, so a board that returns as something else is not locked out.
            this.findDescribedDevice(getConnectionState().rebootTarget)?.path ||
            // The code reads suggestedDevice from an addedDevice event. updateDeviceList() reads
            // the transport again after that. The device can be absent at this point. On Linux,
            // udev and ModemManager remove a CDC-ACM node and add it again while they examine it.
            // Auto-connect fails if the selection holds a path that the transport does not list.
            (suggestedDevice && this.isKnownDevicePath(suggestedDevice.path) ? suggestedDevice.path : undefined) ||
            // Otherwise some USB, then serial, then Bluetooth port that the filter recognises.
            firstRecognisedPath(this.currentUsbPorts) ||
            firstRecognisedPath(this.currentSerialPorts) ||
            firstRecognisedPath(this.currentBluetoothPorts);

        if (recognised) {
            return recognised;
        }

        // During a reconnect, keep the device from the last selection. Do not change it to
        // "noselection". The device is absent for a short time only. If it comes back with a new
        // id, the addedDevice event selects it again. Do not use virtual or manual here: the
        // rebooting device is only transiently absent, and a virtual/manual fallback would hijack
        // the selection mid-reboot and leave the configurator pointed at the wrong "device".
        if (getConnectionState().isReconnecting) {
            return this.devicePicker.selectedDevice;
        }

        // The Android app has no USB permission until Connect asks for it, and Connect only asks
        // when nothing is selected. A virtual or manual default would take that first press, so
        // leave both to an explicit pick in the device picker.
        if (isAndroid()) {
            return recognised;
        }

        // Expert-only fallbacks: only surface virtual/manual when expert mode is on.
        if (isExpertModeEnabled() && this.showVirtualMode) {
            return "virtual";
        }
        if (this.manualModeAvailable()) {
            return "manual";
        }

        return recognised;
    }

    selectActivePort(suggestedDevice: { path: string } | false | null | undefined = false): string | undefined {
        // If there is a connection, return it
        const connected = this.connectedDevice();
        if (connected) {
            console.log(`${this.logHead} Using connected device: ${connected.path}`);
            return connected.path;
        }

        const selectedDevice = this.fallbackDevicePath(suggestedDevice);

        // Return the default port if no other port was selected
        const previousDevice = this.devicePicker.selectedDevice;
        this.devicePicker.selectedDevice = selectedDevice || DEFAULT_PORT;

        // One plug-in gives a burst of device events. Each event runs this function and gets the
        // same result. Log the selection only when it changes.
        if (this.devicePicker.selectedDevice !== previousDevice) {
            console.log(
                `${this.logHead} Automatically selected device is '${this.devicePicker.selectedDevice}' - suggested:`,
                suggestedDevice,
            );
        }

        return selectedDevice;
    }

    // Create a unified handler for device addition
    handleDeviceAdded(device: PortDevice | null | undefined, deviceType: DeviceType) {
        if (!device) {
            console.warn(`${this.logHead} Invalid ${deviceType} device added event`);
            return;
        }

        console.log(`${this.logHead} ${deviceType} device added:`, device);

        // Update the appropriate device list
        const updatePromise = this.updateDeviceList(deviceType);

        void updatePromise.then(() => {
            const selectedDevice = this.selectActivePort(device);

            if (selectedDevice === device.path) {
                EventBus.$emit(`device-handler:auto-select-serial-device`, selectedDevice);
            }
        });
    }

    /**
     * Update device list with common implementation
     * @param {string} deviceType - Type of device ('serial', 'bluetooth', 'usb')
     * @returns {Promise} - Promise that resolves after updating the ports list
     */
    async updateDeviceList(deviceType: DeviceType): Promise<PortDevice[]> {
        let ports: PortDevice[] = [];

        try {
            switch (deviceType) {
                case "bluetooth":
                    if (this.showBluetoothOption) {
                        ports = await serial.getDevices("bluetooth");
                    }
                    break;
                case "usb":
                    if (this.showUsbOption) {
                        ports = await dfuProtocol.getDevices();
                    }
                    break;
                case "serial":
                    if (this.showSerialOption) {
                        ports = await serial.getDevices("serial");
                    }
                    break;
                case "tcp":
                    if (this.showTcpOption) {
                        ports = await serial.getDevices("tcp");
                    }
                    break;
                default:
                    console.warn(`${this.logHead} Unknown device type: ${deviceType}`);
                    return [];
            }

            // Sort the ports
            const orderedPorts = this.sortPorts(ports);

            // Update the appropriate properties based on device type
            let previousPorts;
            let label;

            switch (deviceType) {
                case "bluetooth":
                    previousPorts = this.currentBluetoothPorts;
                    label = "bluetooth";
                    this.bluetoothAvailable = orderedPorts.length > 0;
                    this.currentBluetoothPorts = [...orderedPorts];
                    break;
                case "usb":
                    previousPorts = this.currentUsbPorts;
                    label = "DFU";
                    this.dfuAvailable = orderedPorts.length > 0;
                    this.currentUsbPorts = [...orderedPorts];
                    break;
                case "serial":
                    previousPorts = this.currentSerialPorts;
                    label = "serial";
                    this.portAvailable = orderedPorts.length > 0;
                    this.currentSerialPorts = [...orderedPorts];
                    break;
                case "tcp":
                    previousPorts = this.currentTcpPorts;
                    label = "bridge";
                    this.tcpAvailable = orderedPorts.length > 0;
                    this.currentTcpPorts = [...orderedPorts];
                    break;
                default:
                    console.warn(`${this.logHead} Unknown device type for updating ports: ${deviceType}`);
                    return [];
            }

            // A burst of device events refreshes the same list many times. Log it only on a change.
            if (!samePaths(orderedPorts, previousPorts)) {
                console.log(`${this.logHead} Found ${label} port(s)`, orderedPorts);
            }

            return orderedPorts;
        } catch (error) {
            console.error(`${this.logHead} Error updating ${deviceType} devices:`, error);
            return [];
        }
    }
}

// We need to explicit make it reactive. If not, Vue3 does not detect correctly changes in array properties
// like currentSerialPorts, currentUsbPorts, currentBluetoothPorts
export default reactive(new DeviceHandler());
