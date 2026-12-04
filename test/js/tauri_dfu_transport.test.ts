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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------------------
// TauriDfuTransport: the native USB DFU transport for the Tauri app on Linux and
// macOS, whose webviews have no WebUSB (#5863). The Rust side is src-tauri/src/dfu.rs;
// these tests pin the command names and argument shapes it expects, and the
// translation of its errors into the ones UsbDfuProtocol already reacts to.
// ---------------------------------------------------------------------------

const invoke = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("../../src/js/protocols/devices", () => ({
    usbDevices: {
        filters: [
            { vendorId: 0x0483, productId: 0xdf11 }, // STM32 DFU
            { vendorId: 0x2e3c, productId: 0xdf11 }, // AT32 DFU
        ],
    },
}));

const { default: TauriDfuTransport } = await import("../../src/js/protocols/TauriDfuTransport");
type NativeUsbDevice = import("../../src/js/protocols/TauriDfuTransport").NativeUsbDevice;

const stmDfu = (overrides: Partial<NativeUsbDevice> = {}): NativeUsbDevice => ({
    deviceName: "001:12",
    vendorId: 0x0483,
    productId: 0xdf11,
    serialNumber: "STM32SERIAL",
    productName: "STM32 BOOTLOADER",
    manufacturerName: "STMicroelectronics",
    ...overrides,
});

const keyboard: NativeUsbDevice = {
    deviceName: "001:3",
    vendorId: 0x413c,
    productId: 0x2107,
    serialNumber: null,
    productName: "Dell USB Entry Keyboard",
    manufacturerName: "Dell",
};

// Route the mocked invoke per command name, not per call order: the constructor
// starts the device monitor, which would otherwise take ordered mock values.
type Handler = (args?: Record<string, unknown>) => unknown;
let handlers: Record<string, Handler>;

function installInvoke() {
    handlers = { dfu_list_devices: () => [] };
    invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
        const handler = handlers[cmd];
        if (!handler) {
            throw new Error(`unmocked command: ${cmd}`);
        }
        return handler(args);
    });
}

const argsFor = (cmd: string) => invoke.mock.calls.find(([name]) => name === cmd)?.[1];

function makeTransport() {
    const transport = new TauriDfuTransport();
    transport.stopDeviceMonitoring();
    return transport;
}

async function makeOpenTransport() {
    const transport = makeTransport();
    handlers.dfu_open = () => null;
    await transport.open(transport.createPort(stmDfu()));
    return transport;
}

beforeEach(() => {
    installInvoke();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    invoke.mockReset();
});

describe("TauriDfuTransport enumeration", () => {
    it("lists only the devices matching the USB filters", async () => {
        handlers.dfu_list_devices = () => [stmDfu(), keyboard, stmDfu({ deviceName: "001:13", vendorId: 0x2e3c })];
        const transport = makeTransport();

        const ports = await transport.getDevices();

        expect(ports.map((port) => port.port.deviceName)).toEqual(["001:12", "001:13"]);
        expect(ports[0]).toMatchObject({
            path: "usb_STM32SERIAL",
            displayName: "Betaflight STM32 BOOTLOADER",
            vendorId: 0x0483,
            productId: 0xdf11,
        });
    });

    it("names a device without a serial number by its bus address", async () => {
        handlers.dfu_list_devices = () => [stmDfu({ serialNumber: null, productName: null })];
        const transport = makeTransport();

        const [port] = await transport.getDevices();

        expect(port.path).toBe("usb_001:12");
        expect(port.displayName).toBe("Betaflight DFU Device");
    });

    it("reports no devices rather than throwing when enumeration fails", async () => {
        handlers.dfu_list_devices = () => {
            throw { kind: "other", message: "enumeration failed" };
        };
        const transport = makeTransport();

        await expect(transport.getDevices()).resolves.toEqual([]);
    });

    it("hands back a connected device without a prompt, announcing it once", async () => {
        handlers.dfu_list_devices = () => [stmDfu()];
        const transport = makeTransport();
        const added = vi.fn();
        transport.addEventListener("addedDevice", added);

        const first = await transport.requestPermission();
        const second = await transport.requestPermission();

        expect(first?.path).toBe("usb_STM32SERIAL");
        expect(second?.path).toBe("usb_STM32SERIAL");
        expect(added).toHaveBeenCalledTimes(1);
        expect(transport.emitsAddedDeviceOnPermissionGrant).toBe(true);
    });

    it("resolves null from requestPermission when no DFU device is connected", async () => {
        handlers.dfu_list_devices = () => [keyboard];
        const transport = makeTransport();

        await expect(transport.requestPermission()).resolves.toBeNull();
    });
});

