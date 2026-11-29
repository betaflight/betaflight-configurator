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

/*
    USB DFU protocol implementation.

    Some references:
    https://wicg.github.io/webusb/
    https://developer.mozilla.org/en-US/docs/Web/API/WebUSB_API

    control transfers for communicating
    recipient is interface
    request type is class

    General rule to remember is that DFU doesn't like running specific operations while the device isn't in idle state
    that being said, it seems that certain level of CLRSTATUS is required before running another type of operation for
    example switching from DNLOAD to UPLOAD, etc, clearning the state so device is in dfuIDLE is highly recommended.

    This module now uses a pluggable transport layer:
    - WebUsbDfuTransport (desktop browsers with WebUSB)
    - CapacitorDfuTransport (Android via native USB APIs)
*/
import { i18n } from "../localization";
import { gui_log } from "../gui_log";
import NotificationManager from "../utils/notifications";
import { get as getConfig } from "../ConfigStorage";
import { getOS } from "../utils/checkCompatibility";
import WebUsbDfuTransport from "./WebUsbDfuTransport";
import { useConnectionStore } from "../../stores/connection";
import type { ParsedHex } from "../workers/hex_parser";
import type { UsbInterfaceDescriptor } from "./UsbDfuDescriptors";

// Error constant used when an already-authorized DFU device isn't found
export const DFU_AUTH_REQUIRED = "DFU_AUTH_REQUIRED";

/** Longest a new session waits for the previous session's device close before going ahead anyway. */
const CLEANUP_WAIT_TIMEOUT_MS = 3000;

export class DFUAuthRequiredError extends Error {
    readonly code = DFU_AUTH_REQUIRED;

    constructor() {
        super(DFU_AUTH_REQUIRED);
        this.name = "DFUAuthRequiredError";
    }
}

/** A DFU-capable USB device as the transports list it (`createPort()`). */
export interface DfuPort {
    path: string;
    displayName: string;
    vendorId?: number;
    productId?: number;
    manufacturerName?: string;
    productName?: string;
    /** The transport's own device handle (a WebUSB `USBDevice`, or the native Android device info). */
    port?: unknown;
}

/** Setup packet of a DFU class control transfer. */
export interface DfuControlSetup {
    requestType: string;
    recipient: string;
    request: number;
    value: number;
    index: number;
}

/** Bytes as they come back from a control transfer IN or a failed one (`[]`). */
type DfuBytes = Uint8Array | number[];

/** Payload of a control transfer OUT: a byte list, or `0` for a zero-length transfer. */
type DfuOutData = number[] | Uint8Array | 0;

interface DfuFunctionalDescriptor {
    bLength: number;
    bDescriptorType: number;
    bmAttributes: number;
    wDetachTimeOut: number;
    wTransferSize: number;
    /** Absent when the Android plugin reads a 7-byte descriptor. */
    bcdDFUVersion?: number;
}

/**
 * The transport contract shared by WebUsbDfuTransport (WebUSB) and CapacitorDfuTransport
 * (Android). It forwards "addedDevice" / "removedDevice" CustomEvents carrying a DfuPort.
 */
export interface DfuTransport extends EventTarget {
    /** True when requestPermission() already dispatches "addedDevice" itself (Android). */
    readonly emitsAddedDeviceOnPermissionGrant?: boolean;
    getDevices(): Promise<DfuPort[]>;
    requestPermission(): Promise<DfuPort | null>;
    waitForDfuDevice(timeout: number, interval: number): Promise<DfuPort | null>;
    /** Path of the open device, or null when none is open. */
    getConnectedDevice(): string | null;
    open(devicePort: DfuPort): Promise<void>;
    close(): Promise<void>;
    claimInterface(interfaceNumber: number): Promise<void>;
    /** SET_INTERFACE: selects the memory of a DfuSe device with one alternate setting per memory. */
    selectAlternateInterface?(interfaceNumber: number, alternateSetting: number): Promise<void>;
    releaseInterface(interfaceNumber: number): Promise<void>;
    reset(): Promise<void>;
    getString(index: number): Promise<string>;
    getInterfaceDescriptors(interfaceNum: number): Promise<string[]>;
    getInterfaceDescriptor(interfaceIndex: number): Promise<UsbInterfaceDescriptor | null>;
    /** Null on Android when the plugin finds no functional descriptor. */
    getFunctionalDescriptor(interfaceIndex?: number): Promise<DfuFunctionalDescriptor | null>;
    controlTransferIn(
        setup: DfuControlSetup,
        length: number,
    ): Promise<{ status: string; data: Uint8Array | ArrayBufferView | ArrayBuffer }>;
    controlTransferOut(setup: DfuControlSetup, data?: DfuOutData): Promise<{ status: string }>;
}

/** One run of equally sized pages in a memory region. */
interface DfuSector {
    num_pages: number;
    start_address: number;
    page_size: number;
    total_size: number;
    /** The run's DfuSe attribute letter has the write bit ('d'..'g'). */
    writable?: boolean;
}

/**
 * Parses one sector run of a DfuSe memory descriptor, such as "04*016Kg": the page count, the
 * page size with its unit, and the attribute letter, 'a' + (bit0 readable | bit1 erasable |
 * bit2 writable) - 1. Returns null when the run is malformed.
 */
function parseSectorRun(run: string): { num_pages: number; page_size: number; writable: boolean } | null {
    const parts = run.split("*");
    if (parts.length !== 2) {
        return null;
    }

    const num_pages = Number.parseInt(parts[0]);
    let page_size = Number.parseInt(parts[1]);
    if (!page_size) {
        return null;
    }

    const unit = parts[1].slice(-2, -1);
    if (unit === "K" || unit === "M") {
        // "M" is treated as "K", as before
        page_size *= 1024;
    }

    const attributeText = parts[1].trim();
    const attribute = (attributeText.codePointAt(attributeText.length - 1) ?? 0) - 0x60;
    const writable = attribute >= 1 && attribute <= 7 && (attribute & 4) !== 0;

    return { num_pages, page_size, writable };
}

/** The layout being flashed; `type` is absent only on the placeholder before chip detection. */
interface FlashLayout {
    type?: string;
    start_address: number;
    total_size: number;
    sectors: DfuSector[];
}

/** One memory region parsed from a DFU interface string such as "@Internal Flash  /0x08000000/04*016Kg". */
interface DfuMemory extends FlashLayout {
    type: string;
    /** Alternate setting the descriptor came from (its position in the interface's list). */
    alt?: number;
    /** Attribute letter of the last sector run has the write bit ('d'..'g'). */
    writable?: boolean;
}

/** Memory regions keyed by their lower-cased type ("internal_flash", "option_bytes", ...). */
type ChipInfo = Partial<Record<string, DfuMemory>>;

type FlashMessageType = "NEUTRAL" | "VALID" | "INVALID" | "ACTION" | "ERASING" | "FLASHING" | "VERIFYING";

/** What the firmware flasher passes to connect(). */
export interface DfuConnectOptions {
    exitDfu?: boolean;
    erase_chip?: boolean;
    bareBoard?: string;
    // Method syntax: the type is undefined whenever flashMessageTypes was not supplied.
    flashingMessage?(message: string | null, type?: string): unknown;
    flashProgress?(progress: number): unknown;
    flashMessageTypes?: Partial<Record<FlashMessageType, string>>;
    resetFlashingState?(): void;
}

/** connect()'s options, normalised. */
interface DfuFlashOptions extends Pick<
    DfuConnectOptions,
    "flashingMessage" | "flashProgress" | "flashMessageTypes" | "resetFlashingState"
> {
    erase_chip: boolean;
    exitDfu: boolean;
}

/** [start, end] percentages of the progress bar given to each phase. */
interface ProgressWeights {
    erase: [number, number];
    flash: [number, number];
    verify: [number, number];
}

export class UsbDfuProtocol extends EventTarget {
    readonly logHead = "[USB DFU]";
    transport: DfuTransport;

