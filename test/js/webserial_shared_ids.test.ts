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

// The MAVLink link opens its own Web Serial instance by a path the MSP instance listed (#5718), so every
// instance must name a device alike, even after another device is unplugged.

vi.mock("../../src/js/protocols/devices", () => ({ webSerialDevices: [], vendorIdNames: {} }));
vi.mock("../../src/stores/appInfo", () => ({ useAppInfoStore: () => ({ operatingSystem: "Linux" }) }));

function fakePort(productId: number) {
    return {
        getInfo: () => ({ usbVendorId: 0x10c4, usbProductId: productId }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
    };
}

let ports: ReturnType<typeof fakePort>[] = [];

beforeEach(() => {
    ports = [];
    Object.defineProperty(globalThis.navigator, "serial", {
        configurable: true,
        value: {
            getPorts: vi.fn(async () => ports),
            requestPort: vi.fn(),
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
        },
    });
});

afterEach(() => {
    vi.resetModules();
});

describe("WebSerial port paths across instances", () => {
    it("gives a device the same path in a second instance after another device is unplugged", async () => {
        const { default: WebSerial } = await import("../../src/js/protocols/WebSerial");
        const a = fakePort(1);
        const b = fakePort(2);
        ports = [a, b];
        const picker = new WebSerial();
        const listed = await picker.getDevices();
        const pathOfB = listed.find((device) => (device.port as unknown) === b)!.path;

        ports = [b];
        const mavlink = new WebSerial();
        const seen = await mavlink.getDevices();
        expect(seen.map((device) => device.path)).toEqual([pathOfB]);
    });

    it("leaves the device events alone when it doesn't monitor devices", async () => {
        const { default: WebSerial } = await import("../../src/js/protocols/WebSerial");
        const serial = (globalThis.navigator as unknown as { serial: { addEventListener: ReturnType<typeof vi.fn> } })
            .serial;
        new WebSerial({ monitorDevices: false });
        expect(serial.addEventListener).not.toHaveBeenCalled();
        new WebSerial();
        expect(serial.addEventListener).toHaveBeenCalledTimes(2);
    });
});