describe("TauriDfuTransport hotplug", () => {
    it("reports a device that appeared and one that went away", async () => {
        const transport = makeTransport();
        const added = vi.fn();
        const removed = vi.fn();
        transport.addEventListener("addedDevice", added);
        transport.addEventListener("removedDevice", removed);

        handlers.dfu_list_devices = () => [stmDfu()];
        await transport._checkDeviceChanges();
        handlers.dfu_list_devices = () => [];
        await transport._checkDeviceChanges();

        expect((added.mock.calls[0][0] as CustomEvent).detail.path).toBe("usb_STM32SERIAL");
        expect((removed.mock.calls[0][0] as CustomEvent).detail.path).toBe("usb_STM32SERIAL");
    });

    it("does not report a board mid-flash as removed when enumeration fails", async () => {
        handlers.dfu_list_devices = () => [stmDfu()];
        const transport = makeTransport();
        await transport._checkDeviceChanges();
        const removed = vi.fn();
        transport.addEventListener("removedDevice", removed);

        handlers.dfu_list_devices = () => {
            throw { kind: "other", message: "enumeration failed" };
        };
        await transport._checkDeviceChanges();

        expect(removed).not.toHaveBeenCalled();
    });

    it("forgets the open device once it leaves the bus", async () => {
        handlers.dfu_list_devices = () => [stmDfu()];
        const transport = await makeOpenTransport();
        await transport._checkDeviceChanges();

        handlers.dfu_list_devices = () => [];
        await transport._checkDeviceChanges();

        expect(transport.getConnectedDevice()).toBeNull();
    });

    it("reports a board that re-enumerated under the same serial as removed and added, and forgets the open handle", async () => {
        handlers.dfu_list_devices = () => [stmDfu()];
        const transport = await makeOpenTransport();
        await transport._checkDeviceChanges();
        const events: string[] = [];
        transport.addEventListener("removedDevice", (e) => events.push(`removed ${(e as CustomEvent).detail.path}`));
        transport.addEventListener("addedDevice", (e) => events.push(`added ${(e as CustomEvent).detail.path}`));

        // Same serial number, so the same usb_ path, but a new bus address.
        handlers.dfu_list_devices = () => [stmDfu({ deviceName: "001:42" })];
        await transport._checkDeviceChanges();

        expect(events).toEqual(["removed usb_STM32SERIAL", "added usb_STM32SERIAL"]);
        expect(transport.getConnectedDevice()).toBeNull();
    });

    it("polls on its own once constructed", async () => {
        vi.useFakeTimers();
        handlers.dfu_list_devices = () => [stmDfu()];
        const transport = new TauriDfuTransport();
        const added = vi.fn();
        transport.addEventListener("addedDevice", added);

        await vi.advanceTimersByTimeAsync(1000);
        transport.stopDeviceMonitoring();

        expect(added).toHaveBeenCalledTimes(1);
    });

    it("waits for a DFU device that was not there when it started", async () => {
        vi.useFakeTimers();
        handlers.dfu_list_devices = () => [stmDfu({ serialNumber: "ALREADY" })];
        const transport = makeTransport();

        const waiting = transport.waitForDfuDevice(5000, 100);
        await vi.advanceTimersByTimeAsync(100);
        handlers.dfu_list_devices = () => [stmDfu({ serialNumber: "ALREADY" }), stmDfu({ deviceName: "001:20" })];
        await vi.advanceTimersByTimeAsync(100);

        await expect(waiting).resolves.toMatchObject({ path: "usb_STM32SERIAL" });
    });

    it("gives up waiting once the timeout passes", async () => {
        vi.useFakeTimers();
        const transport = makeTransport();

        const waiting = transport.waitForDfuDevice(300, 100);
        await vi.advanceTimersByTimeAsync(400);

        await expect(waiting).resolves.toBeNull();
    });
});