    callback: (() => void) | null | undefined = null;
    hex: ParsedHex | null = null;
    verify_hex: number[][] = [];
    _connecting = false;
    /** The previous session's interface release and device close; a new session waits for it. */
    private pendingCleanup: Promise<void> = Promise.resolve();

    bareBoard?: string;
    // Set by connect() before any flashing step reads them.
    options?: DfuFlashOptions;
    progressWeights?: ProgressWeights;
    upload_time_start?: number;
    connectedDevice?: DfuPort;

    readonly request = {
        DETACH: 0x00, // OUT, Requests the device to leave DFU mode and enter the application.
        DNLOAD: 0x01, // OUT, Requests data transfer from Host to the device in order to load them into device internal Flash. Includes also erase commands
        UPLOAD: 0x02, // IN,  Requests data transfer from device to Host in order to load content of device internal Flash into a Host file.
        GETSTATUS: 0x03, // IN,  Requests device to send status report to the Host (including status resulting from the last request execution and the state the device will enter immediately after this request).
        CLRSTATUS: 0x04, // OUT, Requests device to clear error status and move to next step
        GETSTATE: 0x05, // IN,  Requests the device to send only the state it will enter immediately after this request.
        ABORT: 0x06, // OUT, Requests device to exit the current state/operation and enter idle state immediately.
    };

    readonly status = {
        OK: 0x00, // No error condition is present.
        errTARGET: 0x01, // File is not targeted for use by this device.
        errFILE: 0x02, // File is for this device but fails some vendor-specific verification test
        errWRITE: 0x03, // Device is unable to write memory.
        errERASE: 0x04, // Memory erase function failed.
        errCHECK_ERASED: 0x05, // Memory erase check failed.
        errPROG: 0x06, // Program memory function failed.
        errVERIFY: 0x07, // Programmed memory failed verification.
        errADDRESS: 0x08, // Cannot program memory due to received address that is out of range.
        errNOTDONE: 0x09, // Received DFU_DNLOAD with wLength = 0, but device does not think it has all of the data yet.
        errFIRMWARE: 0x0a, // Device's firmware is corrupt. It cannot return to run-time (non-DFU) operations.
        errVENDOR: 0x0b, // iString indicates a vendor-specific error.
        errUSBR: 0x0c, // Device detected unexpected USB reset signaling.
        errPOR: 0x0d, // Device detected unexpected power on reset.
        errUNKNOWN: 0x0e, // Something went wrong, but the device does not know what it was.
        errSTALLEDPKT: 0x0f, // Device stalled an unexpected request.
    };

    readonly state = {
        appIDLE: 0, // Device is running its normal application.
        appDETACH: 1, // Device is running its normal application, has received the DFU_DETACH request, and is waiting for a USB reset.
        dfuIDLE: 2, // Device is operating in the DFU mode and is waiting for requests.
        dfuDNLOAD_SYNC: 3, // Device has received a block and is waiting for the host to solicit the status via DFU_GETSTATUS.
        dfuDNBUSY: 4, // Device is programming a control-write block into its nonvolatile memories.
        dfuDNLOAD_IDLE: 5, // Device is processing a download operation. Expecting DFU_DNLOAD requests.
        dfuMANIFEST_SYNC: 6, // Device has received the final block of firmware from the host and is waiting for receipt of DFU_GETSTATUS to begin the Manifestation phase; or device has completed the Manifestation phase and is waiting for receipt of DFU_GETSTATUS.
        dfuMANIFEST: 7, // Device is in the Manifestation phase. (Not all devices will be able to respond to DFU_GETSTATUS when in this state.)
        dfuMANIFEST_WAIT_RESET: 8, // Device has programmed its memories and is waiting for a USB reset or a power on reset. (Devices that must enter this state clear bitManifestationTolerant to 0.)
        dfuUPLOAD_IDLE: 9, // The device is processing an upload operation. Expecting DFU_UPLOAD requests.
        dfuERROR: 10, // An error has occurred. Awaiting the DFU_CLRSTATUS request.
    };

    chipInfo: ChipInfo | null = null; // information about chip's memory
    flash_layout: FlashLayout = { start_address: 0, total_size: 0, sectors: [] };
    // Every memory the hex writes to, flash_layout first. More than one when the hex also holds
    // blocks for another writable flash on its own alternate setting (UM324xF: the in-package
    // QSPI flash at 0x38000000, alt 1, next to the internal flash, alt 0).
    flashTargets: DfuMemory[] = [];
    currentAlt = 0;
    transferSize = 2048; // Default USB DFU transfer size for F3,F4 and F7

    constructor(transport: DfuTransport) {
        super();

        this.transport = transport;

        if (!this.transport) {
            console.error(`${this.logHead} No transport provided`);
            return;
        }

        // Forward device events from transport
        this.transport.addEventListener("addedDevice", (e) => {
            this.dispatchEvent(new CustomEvent("addedDevice", { detail: (e as CustomEvent<DfuPort>).detail }));
        });

        this.transport.addEventListener("removedDevice", (e) => {
            this.dispatchEvent(new CustomEvent("removedDevice", { detail: (e as CustomEvent<DfuPort>).detail }));
        });
    }

    // Backward-compatible getter: device_handler.ts checks dfuProtocol.usbDevice
    // to determine if a DFU device is currently connected.
    get usbDevice(): true | null {
        return this.transport.getConnectedDevice() ? true : null;
    }

    getDevices(): Promise<DfuPort[]> {
        return this.transport.getDevices();
    }

    async requestPermission(): Promise<DfuPort | null> {
        let newPermissionPort: DfuPort | null = null;
        try {
            newPermissionPort = await this.transport.requestPermission();
            console.info("User selected USB device from permissions:", newPermissionPort);
        } catch (error) {
            console.error("User didn't select any USB device when requesting permission:", error);
        }
        return newPermissionPort;
    }

    /**
     * Wait for a DFU device to appear among already-authorized USB devices.
     * If none appear within `timeout`, rejects with an Error(DFU_AUTH_REQUIRED).
     * This allows the caller to present a user gesture to call `requestDevice`.
     */
    async waitForDfu(timeout = 10000, interval = 500): Promise<DfuPort> {
        const result = await this.transport.waitForDfuDevice(timeout, interval);
        if (result) {
            return result;
        }
        // No already-authorized DFU device found within timeout: caller must ask user
        throw new DFUAuthRequiredError();
    }

    getConnectedDevice(): string | null {
        return this.transport.getConnectedDevice();
    }

