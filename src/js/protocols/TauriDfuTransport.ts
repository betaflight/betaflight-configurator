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

import { invoke } from "@tauri-apps/api/core";
import { usbDevices } from "./devices";
import UsbDfuDescriptors from "./UsbDfuDescriptors";
import type { DfuControlSetup, DfuPort, DfuTransport } from "./usbdfu";

/** A USB device as the native `dfu_list_devices` command reports it (src-tauri/src/dfu.rs). */
export interface NativeUsbDevice {
    /** The handle the other commands take; changes when the device re-enumerates. */
    deviceName: string;
    vendorId: number;
    productId: number;
    serialNumber: string | null;
    productName: string | null;
    manufacturerName: string | null;
}

/** A DFU device as this transport lists it: the port is the native device info. */
export interface TauriDfuPort extends DfuPort {
    port: NativeUsbDevice;
}

/** How dfu.rs serialises a failed command. */
interface NativeDfuError {
    kind: string;
    message: string;
}

/** Poll interval for DFU device arrival and removal, in milliseconds. */
const DEVICE_POLL_INTERVAL_MS = 1000;

function isNativeDfuError(value: unknown): value is NativeDfuError {
    return typeof value === "object" && value !== null && "kind" in value && "message" in value;
}

/**
 * Turn a native error into an Error the DFU protocol already understands: a
 * `SecurityError` is what usbdfu's reportOpenFailure reads as "the OS refused
 * access" (the udev notice on Linux), and the claim retry keys off "busy" in the
 * message, which dfu.rs puts there.
 */
function toError(error: unknown): Error {
    if (error instanceof Error) {
        return error;
    }
    if (isNativeDfuError(error)) {
        const result = new Error(error.message);
        if (error.kind === "permissionDenied") {
            result.name = "SecurityError";
        }
        return result;
    }
    return new Error(String(error));
}

/**
 * Native USB DFU transport for the Tauri desktop app on Linux and macOS, whose
 * webviews (WebKitGTK, WKWebView) have no WebUSB (#5863). The transfers run in
 * Rust through nusb; see src-tauri/src/dfu.rs.
 *
 * A desktop OS has no per-device permission prompt: access is the udev rule on
 * Linux and is always granted on macOS. So every connected device that matches
 * the USB filters is listed, and a device that cannot be opened fails at open()
 * with a SecurityError.
 *
 * Events: "addedDevice", "removedDevice"
 */
class TauriDfuTransport extends UsbDfuDescriptors implements DfuTransport {
    ports: TauriDfuPort[];
    currentDeviceName: string | null;
    currentPortPath: string | null;
    deviceMonitorInterval: ReturnType<typeof setInterval> | null;
    deviceCheckInFlight: boolean;

    constructor() {
        super();
        this.logHead = "[TAURI DFU]";
        this.ports = [];
        this.currentDeviceName = null;
        this.currentPortPath = null;
        this.deviceMonitorInterval = null;
        this.deviceCheckInFlight = false;

        this.startDeviceMonitoring();
    }