describe("TauriDfuTransport device lifecycle", () => {
    it("opens the device by its native name and reports it connected", async () => {
        const transport = await makeOpenTransport();

        expect(argsFor("dfu_open")).toEqual({ deviceName: "001:12" });
        expect(transport.getConnectedDevice()).toBe("usb_STM32SERIAL");
    });

    it("raises a SecurityError when the OS refuses access, which usbdfu turns into the udev notice", async () => {
        handlers.dfu_open = () => {
            throw { kind: "permissionDenied", message: "Permission denied (os error 13)" };
        };
        const transport = makeTransport();

        const error = await transport.open(transport.createPort(stmDfu())).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(Error);
        expect((error as Error).name).toBe("SecurityError");
        expect((error as Error).message).toBe("Permission denied (os error 13)");
        expect(transport.getConnectedDevice()).toBeNull();
    });

    it("keeps 'busy' in a failed claim's message, which usbdfu retries on", async () => {
        const transport = await makeOpenTransport();
        handlers.dfu_claim_interface = () => {
            throw { kind: "busy", message: "Unable to claim interface 0: device or resource busy" };
        };

        await expect(transport.claimInterface(0)).rejects.toThrow(/busy/);
    });

    it("claims, switches alternate setting and releases by interface number", async () => {
        const transport = await makeOpenTransport();
        handlers.dfu_claim_interface = () => null;
        handlers.dfu_select_alternate_interface = () => null;
        handlers.dfu_release_interface = () => null;

        await transport.claimInterface(0);
        await transport.selectAlternateInterface(0, 1);
        await transport.releaseInterface(0);

        expect(argsFor("dfu_claim_interface")).toEqual({ interfaceNumber: 0 });
        expect(argsFor("dfu_select_alternate_interface")).toEqual({ interfaceNumber: 0, alternateSetting: 1 });
        expect(argsFor("dfu_release_interface")).toEqual({ interfaceNumber: 0 });
    });

    it("skips the release when nothing was opened", async () => {
        const transport = makeTransport();

        await transport.releaseInterface(0);

        expect(argsFor("dfu_release_interface")).toBeUndefined();
    });

    it("closes in Rust and forgets the device even when the close fails", async () => {
        const transport = await makeOpenTransport();
        handlers.dfu_close = () => {
            throw { kind: "other", message: "close failed" };
        };

        await expect(transport.close()).rejects.toThrow("close failed");

        expect(transport.getConnectedDevice()).toBeNull();
    });

    it("resets only an open device", async () => {
        handlers.dfu_reset = () => null;
        const closed = makeTransport();
        await closed.reset();
        expect(argsFor("dfu_reset")).toBeUndefined();

        const open = await makeOpenTransport();
        await open.reset();
        expect(invoke).toHaveBeenCalledWith("dfu_reset", undefined);
    });
});

describe("TauriDfuTransport control transfers", () => {
    const getStatus = { requestType: "class", recipient: "interface", request: 3, value: 0, index: 0 };
    const dnload = { requestType: "class", recipient: "interface", request: 1, value: 2, index: 0 };

    it("sends the setup packet and length, and returns the bytes", async () => {
        const transport = await makeOpenTransport();
        handlers.dfu_control_transfer_in = () => ({ status: "ok", data: [0, 1, 0, 0, 2, 0] });

        const result = await transport.controlTransferIn(getStatus, 6);

        expect(argsFor("dfu_control_transfer_in")).toEqual({ ...getStatus, length: 6 });
        expect(result.data).toBeInstanceOf(Uint8Array);
        expect([...result.data]).toEqual([0, 1, 0, 0, 2, 0]);
    });

    it("reports a stall to the descriptor reader but throws it from the protocol path", async () => {
        const transport = await makeOpenTransport();
        handlers.dfu_control_transfer_in = () => ({ status: "stall", data: [] });

        await expect(transport._rawControlTransferIn(getStatus, 6)).resolves.toEqual({
            status: "stall",
            data: new Uint8Array(0),
        });
        await expect(transport.controlTransferIn(getStatus, 6)).rejects.toThrow("stall");
    });

    it("sends the payload as a byte list", async () => {
        const transport = await makeOpenTransport();
        handlers.dfu_control_transfer_out = () => ({ status: "ok" });

        await transport.controlTransferOut(dnload, new Uint8Array([0x21, 0x00, 0x00, 0x00, 0x08]));

        expect(argsFor("dfu_control_transfer_out")).toEqual({ ...dnload, data: [0x21, 0x00, 0x00, 0x00, 0x08] });
    });

    it("sends an empty payload for a zero-length transfer", async () => {
        const transport = await makeOpenTransport();
        handlers.dfu_control_transfer_out = () => ({ status: "ok" });

        await transport.controlTransferOut(dnload, 0);

        expect(argsFor("dfu_control_transfer_out")).toMatchObject({ data: [] });
    });

    it("throws on a stalled transfer out", async () => {
        const transport = await makeOpenTransport();
        handlers.dfu_control_transfer_out = () => ({ status: "stall" });

        await expect(transport.controlTransferOut(dnload, [1])).rejects.toThrow("stall");
    });

    it("surfaces a native transfer error as an Error", async () => {
        const transport = await makeOpenTransport();
        handlers.dfu_control_transfer_in = () => {
            throw { kind: "disconnected", message: "control transfer failed: device disconnected" };
        };

        await expect(transport.controlTransferIn(getStatus, 6)).rejects.toThrow("device disconnected");
    });
});