    async connect(
        devicePath: string,
        hex: ParsedHex | null,
        options?: DfuConnectOptions,
        callback?: () => void,
    ): Promise<void> {
        const connectionStore = useConnectionStore();
        if (this._connecting) {
            console.warn(`${this.logHead} Connect already in progress, ignoring duplicate call`);
            return;
        }
        this._connecting = true;

        // Don't open the device while the previous session is still closing it, or that close would
        // land on this session's device. Bounded, so a close that never settles can't wedge DFU.
        let waitTimer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
            this.pendingCleanup,
            new Promise<void>((resolve) => {
                waitTimer = setTimeout(resolve, CLEANUP_WAIT_TIMEOUT_MS);
            }),
        ]);
        clearTimeout(waitTimer);

        this.hex = hex;
        this.bareBoard = options?.bareBoard;
        this.callback = callback;

        this.options = {
            erase_chip: false,
            exitDfu: false,
            flashingMessage: options?.flashingMessage,
            flashProgress: options?.flashProgress,
            flashMessageTypes: options?.flashMessageTypes,
            resetFlashingState: options?.resetFlashingState,
        };

        if (options?.exitDfu) {
            this.options.exitDfu = true;
        } else if (options?.erase_chip) {
            this.options.erase_chip = true;
        }

        // Calculate progress weight based on whether full-chip erase is enabled
        // Full chip erase: 0-33% erase, 33-66% flash, 66-100% verify
        // Selective erase: 0-10% erase, 10-50% flash, 50-100% verify
        this.progressWeights = this.options.erase_chip
            ? { erase: [0, 33], flash: [33, 66], verify: [66, 100] }
            : { erase: [0, 10], flash: [10, 50], verify: [50, 100] };

        // reset and set some variables before we start
        this.upload_time_start = Date.now();
        this.verify_hex = [];
        this.flashTargets = [];
        this.currentAlt = 0; // a freshly opened device starts in alternate setting 0

        // reset progress bar to initial state
        this.options?.flashingMessage?.(null, this.options?.flashMessageTypes?.NEUTRAL);
        this.options?.flashProgress?.(0);

        let deviceFound: DfuPort | undefined;
        try {
            const devices = await this.getDevices();
            deviceFound = devices.find((device) => device.path === devicePath);
        } catch (error) {
            console.error(`${this.logHead} Failed to enumerate USB devices:`, error);
        }

        if (!deviceFound) {
            console.error(`${this.logHead} Device not found: ${devicePath}`);
            this.reportOpenFailure();
            this._connecting = false;
            connectionStore.connectLock = false;
            this.options?.resetFlashingState?.();
            this.callback?.();
            return;
        }

        this.connectedDevice = deviceFound;
        return this.openDevice();
    }

    flashingMessage(message: string | null, type?: string): void {
        this.options?.flashingMessage?.(message, type);
    }

    flashProgress(progress: number): void {
        this.options?.flashProgress?.(progress);
    }

    openDevice(): void {
        this.transport
            .open(this.connectedDevice!)
            .then(() => {
                void this.claimInterface(0);
            })
            .catch((error: unknown) => {
                console.log(`${this.logHead} Failed to open USB device:`, error);
                this.reportOpenFailure(error);
                this.cleanup();
            });
    }

    /**
     * A SecurityError from open() means the OS refused access to the device node: a missing
     * udev rule for the bootloader's vendor ID on Linux, a non-WinUSB driver bound to it on Windows.
     */
    private reportOpenFailure(error?: unknown): void {
        const accessDenied = (error as Error | undefined)?.name === "SecurityError";
        const os = getOS();

        gui_log(i18n.getMessage("usbDeviceOpenFail"));
        if (accessDenied && os === "Linux") {
            gui_log(i18n.getMessage("usbDeviceUdevNotice"));
        }

        let statusKey = "dfuDeviceOpenFailed";
        if (accessDenied && os === "Linux") {
            statusKey = "dfuDeviceAccessDeniedLinux";
        } else if (accessDenied && os === "Windows") {
            statusKey = "dfuDeviceAccessDeniedWindows";
        }
        this.flashingMessage(i18n.getMessage(statusKey), this.options?.flashMessageTypes?.INVALID);
    }

    closeDevice(): Promise<void> {
        return this.transport
            .close()
            .then(() => {
                gui_log(i18n.getMessage("usbDeviceClosed"));
                console.log(`${this.logHead} DFU Device closed`);
            })
            .catch((error: unknown) => {
                console.log(`${this.logHead} Failed to close USB device:`, error);
                gui_log(i18n.getMessage("usbDeviceCloseFail"));
            });
    }

    async claimInterface(interfaceNumber: number, retries = 6, delay = 1000): Promise<void> {
        for (let attempt = 1; attempt <= retries; attempt++) {
            try {
                await this.transport.claimInterface(interfaceNumber);
                console.log(`${this.logHead} Claimed interface: ${interfaceNumber}`);
                if (this.options!.exitDfu) {
                    this.leave();
                } else {
                    this.upload_procedure(0);
                }
                return;
            } catch (error) {
                const message = (error as Error).message;
                const isBusy = message?.includes("Unable to claim interface") || message?.includes("busy");
                if (isBusy && attempt < retries) {
                    console.warn(
                        `${this.logHead} Interface ${interfaceNumber} busy, retrying (${attempt}/${retries})...`,
                    );
                    await new Promise((resolve) => setTimeout(resolve, delay));
                } else {
                    console.log(`${this.logHead} Failed to claim USB device`, error);
                    this.reportOpenFailure(error);
                    this.cleanup();
                    return;
                }
            }
        }
    }

    /** Releases the interface and closes the device; resolves once the close has settled, never rejects. */
    releaseInterface(interfaceNumber: number): Promise<void> {
        return this.transport
            .releaseInterface(interfaceNumber)
            .catch((error: unknown) => {
                console.log(`${this.logHead} Could not release interface: ${interfaceNumber} (${error})`);
            })
            .then(() => {
                // releaseInterface does not work on some devices, so we close the device anyways
                return this.closeDevice();
            });
    }

    resetDevice(callback?: () => void): void {
        this.transport
            .reset()
            .then(() => {
                console.log(`${this.logHead} Reset Device`);
                callback?.();
            })
            .catch((error: unknown) => {
                console.log(`${this.logHead} Could not reset device: ${error}`);
                callback?.();
            });
    }

    getString(index: number, callback: (descriptor: string, resultCode: number) => void): void {
        this.transport
            .getString(index)
            .then((descriptor) => {
                callback(descriptor, 0);
            })
            .catch((error: unknown) => {
                console.log(`${this.logHead} USB getString failed! ${error}`);
                callback("", 1);
            });
    }

    getInterfaceDescriptors(interfaceNum: number, callback: (descriptors: string[], resultCode: number) => void): void {
        this.transport
            .getInterfaceDescriptors(interfaceNum)
            .then((descriptors) => {
                callback(descriptors, 0);
            })
            .catch((error: unknown) => {
                console.log(`${this.logHead} USB getInterfaceDescriptors failed! ${error}`);
                callback([], 1);
            });
    }

    getInterfaceDescriptor(
        _interface: number,
        callback: (descriptor: Partial<UsbInterfaceDescriptor> | null, resultCode: number) => void,
    ): void {
        this.transport
            .getInterfaceDescriptor(_interface)
            .then((descriptor) => {
                console.log(`${this.logHead} USB getInterfaceDescriptor: ${Object.values(descriptor!)}`);
                callback(descriptor, 0);
            })
            .catch((error: unknown) => {
                console.log(`${this.logHead} USB getInterfaceDescriptor failed: ${error}`);
                callback({}, 1);
            });
    }

    getFunctionalDescriptor(
        _interface: number,
        callback: (descriptor: Partial<DfuFunctionalDescriptor> | null, resultCode: number) => void,
    ): void {
        this.transport
            .getFunctionalDescriptor(_interface)
            .then((descriptor) => {
                callback(descriptor, 0);
            })
            .catch((error: unknown) => {
                console.log(`${this.logHead} USB getFunctionalDescriptor failed: ${error}`);
                callback({}, 1);
            });
    }

    getChipInfo(_interface: number, callback: (chipInfo: ChipInfo, resultCode: number) => void): void {
        this.getInterfaceDescriptors(0, (descriptors, resultCode) => {
            if (resultCode) {
                callback({}, resultCode);
                return;
            }

            // Log the raw memory-layout descriptor strings the device reported.
            // These come from the on-chip bootloader (ST ROM for STM32C5/H5), so this is
            // the fastest way to diagnose a new MCU whose layout string we don't yet handle.
            console.log(`${this.logHead} DFU memory descriptors:`, descriptors);
            const parseDescriptor = (str: string): DfuMemory | null => {
                // F303: "@Internal Flash  /0x08000000/128*0002Kg"
                // F40x: "@Internal Flash  /0x08000000/04*016Kg,01*064Kg,07*128Kg"
                // F72x: "@Internal Flash  /0x08000000/04*016Kg,01*64Kg,03*128Kg"
                // F74x: "@Internal Flash  /0x08000000/04*032Kg,01*128Kg,03*256Kg"
                // H750 SPRacing H7 EXST: "@External Flash /0x90000000/998*128Kg,1*128Kg,4*128Kg,21*128Ka"
                // H750 SPRacing H7 EXST: "@External Flash /0x90000000/1001*128Kg,3*128Kg,20*128Ka" - Early BL firmware with incorrect string, treat as above.
                // H750 Partitions: Flash, Config, Firmware, 1x BB Management block + x BB Replacement blocks)
                // AT32 F437 "@Internal Flash   /0x08000000/08*04Ka,1000*04Kg"
                if (str === "@External Flash /0x90000000/1001*128Kg,3*128Kg,20*128Ka") {
                    str = "@External Flash /0x90000000/998*128Kg,1*128Kg,4*128Kg,21*128Ka";
                }
                //AT32F43xxM
                if (str === "@Option byte   /0x1FFFC000/01*4096 g") {
                    str = "@Option bytes   /0x1FFFC000/01*4096 g";
                }
                //AT32F43xxG
                if (str === "@Option byte   /0x1FFFC000/01*512 g") {
                    str = "@Option bytes   /0x1FFFC000/01*512 g";
                }
                // GD32H7xx: Normalize "@InternalFlash" (no space) to "@Internal Flash"
                if (str.startsWith("@InternalFlash")) {
                    str = str.replace("@InternalFlash", "@Internal Flash");
                }
                // split main into [location, start_addr, sectors]
                const tmp0 = str.replaceAll(/[^\x20-\x7E]+/g, "");
                const tmp1 = tmp0.split("/");

                // G474 (and may be other G4 variants) returns
                // "@Option Bytes   /0x1FFF7800/01*048 e/0x1FFFF800/01*048 e"
                // for two banks of options bytes which may be fine in terms of descriptor syntax,
                // but as this splits into an array of size 5 instead of 3, it induces an length error.
                // Here, we blindly trim the array length to 3. While doing so may fail to
                // capture errornous patterns, but it is good to avoid this known and immediate
                // error.
                // May need to preserve the second bank if the configurator starts to really
                // support option bytes.
                if (tmp1.length > 3) {
                    console.log(`${this.logHead} parseDescriptor: shrinking long descriptor "${str}"`);
                    tmp1.length = 3;
                }

                if (!tmp1[0].startsWith("@")) {
                    return null;
                }

                // Need at least "@type", start address and a sector list. A truncated
                // string such as "@Truncated /0x1FFF0000" would otherwise dereference
                // tmp1[2] (undefined) below and throw.
                if (tmp1.length < 3 || typeof tmp1[2] !== "string") {
                    return null;
                }

                const type = tmp1[0].trim().replace("@", "");
                const start_address = Number.parseInt(tmp1[1]);

                // split sectors into array
                const sectors: DfuSector[] = [];
                let total_size = 0;
                const tmp2 = tmp1[2].split(",");

                if (tmp2.length < 1) {
                    return null;
                }

                for (const tmp2Index of tmp2) {
                    const run = parseSectorRun(tmp2Index);
                    if (!run) {
                        return null;
                    }

                    sectors.push({
                        num_pages: run.num_pages,
                        start_address: start_address + total_size,
                        page_size: run.page_size,
                        total_size: run.num_pages * run.page_size,
                        writable: run.writable,
                    });

                    total_size += run.num_pages * run.page_size;
                }

                const memory: DfuMemory = {
                    type,
                    start_address,
                    sectors,
                    total_size,
                    writable: sectors.some((sector) => sector.writable),
                };
                return memory;
            };
            // Parse each descriptor defensively: a single unrecognized memory-layout
            // string (common on brand-new silicon such as the STM32C5 ROM bootloader)
            // must not throw and abort the whole flash. Skip the ones we can't parse
            // and keep the regions we understand.
            // Some bootloaders pack several regions into one string. The UM32 ROM reports
            // "@Internal Flash   /0x08000000/64*8Kg  @External Flash   /0x38000000/128*4Kg",
            // so split at each "@" and parse every region on its own.
            // Each region keeps the alternate setting of the string it came from.
            const regions = descriptors.flatMap((descriptor, alt) =>
                descriptor
                    .split(/(?=@)/)
                    .map((region) => ({ str: region.trim(), alt }))
                    .filter((region) => region.str.length > 0),
            );
            const chipInfo = regions.reduce<ChipInfo>((o, { str, alt }) => {
                let memory: DfuMemory | null = null;
                try {
                    memory = parseDescriptor(str);
                } catch (error) {
                    // Belt-and-suspenders: never let a parser exception on one malformed
                    // string abort chip detection for the whole device.
                    console.warn(`${this.logHead} Error parsing memory descriptor "${str}":`, error);
                }
                if (!memory) {
                    console.warn(`${this.logHead} Skipping unparseable memory descriptor: "${str}"`);
                    return o;
                }
                memory.alt = alt;
                o[memory.type.toLowerCase().replace(" ", "_")] = memory;
                return o;
            }, {});
            console.log(`${this.logHead} Detected memory regions:`, Object.keys(chipInfo));
            callback(chipInfo, resultCode);
        });
    }

    controlTransfer(
        direction: "in",
        request: number,
        value: number,
        _interface: number,
        length: number,
        data: 0,
        callback: (data: DfuBytes, error: number) => void,
    ): void;
    controlTransfer(
        direction: "out",
        request: number,
        value: number,
        _interface: number,
        length: 0,
        data: DfuOutData,
        callback: (result: { status: string }) => void,
    ): void;
    controlTransfer(
        direction: "in" | "out",
        request: number,
        value: number,
        _interface: number,
        length: number,
        data: DfuOutData,
        callback: ((data: DfuBytes, error: number) => void) | ((result: { status: string }) => void),
    ): void {
        const setup: DfuControlSetup = {
            requestType: "class",
            recipient: "interface",
            request,
            value,
            index: _interface,
        };

        if (direction === "in") {
            // data is ignored
            const callbackIn = callback as (data: DfuBytes, error: number) => void;
            this.transport
                .controlTransferIn(setup, length)
                .then((result) => {
                    if (result.status === "ok") {
                        let buf: Uint8Array;
                        if (result.data instanceof Uint8Array) {
                            buf = result.data;
                        } else if (ArrayBuffer.isView(result.data)) {
                            buf = new Uint8Array(result.data.buffer, result.data.byteOffset, result.data.byteLength);
                        } else {
                            buf = new Uint8Array(result.data);
                        }
                        callbackIn(buf, 0);
                    } else {
                        throw new Error(result.status);
                    }
                })
                .catch((error: unknown) => {
                    console.log(`${this.logHead} USB controlTransfer IN failed for request: ${request} (${error})`);
                    callbackIn([], 1);
                });
        } else {
            // length is ignored
            const callbackOut = callback as (result: { status: string }) => void;
            this.transport
                .controlTransferOut(setup, data)
                .then((result) => {
                    if (result.status === "ok") {
                        callbackOut(result);
                    } else {
                        throw new Error(result.status);
                    }
                })
                .catch((error: unknown) => {
                    console.log(`${this.logHead} USB controlTransfer OUT failed for request: ${request} (${error})`);
                    if (this._connecting) {
                        this.cleanup();
                    }
                });
        }
    }

    // Routine that brings the device back to dfuIDLE before the next operation.
    //
    // Per the DFU spec, the request needed depends on the current state:
    //   - dfuERROR                      -> DFU_CLRSTATUS
    //   - dfuDNLOAD_IDLE / dfuUPLOAD_IDLE -> DFU_ABORT
    //   - busy/sync/manifest states      -> just poll GETSTATUS until it settles
    // The old code always sent DFU_CLRSTATUS. Older ST/AT32/GD32 bootloaders tolerate a
    // CLRSTATUS issued outside dfuERROR, but the STM32C5 ROM correctly STALLs it, which
    // aborted the flash right at the start of the verify phase (device was in dfuDNLOAD_IDLE
    // after writing). Sending the spec-correct request fixes C5 and stays valid elsewhere.
    //
    // Exception: some H7 bootloaders (H743 Rev.V, e.g. KAKUTEH7) wedge in dfuDNBUSY after a
    // page erase and never settle, so polling alone hangs. STM32CubeProgrammer unsticks them
    // with an undocumented CLRSTATUS pair: the first answers errUNKNOWN/dfuERROR, the second
    // OK/dfuIDLE. Only callers that have already waited out the reported poll timeout ask for
    // that (busyIsStuck) — everyone else keeps polling, so a strict bootloader is never sent a
    // CLRSTATUS it would STALL, and maxAttempts stays the backstop.
    /**
     * @param callback - Invoked once the device reaches dfuIDLE.
     * @param busyIsStuck - Caller already waited out the device-reported poll
     *   timeout, so a dfuDNBUSY read means wedged rather than working.
     */
    clearStatus(callback: (data: DfuBytes) => void, busyIsStuck = false): void {
        // Bound the retries so an unexpected/never-idling bootloader state surfaces as an
        // error instead of looping forever (a failed GETSTATUS returns an empty buffer, which
        // otherwise spins tightly since data[4] is undefined and the reported delay is 0).
        const maxAttempts = 100;
        let attempts = 0;

        const check_status = () => {
            this.controlTransfer("in", this.request.GETSTATUS, 0, 0, 6, 0, (data) => {
                const state = data[4];
                let delay = 0;
                if (data.length) {
                    delay = data[1] | (data[2] << 8) | (data[3] << 16);
                }

                if (state === this.state.dfuIDLE) {
                    callback(data);
                } else if (++attempts >= maxAttempts) {
                    console.log(
                        `${this.logHead} clearStatus: device did not reach dfuIDLE after ${maxAttempts} attempts (state: ${state})`,
                    );
                    this.flashingMessage(
                        i18n.getMessage("stm32ProgrammingFailed"),
                        this.options?.flashMessageTypes?.INVALID,
                    );
                    this.cleanup();
                } else if (state === this.state.dfuDNLOAD_IDLE || state === this.state.dfuUPLOAD_IDLE) {
                    setTimeout(() => this.controlTransfer("out", this.request.ABORT, 0, 0, 0, 0, check_status), delay);
                } else if (
                    state === this.state.dfuERROR ||
                    // Wedged: the first CLRSTATUS reports dfuERROR, which this then clears to dfuIDLE.
                    (busyIsStuck && state === this.state.dfuDNBUSY)
                ) {
                    setTimeout(
                        () => this.controlTransfer("out", this.request.CLRSTATUS, 0, 0, 0, 0, check_status),
                        delay,
                    );
                } else {
                    // Busy/sync/manifest state (or an empty/failed status read): wait and re-poll.
                    setTimeout(check_status, delay);
                }
            });
        };

        check_status();
    }

    loadAddress(address: number, callback: (data: DfuBytes) => void, abort?: boolean): void {
        this.controlTransfer(
            "out",
            this.request.DNLOAD,
            0,
            0,
            0,
            [0x21, address & 0xff, (address >> 8) & 0xff, (address >> 16) & 0xff, (address >> 24) & 0xff],
            () => {
                this.controlTransfer("in", this.request.GETSTATUS, 0, 0, 6, 0, (data) => {
                    if (data[4] === this.state.dfuDNBUSY) {
                        const delay = data[1] | (data[2] << 8) | (data[3] << 16);

                        setTimeout(() => {
                            this.controlTransfer("in", this.request.GETSTATUS, 0, 0, 6, 0, (data) => {
                                if (data[4] === this.state.dfuDNLOAD_IDLE) {
                                    callback(data);
                                } else {
                                    console.log(`${this.logHead} Failed to execute address load`);
                                    if (abort === undefined || abort) {
                                        this.cleanup();
                                    } else {
                                        callback(data);
                                    }
                                }
                            });
                        }, delay);
                    } else {
                        console.log(`${this.logHead} Failed to request address load`);
                        this.cleanup();
                    }
                });
            },
        );
    }

    // first_array = usually hex_to_flash array
    // second_array = usually verify_hex array
    // result = true/false
    verify_flash(first_array: number[], second_array: number[]): boolean {
        for (let i = 0; i < first_array.length; i++) {
            if (first_array[i] !== second_array[i]) {
                console.log(
                    `${this.logHead} Verification failed on byte: ${i} expected: 0x${first_array[i].toString(
                        16,
                    )} received: 0x${second_array[i].toString(16)}`,
                );
                return false;
            }
        }

        console.log(`${this.logHead} Verification successful, matching: ${first_array.length} bytes`);

        return true;
    }

    isBlockUsable(startAddress: number, length: number, layout: FlashLayout = this.flash_layout): boolean {
        let result = false;

        let searchAddress = startAddress;
        let remainingLength = length;

        let restart: boolean;

        do {
            restart = false;

            for (const sector of layout.sectors) {
                const sectorStart = sector.start_address;
                const sectorLength = sector.num_pages * sector.page_size;
                const sectorEnd = sectorStart + sectorLength - 1; // - 1 for inclusive

                const addressInSector = searchAddress >= sectorStart && searchAddress <= sectorEnd;

                if (addressInSector) {
                    const endAddress = searchAddress + remainingLength - 1; // - 1 for inclusive

                    const endAddressInSector = endAddress <= sectorEnd;
                    if (endAddressInSector) {
                        result = true;
                        restart = false;
                        break;
                    }

                    // some of the block is in this sector, search for the another sector that contains the next part of the block
                    remainingLength -= sectorEnd + 1 - searchAddress;
                    searchAddress = sectorEnd + 1;
                    restart = true;
                    break;
                }
            }
        } while (restart);

        return result;
    }

    upload_procedure(step: 0 | 1 | 2 | 4 | 5): void {
        switch (step) {
            case 0:
                this.uploadDetectChip();
                break;
            case 1:
                this.uploadCheckReadProtection();
                break;
            case 2:
                this.uploadErase();
                break;
            case 4:
                this.uploadWrite();
                break;
            case 5:
                this.uploadVerify();
                break;
        }
    }

    /** GETSTATUS: the 6-byte status report (state at [4], poll timeout in [1..3]). */
    private getStatus(callback: (data: DfuBytes, error: number) => void): void {
        this.controlTransfer("in", this.request.GETSTATUS, 0, 0, 6, 0, callback);
    }

    /**
     * DNLOAD followed by GETSTATUS. A device that accepted the command reports dfuDNBUSY and
     * the time to wait before polling again, passed to onBusy; anything else goes to onRejected.
     */
    private download(
        wBlockNum: number,
        data: DfuOutData,
        onBusy: (delay: number) => void,
        onRejected: () => void,
    ): void {
        this.controlTransfer("out", this.request.DNLOAD, wBlockNum, 0, 0, data, () => {
            this.getStatus((status) => {
                if (status[4] === this.state.dfuDNBUSY) {
                    onBusy(status[1] | (status[2] << 8) | (status[3] << 16));
                } else {
                    onRejected();
                }
            });
        });
    }

    /** Step 0: read the chip's memory layout and check the hex fits before touching flash. */
    private uploadDetectChip(): void {
        this.getChipInfo(0, (chipInfo, resultCode) => {
            if (resultCode !== 0 || chipInfo === undefined) {
                console.log(`${this.logHead} Failed to detect chip info, resultCode: ${resultCode}`);
                this.cleanup();
                return;
            }

            const nextStep = this.selectFlashLayout(chipInfo);
            if (nextStep !== undefined) {
                this.checkHexAndContinue(nextStep);
            }
        });
    }

    /**
     * Picks the flash to write.
     * @returns the next step: 1 (check the option bytes first) for internal flash, 2 for
     * external flash, which has no option bytes; undefined, after cleanup, when there is neither
     */
    private selectFlashLayout(chipInfo: ChipInfo): 1 | 2 | undefined {
        if (chipInfo.internal_flash !== undefined) {
            this.chipInfo = chipInfo;
            this.flash_layout = chipInfo.internal_flash;
            return 1;
        }

        if (chipInfo.external_flash !== undefined) {
            this.chipInfo = chipInfo;
            this.flash_layout = chipInfo.external_flash;
            return 2;
        }

        console.log(`${this.logHead} Failed to detect internal or external flash`);
        this.cleanup();
        return undefined;
    }

    /**
     * The memories the hex writes to: flash_layout, plus every other writable flash of the
     * device holding a hex block that flash_layout does not.
     */
    private collectFlashTargets(chipInfo: ChipInfo): DfuMemory[] {
        const primary = this.flash_layout as DfuMemory;
        const targets: DfuMemory[] = [primary];
        const outside = this.hex!.data.filter((block) => !this.isBlockUsable(block.address, block.bytes, primary));
        for (const memory of Object.values(chipInfo)) {
            if (!memory || memory === primary || !memory.writable || !/flash/i.test(memory.type)) {
                continue;
            }
            // Only its writable sectors: the hex must not reach read-only pages of a second flash.
            // The primary flash is deliberately not filtered: bootloaders mark pages of it read-only
            // that firmware is written to, e.g. AT32 F437 "@Internal Flash /0x08000000/08*04Ka,...",
            // where every hex starts. A wrong attribute here can only refuse a second flash.
            const writableOnly: DfuMemory = { ...memory, sectors: memory.sectors.filter((sector) => sector.writable) };
            if (outside.some((block) => this.isBlockUsable(block.address, block.bytes, writableOnly))) {
                console.log(`${this.logHead} Hex also writes to ${memory.type} (alternate setting ${memory.alt})`);
                targets.push(writableOnly);
            }
        }
        return targets;
    }

    /** The target memory holding address, if any. */
    private memoryFor(address: number): DfuMemory | undefined {
        return this.flashTargets.find(
            (memory) => address >= memory.start_address && address < memory.start_address + memory.total_size,
        );
    }

    /**
     * Brings the device to dfuIDLE in the alternate setting of the memory holding address, then
     * calls next. Single-memory devices never switch: their memory is alternate setting 0.
     */
    private selectAltFor(address: number, next: () => void): void {
        const alt = this.memoryFor(address)?.alt ?? 0;
        if (alt === this.currentAlt || !this.transport.selectAlternateInterface) {
            next();
            return;
        }
        this.clearStatus(() => {
            this.transport.selectAlternateInterface!(0, alt)
                .then(() => {
                    this.currentAlt = alt;
                    next();
                })
                .catch((error: unknown) => {
                    console.log(`${this.logHead} Failed to select alternate setting ${alt}: ${error}`);
                    this.cleanup();
                });
        });
    }

    /**
     * True when the hex spans memories on different alternate settings but the transport cannot
     * switch between them (the Android transport). Checked before erasing anything.
     */
    private needsUnsupportedAltSwitch(): boolean {
        if (this.transport.selectAlternateInterface) {
            return false;
        }
        const primaryAlt = this.flashTargets[0]?.alt ?? 0;
        return this.flashTargets.some((memory) => (memory.alt ?? 0) !== primaryAlt);
    }

    /** Refuses a hex with addresses outside the flash, else reads the transfer size and goes on. */
    private checkHexAndContinue(nextStep: 1 | 2): void {
        gui_log(i18n.getMessage("dfu_device_flash_info", (this.flash_layout.total_size / 1024).toString()));

        this.flashTargets = this.collectFlashTargets(this.chipInfo!);

        // Compare against every memory the hex writes to, not just the first: a UM324xF XIP
        // hex is larger than the internal flash but fits it and the QSPI flash together.
        const boardSize = this.flashTargets.reduce((total, memory) => total + memory.total_size, 0);
        if (this.hex!.bytes_total > boardSize) {
            console.log(
                `${this.logHead} Firmware size ${this.hex!.bytes_total} exceeds board memory size ${boardSize} (${this.bareBoard})`,
            );
        }

        // verify all addresses in the hex are writable.
        const unusableBlocks = this.hex!.data.filter(
            (block) => !this.flashTargets.some((memory) => this.isBlockUsable(block.address, block.bytes, memory)),
        );

        if (this.needsUnsupportedAltSwitch()) {
            gui_log(i18n.getMessage("dfu_hex_alt_switch_unsupported"));
            this.flashingMessage(
                i18n.getMessage("dfu_hex_alt_switch_unsupported"),
                this.options?.flashMessageTypes?.INVALID,
            );
            this.leave();
            return;
        }

        if (unusableBlocks.length > 0) {
            gui_log(i18n.getMessage("dfu_hex_address_errors"));
            this.flashingMessage(i18n.getMessage("dfu_hex_address_errors"), this.options?.flashMessageTypes?.INVALID);
            this.leave();
            return;
        }

        this.getFunctionalDescriptor(0, (descriptor, resultCode) => {
            // Never let a missing/zero wTransferSize into the write loop
            // (it would stall or divide the payload into empty blocks).
            const reportedSize = (resultCode ? 0 : descriptor?.wTransferSize) ?? 0;
            this.transferSize = reportedSize > 0 ? reportedSize : 2048;
            console.log(`${this.logHead} Using transfer size: ${this.transferSize}`);
            this.clearStatus(() => {
                this.upload_procedure(nextStep);
            });
        });
    }

    /** Step 1: read the option bytes; if that fails the chip is read protected and gets unprotected. */
    private uploadCheckReadProtection(): void {
        const optionBytes = this.chipInfo!.option_bytes;
        if (optionBytes === undefined) {
            // Some bootloaders (e.g. the STM32C5 ROM) don't expose an "@Option Bytes"
            // DFU alternate setting, so we can't run the read-protection pre-check.
            // Skip straight to erase instead of aborting: a non-read-protected chip
            // flashes fine, and a protected one surfaces errVENDOR during erase (handled).
            // Falling through here previously dereferenced the missing option_bytes and
            // threw inside an async callback, hanging the flash silently.
            console.log(`${this.logHead} No option bytes region; skipping read-protection check`);
            this.upload_procedure(2);
            return;
        }

        this.clearStatus(() => {
            // load address fails if read protection is active unlike as stated in the docs
            this.loadAddress(
                optionBytes.start_address,
                (response) => this.onOptionBytesAddressLoaded(response, optionBytes),
                false,
            );
        });
    }

    private onOptionBytesAddressLoaded(loadAddressResponse: DfuBytes, optionBytes: DfuMemory): void {
        // contrary to what is in the docs. Address load should in theory work even if read protection is active
        // if address load fails with this specific error though, it is very likely bc of read protection
        if (loadAddressResponse[4] === this.state.dfuERROR && loadAddressResponse[0] === this.status.errVENDOR) {
            // read protected
            gui_log(i18n.getMessage("stm32AddressLoadFailed"));
            this.clearStatus(() => this.unprotect());
        } else if (loadAddressResponse[4] === this.state.dfuDNLOAD_IDLE) {
            console.log(`${this.logHead} Address load for option bytes sector succeeded.`);
            this.clearStatus(() => this.readOptionBytes(optionBytes));
        } else {
            gui_log(i18n.getMessage("stm32AddressLoadUnknown"));
            this.cleanup();
        }
    }

    private readOptionBytes(optionBytes: DfuMemory): void {
        // the following should fail if read protection is active
        this.controlTransfer("in", this.request.UPLOAD, 2, 0, optionBytes.total_size, 0, (ob_data, errcode) => {
            if (errcode) {
                console.log(`USB transfer error while reading option bytes: ${errcode}`);
                this.cleanup();
                return;
            }

            this.getStatus((data) => {
                if (data[4] === this.state.dfuUPLOAD_IDLE && ob_data.length === optionBytes.total_size) {
                    console.log(`${this.logHead} Option bytes read successfully`);
                    console.log(`${this.logHead} Chip does not appear read protected`);
                    gui_log(i18n.getMessage("stm32NotReadProtected"));
                    // it is pretty safe to continue to erase flash
                    this.clearStatus(() => {
                        this.upload_procedure(2);
                    });
                } else {
                    console.log(`${this.logHead} Option bytes could not be read. Quite possibly read protected.`);
                    this.clearStatus(() => this.unprotect());
                }
            });
        });
    }

    private unprotect(): void {
        console.log(`${this.logHead} Initiate read unprotect`);
        const messageReadProtected = i18n.getMessage("stm32ReadProtected");
        gui_log(messageReadProtected);
        this.flashingMessage(messageReadProtected, this.options?.flashMessageTypes?.ACTION);

        this.download(
            0,
            [0x92],
            // wait at least 20 seconds to make sure the user does not disconnect the board while erasing the memory
            (delay) => this.waitForUnprotect(delay + 20000),
            () => {
                console.log(`${this.logHead} Failed to initiate unprotect memory command`);
                const messageUnprotectInitFailed = i18n.getMessage("stm32UnprotectInitFailed");
                gui_log(messageUnprotectInitFailed);
                this.flashingMessage(messageUnprotectInitFailed, this.options?.flashMessageTypes?.INVALID);
                this.cleanup();
            },
        );
    }

    /** Unprotecting erases the whole chip: show progress for the given time, then check the result. */
    private waitForUnprotect(totalDelay: number): void {
        let timeSpentWaiting = 0;
        const incr = 1000; // one sec increments
        const waitForErase = setInterval(() => {
            this.flashProgress(Math.min(timeSpentWaiting / totalDelay, 1) * 100);

            if (timeSpentWaiting < totalDelay) {
                timeSpentWaiting += incr;
                return;
            }
            clearInterval(waitForErase);
            // this should stall/disconnect anyways. so we only wait 2 sec max.
            setTimeout(() => this.getStatus((data, error) => this.reportUnprotectResult(data, error)), 2000);
        }, incr);
    }

    private reportUnprotectResult(data: DfuBytes, error: number): void {
        if (error) {
            // we encounter an error, but this is expected. should be a stall.
            console.log(
                `${this.logHead} Unprotect memory command ran successfully. Unplug flight controller. Connect again in DFU mode and try flashing again.`,
            );
            gui_log(i18n.getMessage("stm32UnprotectSuccessful"));

            const messageUnprotectUnplug = i18n.getMessage("stm32UnprotectUnplug");
            gui_log(messageUnprotectUnplug);

            this.flashingMessage(messageUnprotectUnplug, this.options?.flashMessageTypes?.ACTION);
            this.flashProgress(0);
        } else {
            // unprotecting the flight controller did not work. It did not reboot.
            console.log(`${this.logHead} Failed to execute unprotect memory command`);

            gui_log(i18n.getMessage("stm32UnprotectFailed"));
            this.flashingMessage(i18n.getMessage("stm32UnprotectFailed"), this.options?.flashMessageTypes?.INVALID);
            console.log(`${this.logHead} `, data);
            this.cleanup();
        }
    }

    /**
     * The pages to erase in every target memory: all of them for a full chip erase, else the
     * ones the hex writes to.
     */
    private pagesToErase(): { sector: number; page: number; address: number; size: number }[] {
        const erase_pages: { sector: number; page: number; address: number; size: number }[] = [];
        const layouts = this.flashTargets.length > 0 ? this.flashTargets : [this.flash_layout];
        for (const layout of layouts) {
            for (let i = 0; i < layout.sectors.length; i++) {
                const sector = layout.sectors[i];
                for (let j = 0; j < sector.num_pages; j++) {
                    const page_start = sector.start_address + j * sector.page_size;
                    if (this.options!.erase_chip || this.pageHoldsHexData(page_start, sector.page_size)) {
                        erase_pages.push({ sector: i, page: j, address: page_start, size: sector.page_size });
                    }
                }
            }
        }
        return erase_pages;
    }

    private pageHoldsHexData(page_start: number, page_size: number): boolean {
        const page_end = page_start + page_size - 1;
        return this.hex!.data.some((hexData) => {
            const starts_in_page = hexData.address >= page_start && hexData.address <= page_end;
            const end_address = hexData.address + hexData.bytes - 1;
            const ends_in_page = end_address >= page_start && end_address <= page_end;
            const spans_page = hexData.address < page_start && end_address > page_end;
            return starts_in_page || ends_in_page || spans_page;
        });
    }

    /** Step 2: erase the pages the firmware needs, one at a time. */
    private uploadErase(): void {
        const erase_pages = this.pagesToErase();

        if (erase_pages.length === 0) {
            console.log(`${this.logHead} Aborting, No flash pages to erase`);
            this.flashingMessage(i18n.getMessage("stm32InvalidHex"), this.options?.flashMessageTypes?.INVALID);
            this.cleanup();
            return;
        }

        this.flashingMessage(i18n.getMessage("stm32Erase"), this.options?.flashMessageTypes?.ERASING);
        console.log(`${this.logHead} Executing local chip erase`, erase_pages);

        let page = 0;
        let total_erased = 0; // bytes

        const erase_page_next = () => {
            // Calculate progress within erase phase
            const eraseStart = this.progressWeights!.erase[0];
            const eraseRange = this.progressWeights!.erase[1] - this.progressWeights!.erase[0];
            const eraseProgress = ((page + 1) / erase_pages.length) * eraseRange;
            this.flashProgress(eraseStart + eraseProgress);
            page++;

            if (page === erase_pages.length) {
                console.log(`${this.logHead} Erase: complete`);
                gui_log(i18n.getMessage("dfu_erased_kilobytes", (total_erased / 1024).toString()));
                this.upload_procedure(4);
            } else {
                erase_page();
            }
        };

        const erase_page = () => {
            this.selectAltFor(erase_pages[page].address, erase_selected_page);
        };

        const erase_selected_page = () => {
            const page_addr = erase_pages[page].address;
            const cmd = [
                0x41,
                page_addr & 0xff,
                (page_addr >> 8) & 0xff,
                (page_addr >> 16) & 0xff,
                (page_addr >> 24) & 0xff,
            ];
            total_erased += erase_pages[page].size;
            console.log(
                `${this.logHead} Erasing. sector ${erase_pages[page].sector}, page ${
                    erase_pages[page].page
                } @ 0x${page_addr.toString(16)}`,
            );

            this.download(
                0,
                cmd,
                (delay) => setTimeout(() => this.confirmPageErased(page_addr, erase_page_next), delay),
                () => {
                    console.log(`${this.logHead} Failed to initiate page erase, page 0x${page_addr.toString(16)}`);
                    this.cleanup();
                },
            );
        };

        // start
        erase_page();
    }

    private confirmPageErased(page_addr: number, onErased: () => void): void {
        this.getStatus((data) => {
            if (data[4] === this.state.dfuDNBUSY) {
                // H743 Rev.V (probably other H7 Rev.Vs also) stays in
                // dfuDNBUSY past the reported delay. clearStatus()
                // unsticks it; the erase itself already completed.
                console.log(`${this.logHead} erase_page: dfuDNBUSY after timeout, clearing`);

                this.clearStatus(() => {
                    this.getStatus((data) => {
                        if (data[4] === this.state.dfuIDLE) {
                            onErased();
                        } else {
                            console.log(
                                `${this.logHead} Failed to erase page 0x${page_addr.toString(16)} (did not reach dfuIDLE after clearing`,
                            );
                            this.cleanup();
                        }
                    });
                }, true);
            } else if (data[4] === this.state.dfuDNLOAD_IDLE) {
                onErased();
            } else {
                console.log(`${this.logHead} Failed to erase page 0x${page_addr.toString(16)}`);
                this.cleanup();
            }
        });
    }

    /** Step 4: write the hex, block by block, in transfer-size chunks. */
    private uploadWrite(): void {
        // we dont need to clear the state as we are already using DFU_DNLOAD
        console.log(`${this.logHead} Writing data ...`);
        this.flashingMessage(i18n.getMessage("stm32Flashing"), this.options?.flashMessageTypes?.FLASHING);

        const hex = this.hex!;
        const blocks = hex.data.length - 1;
        let flashing_block = 0;
        let address = hex.data[flashing_block].address;

        let bytes_flashed = 0;
        let bytes_flashed_total = 0; // used for progress bar
        let wBlockNum = 2; // required by DFU

        const write = () => {
            if (bytes_flashed < hex.data[flashing_block].bytes) {
                const bytes_to_write =
                    bytes_flashed + this.transferSize <= hex.data[flashing_block].bytes
                        ? this.transferSize
                        : hex.data[flashing_block].bytes - bytes_flashed;

                const data_to_flash = hex.data[flashing_block].data.slice(
                    bytes_flashed,
                    bytes_flashed + bytes_to_write,
                );

                address += bytes_to_write;
                bytes_flashed += bytes_to_write;
                bytes_flashed_total += bytes_to_write;

                const onWritten = () => {
                    // update progress bar
                    const flashStart = this.progressWeights!.flash[0];
                    const flashRange = this.progressWeights!.flash[1] - this.progressWeights!.flash[0];
                    const flashProgress = (bytes_flashed_total / hex.bytes_total) * flashRange;
                    this.flashProgress(flashStart + flashProgress);

                    // flash another page
                    write();
                };
                const onFailed = () => {
                    console.log(`${this.logHead} Failed to write ${bytes_to_write}bytes to 0x${address.toString(16)}`);
                    this.cleanup();
                };

                this.download(
                    wBlockNum++,
                    data_to_flash,
                    (delay) => setTimeout(() => this.confirmChunkWritten(onWritten, onFailed), delay),
                    () => {
                        console.log(
                            `${this.logHead} Failed to initiate write ${bytes_to_write}bytes to 0x${address.toString(16)}`,
                        );
                        this.cleanup();
                    },
                );
            } else if (flashing_block < blocks) {
                // move to another block
                flashing_block++;

                address = hex.data[flashing_block].address;
                bytes_flashed = 0;
                wBlockNum = 2;

                this.selectAltFor(address, () => this.loadAddress(address, write));
            } else {
                // all blocks flashed
                console.log(`${this.logHead} Writing: done`);

                // proceed to next step
                this.upload_procedure(5);
            }
        };

        // start
        this.selectAltFor(address, () => this.loadAddress(address, write));
    }

    private confirmChunkWritten(onWritten: () => void, onFailed: () => void): void {
        this.getStatus((data) => {
            if (data[4] === this.state.dfuDNLOAD_IDLE) {
                onWritten();
            } else {
                onFailed();
            }
        });
    }

    /** Step 5: read the flash back and compare it with the hex. */
    private uploadVerify(): void {
        console.log(`${this.logHead} Verifying data ...`);
        this.flashingMessage(i18n.getMessage("stm32Verifying"), this.options?.flashMessageTypes?.VERIFYING);

        const hex = this.hex!;
        const blocks = hex.data.length - 1;
        let reading_block = 0;
        let address = hex.data[reading_block].address;

        let bytes_verified = 0;
        let bytes_verified_total = 0; // used for progress bar
        let wBlockNum = 2; // required by DFU

        // initialize arrays
        for (let i = 0; i <= blocks; i++) {
            this.verify_hex.push([]);
        }

        const read = () => {
            if (bytes_verified < hex.data[reading_block].bytes) {
                const bytes_to_read =
                    bytes_verified + this.transferSize <= hex.data[reading_block].bytes
                        ? this.transferSize
                        : hex.data[reading_block].bytes - bytes_verified;

                this.controlTransfer("in", this.request.UPLOAD, wBlockNum++, 0, bytes_to_read, 0, (data) => {
                    for (const piece of data) {
                        this.verify_hex[reading_block].push(piece);
                    }

                    address += bytes_to_read;
                    bytes_verified += bytes_to_read;
                    bytes_verified_total += bytes_to_read;

                    // update progress bar
                    const verifyStart = this.progressWeights!.verify[0];
                    const verifyRange = this.progressWeights!.verify[1] - this.progressWeights!.verify[0];
                    const verifyProgress = (bytes_verified_total / hex.bytes_total) * verifyRange;
                    this.flashProgress(verifyStart + verifyProgress);

                    // verify another page
                    read();
                });
            } else if (reading_block < blocks) {
                // move to another block
                reading_block++;

                address = hex.data[reading_block].address;
                bytes_verified = 0;
                wBlockNum = 2;

                this.clearStatus(() => {
                    this.selectAltFor(address, () => {
                        this.loadAddress(address, () => {
                            this.clearStatus(read);
                        });
                    });
                });
            } else {
                this.finishVerify(hex);
            }
        };

        // start
        this.clearStatus(() => {
            this.selectAltFor(address, () => {
                this.loadAddress(address, () => {
                    this.clearStatus(read);
                });
            });
        });
    }

    /** All blocks read back: compare them with the hex and report the result. */
    private finishVerify(hex: ParsedHex): void {
        let verify = true;
        for (let i = 0; i < hex.data.length; i++) {
            verify = this.verify_flash(hex.data[i].data, this.verify_hex[i]);

            if (!verify) break;
        }

        if (verify) {
            console.log(`${this.logHead} Programming: SUCCESSFUL`);
            // update progress bar
            this.flashingMessage(i18n.getMessage("stm32ProgrammingSuccessful"), this.options?.flashMessageTypes?.VALID);
            this.showProgrammingNotification("programmingSuccessfulNotification");

            // proceed to next step
            this.leave();
        } else {
            console.log(`${this.logHead} Programming: FAILED`);
            // update progress bar
            this.flashingMessage(i18n.getMessage("stm32ProgrammingFailed"), this.options?.flashMessageTypes?.INVALID);
            this.showProgrammingNotification("programmingFailedNotification");

            // disconnect
            this.cleanup();
        }
    }

    private showProgrammingNotification(bodyKey: string): void {
        if (getConfig("showNotifications").showNotifications) {
            NotificationManager.showNotification("Betaflight App", {
                body: i18n.getMessage(bodyKey),
                icon: "/images/pwa/favicon.ico",
            });
        }
    }

    leave(): void {
        // leave DFU
        const address = this.hex ? this.hex.data[0].address : 0x08000000;

        this.clearStatus(() => {
            // the program start address lies in the first target memory, maybe not the one
            // the verify step ended in
            this.selectAltFor(address, () => this.exitFrom(address));
        });
    }

    /** Leaves DFU from address: 'downloading' 0 bytes to it followed by a GETSTATUS triggers DFU exit on STM32. */
    private exitFrom(address: number): void {
        this.loadAddress(address, () => {
            this.controlTransfer("out", this.request.DNLOAD, 0, 0, 0, 0, () => {
                this.controlTransfer("in", this.request.GETSTATUS, 0, 0, 6, 0, () => {
                    this.cleanup();
                });
            });
        });
    }

    cleanup(): void {
        const connectionStore = useConnectionStore();
        this._connecting = false;

        // Capture this session's hooks: a new connect() may replace them before the close settles.
        const { options, callback, upload_time_start: startTime } = this;

        // Hand the flasher back only once the device is closed, so a flash started from the
        // re-enabled UI cannot have its freshly opened device closed under it (connect() also
        // waits on pendingCleanup).
        this.pendingCleanup = this.releaseInterface(0).then(() => {
            connectionStore.connectLock = false;

            // Return the flasher to idle on every outcome, success included: the load buttons were
            // disabled when the flash started and only resetFlashingState re-enables them. The result
            // message survives, as the tab persists it in lastFlashResultText.
            options?.resetFlashingState?.();

            const timeSpent = Date.now() - startTime!;

            console.log(`${this.logHead} Script finished after: ${timeSpent / 1000} seconds`);

            callback?.();
        });
    }
}

// Initialize default instance with WebUSB transport
const defaultTransport = new WebUsbDfuTransport();
const defaultInstance = new UsbDfuProtocol(defaultTransport);

export default defaultInstance;