    private async _invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
        try {
            return await invoke<T>(`dfu_${command}`, args);
        } catch (error) {
            throw toError(error);
        }
    }

    get available(): boolean {
        return true;
    }

    // requestPermission() dispatches addedDevice itself for a device the monitor
    // has not reported yet, so callers (webstm32.ts) must not dispatch a second one.
    get emitsAddedDeviceOnPermissionGrant(): boolean {
        return true;
    }

    createPort(device: NativeUsbDevice): TauriDfuPort {
        const identifier = device.serialNumber || device.deviceName;
        return {
            path: `usb_${identifier}`,
            displayName: `Betaflight ${device.productName || "DFU Device"}`,
            vendorId: device.vendorId,
            productId: device.productId,
            manufacturerName: device.manufacturerName ?? undefined,
            productName: device.productName ?? undefined,
            port: device,
        };
    }

    private _matchesFilter(device: NativeUsbDevice): boolean {
        return (usbDevices?.filters || []).some(
            (f) => device.vendorId === f.vendorId && device.productId === f.productId,
        );
    }

    /** The connected devices that match the USB filters, enumerated fresh. */
    private async _listPorts(): Promise<TauriDfuPort[]> {
        const devices = await this._invoke<NativeUsbDevice[]>("list_devices");
        return devices.filter((device) => this._matchesFilter(device)).map((device) => this.createPort(device));
    }

    async getDevices(): Promise<TauriDfuPort[]> {
        try {
            return await this._listPorts();
        } catch (error) {
            console.error(`${this.logHead} Error listing devices:`, error);
            return [];
        }
    }

    /** No prompt to show: hands back the first connected DFU device, if any. */
    async requestPermission(): Promise<TauriDfuPort | null> {
        const ports = await this.getDevices();
        const port = ports[0];
        if (!port) {
            console.log(`${this.logHead} No DFU device connected`);
            return null;
        }
        if (!this.ports.some((known) => known.path === port.path)) {
            this.ports.push(port);
            this.dispatchEvent(new CustomEvent("addedDevice", { detail: port }));
        }
        return port;
    }

    async waitForDfuDevice(timeout = 10000, interval = 500): Promise<TauriDfuPort | null> {
        const start = Date.now();

        // Snapshot already-connected DFU devices by count so only a newly
        // appeared one is returned, even when identical boards lack serials.
        const knownDevices = new Map<string, number>();
        for (const port of await this.getDevices()) {
            knownDevices.set(port.path, (knownDevices.get(port.path) ?? 0) + 1);
        }

        while (Date.now() - start < timeout) {
            const seenNow = new Map<string, number>();
            const newPort = (await this.getDevices()).find((port) => {
                const countNow = (seenNow.get(port.path) ?? 0) + 1;
                seenNow.set(port.path, countNow);
                return countNow > (knownDevices.get(port.path) ?? 0);
            });
            if (newPort) {
                return newPort;
            }
            await new Promise((r) => setTimeout(r, interval)); // NOSONAR: polls one attempt at a time by design
        }
        return null;
    }

    startDeviceMonitoring(): void {
        if (this.deviceMonitorInterval) {
            return;
        }
        this.deviceMonitorInterval = setInterval(() => void this._pollDevices(), DEVICE_POLL_INTERVAL_MS);
    }

    stopDeviceMonitoring(): void {
        if (this.deviceMonitorInterval) {
            clearInterval(this.deviceMonitorInterval);
            this.deviceMonitorInterval = null;
        }
    }

    private async _pollDevices(): Promise<void> {
        if (this.deviceCheckInFlight) {
            return;
        }
        this.deviceCheckInFlight = true;
        try {
            await this._checkDeviceChanges();
        } finally {
            this.deviceCheckInFlight = false;
        }
    }

    async _checkDeviceChanges(): Promise<void> {
        let currentPorts: TauriDfuPort[];
        try {
            currentPorts = await this._listPorts();
        } catch (error) {
            // A failed enumeration says nothing about the devices; diffing it as
            // an empty list would report a board mid-flash as removed.
            console.warn(`${this.logHead} Error checking device changes:`, error);
            return;
        }

        // The same port only if the bus address matches too: a board with a serial number keeps
        // its usb_<serial> path when it re-enumerates between polls, but not its address, and
        // the native handle opened on the old address is dead. Report it as removed and added,
        // as WebUSB's disconnect and connect events would.
        const samePort = (a: TauriDfuPort, b: TauriDfuPort) =>
            a.path === b.path && a.port.deviceName === b.port.deviceName;
        const removedPorts = this.ports.filter((old) => !currentPorts.some((port) => samePort(port, old)));
        const addedPorts = currentPorts.filter((port) => !this.ports.some((old) => samePort(old, port)));
        this.ports = currentPorts;

        for (const removed of removedPorts) {
            if (removed.port.deviceName === this.currentDeviceName) {
                this.currentDeviceName = null;
                this.currentPortPath = null;
                this._invalidateDescriptorCache();
            }
            this.dispatchEvent(new CustomEvent("removedDevice", { detail: removed }));
        }
        for (const added of addedPorts) {
            this.dispatchEvent(new CustomEvent("addedDevice", { detail: added }));
        }
    }

    // ===== Device Lifecycle =====

    /** Opens one of this transport's own ports, whose `port` is the native device info. */
    async open(devicePort: TauriDfuPort): Promise<void> {
        const { deviceName } = devicePort.port;
        await this._invoke("open", { deviceName });
        this._invalidateDescriptorCache();
        this.currentDeviceName = deviceName;
        this.currentPortPath = devicePort.path;
        console.log(`${this.logHead} DFU device opened: ${devicePort.displayName}`);
    }

    async claimInterface(interfaceNumber: number): Promise<void> {
        await this._invoke("claim_interface", { interfaceNumber });
        console.log(`${this.logHead} Claimed interface: ${interfaceNumber}`);
    }

    async selectAlternateInterface(interfaceNumber: number, alternateSetting: number): Promise<void> {
        await this._invoke("select_alternate_interface", { interfaceNumber, alternateSetting });
        console.log(`${this.logHead} Selected interface ${interfaceNumber}, alternate setting ${alternateSetting}`);
    }

    async releaseInterface(interfaceNumber: number): Promise<void> {
        // Teardown after a failed open() runs the same path; nothing to release.
        if (!this.currentDeviceName) {
            return;
        }
        await this._invoke("release_interface", { interfaceNumber });
        console.log(`${this.logHead} Released interface: ${interfaceNumber}`);
    }

    async close(): Promise<void> {
        // Always tell Rust: the monitor may have cleared the JS state (device
        // detached) while Rust still holds the handle. dfu_close is idempotent.
        try {
            await this._invoke("close");
            console.log(`${this.logHead} DFU device closed`);
        } finally {
            this.currentDeviceName = null;
            this.currentPortPath = null;
            this._invalidateDescriptorCache();
        }
    }

    async reset(): Promise<void> {
        if (!this.currentDeviceName) {
            return;
        }
        await this._invoke("reset");
        console.log(`${this.logHead} Reset device`);
    }

    getConnectedDevice(): string | null {
        return this.currentPortPath;
    }

    // ===== Control Transfers =====

    /**
     * Perform a USB control transfer IN (device -> host), reporting the transfer status
     * ("ok"/"stall") rather than throwing, so the descriptor layer can decide what a
     * stall means for a given request.
     * @param setup - The control transfer's setup packet.
     * @param length - Maximum bytes to read.
     */
    async _rawControlTransferIn(setup: DfuControlSetup, length: number): Promise<{ status: string; data: Uint8Array }> {
        const result = await this._invoke<{ status: string; data: number[] }>("control_transfer_in", {
            requestType: setup.requestType,
            recipient: setup.recipient,
            request: setup.request,
            value: setup.value,
            index: setup.index,
            length,
        });
        return { status: result.status, data: new Uint8Array(result.data) };
    }

    /**
     * Perform a USB control transfer IN (device -> host), throwing on a failed transfer.
     * dfu.rs bounds every transfer with a 5 s timeout of its own.
     * @param setup - The control transfer's setup packet.
     * @param length - Maximum bytes to read.
     */
    async controlTransferIn(setup: DfuControlSetup, length: number): Promise<{ status: string; data: Uint8Array }> {
        const result = await this._rawControlTransferIn(setup, length);
        if (result.status === "ok") {
            return result;
        }
        throw new Error(`USB controlTransferIn failed: ${result.status}`);
    }

    /**
     * Perform a USB control transfer OUT (host -> device).
     * @param setup - The control transfer's setup packet.
     * @param data - Payload to send; an empty transfer when omitted or 0.
     */
    async controlTransferOut(
        setup: DfuControlSetup,
        data?: ArrayBuffer | ArrayLike<number> | 0,
    ): Promise<{ status: string }> {
        const result = await this._invoke<{ status: string }>("control_transfer_out", {
            requestType: setup.requestType,
            recipient: setup.recipient,
            request: setup.request,
            value: setup.value,
            index: setup.index,
            data: data ? Array.from(new Uint8Array(data)) : [],
        });
        if (result.status === "ok") {
            return { status: "ok" };
        }
        throw new Error(`USB controlTransferOut failed: ${result.status}`);
    }
}

export default TauriDfuTransport;
