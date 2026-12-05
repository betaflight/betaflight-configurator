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
import { createPinia, setActivePinia } from "pinia";

// Which flasher a selected port goes to. The desktop app lists serial ports under their OS
// path ("/dev/ttyACM0", "COM8"), not Web Serial's "serial_N", so a prefix check sent them to
// the DFU permission fallback and Flash did nothing.

const { dfuConnect, dfuRequestPermission, stm32Connect, handler } = vi.hoisted(() => {
    const listed = ["serial_1", "/dev/ttyACM0", "COM8", "capacitor-usb-1"];
    return {
        dfuConnect: vi.fn(),
        dfuRequestPermission: vi.fn(async () => null),
        stm32Connect: vi.fn(),
        handler: {
            devicePicker: { selectedDevice: "noselection", selectedBauds: 115200 },
            isSerialDevicePath: (path: string) => listed.includes(path),
        },
    };
});

vi.mock("../../src/composables/useDialog", () => ({ useDialog: () => ({}) }));
vi.mock("../../src/js/Analytics", () => ({ getTracking: () => null }));
vi.mock("../../src/js/protocols/webstm32", () => ({ default: { connect: stm32Connect } }));
vi.mock("../../src/js/device_handler", () => ({
    default: Object.assign(handler, {
        dfuProtocol: { connect: dfuConnect, requestPermission: dfuRequestPermission },
    }),
}));

import { useFirmwareFlashing } from "../../src/composables/useFirmwareFlashing";
import type { ParsedHex } from "../../src/js/workers/hex_parser";

const firmware: ParsedHex = {
    data: [{ address: 0x08000000, bytes: 4, data: [1, 2, 3, 4] }],
    end_of_file: true,
    bytes_total: 4,
    start_linear_address: 0,
};

function flash(port: string) {
    handler.devicePicker.selectedDevice = port;
    const flashing = useFirmwareFlashing({
        flashingMessage: vi.fn(),
        flashProgress: vi.fn(),
        FLASH_MESSAGE_TYPES: {
            NEUTRAL: "NEUTRAL",
            VALID: "VALID",
            INVALID: "INVALID",
            ACTION: "ACTION",
            ERASING: "ERASING",
            FLASHING: "FLASHING",
            VERIFYING: "VERIFYING",
        },
        $t: (key) => key,
    });
    flashing.firmwareState.parsedHex = firmware;
    flashing.startFlashing({ config: {} });
}

describe("useFirmwareFlashing port routing", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        dfuConnect.mockReset();
        dfuRequestPermission.mockClear();
        stm32Connect.mockReset();
    });

    it.each(["serial_1", "/dev/ttyACM0", "COM8", "capacitor-usb-1"])(
        "reboots a listed serial port %s into the bootloader",
        (port) => {
            flash(port);

            expect(stm32Connect).toHaveBeenCalledWith(port, 115200, firmware, expect.anything());
            expect(dfuConnect).not.toHaveBeenCalled();
            expect(dfuRequestPermission).not.toHaveBeenCalled();
        },
    );

    it("flashes a DFU port directly", () => {
        flash("usb_316B387E3331");

        expect(dfuConnect).toHaveBeenCalledWith("usb_316B387E3331", firmware, expect.anything());
        expect(stm32Connect).not.toHaveBeenCalled();
    });

    it("asks for a DFU device when the selection is neither", () => {
        flash("noselection");

        expect(dfuRequestPermission).toHaveBeenCalled();
        expect(stm32Connect).not.toHaveBeenCalled();
    });
});
