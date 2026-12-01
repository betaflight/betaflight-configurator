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

const platform = vi.hoisted(() => ({ android: false, tauri: false }));

vi.mock("../../src/js/utils/checkCompatibility", () => ({
    isAndroid: () => platform.android,
    isTauri: () => platform.tauri,
}));

// Each transport class is replaced by one that records its constructor options.
function fakeTransport(kind: string) {
    return {
        default: class {
            readonly kind = kind;
            constructor(readonly options?: unknown) {}
        },
    };
}
vi.mock("../../src/js/protocols/CapacitorSerial", () => fakeTransport("CapacitorSerial"));
vi.mock("../../src/js/protocols/CapacitorTcp", () => fakeTransport("CapacitorTcp"));
vi.mock("../../src/js/protocols/TauriSerial", () => fakeTransport("TauriSerial"));
vi.mock("../../src/js/protocols/TauriTcp", () => fakeTransport("TauriTcp"));
vi.mock("../../src/js/protocols/WebSerial", () => fakeTransport("WebSerial"));
vi.mock("../../src/js/protocols/WebSocket", () => fakeTransport("Websocket"));

const { createMavlinkTransport, mavlinkTransportKind } = await import("../../src/js/protocols/mavlink/transport");

const own = { link: expect.stringMatching(/^mavlink-\d+$/), monitorDevices: false };
const unmonitored = { monitorDevices: false };

function create(path: string): { kind: string; options?: unknown } {
    return createMavlinkTransport(path) as unknown as { kind: string; options?: unknown };
}

describe("mavlinkTransportKind", () => {
    it.each([
        ["ws://127.0.0.1:5862", "websocket"],
        ["WSS://bridge.local/mavlink", "websocket"],
        ["tcp://127.0.0.1:5762", "tcp"],
        ["/dev/ttyUSB1", "serial"],
        ["COM7", "serial"],
        ["serial_1234", "serial"],
    ])("%s is %s", (path, kind) => {
        expect(mavlinkTransportKind(path)).toBe(kind);
    });
});

describe("createMavlinkTransport", () => {
    beforeEach(() => {
        platform.android = false;
        platform.tauri = false;
    });

    it("uses Web Serial and WebSocket in a browser, and refuses raw TCP", () => {
        expect(create("serial_1")).toEqual({ kind: "WebSerial", options: unmonitored });
        expect(create("ws://127.0.0.1:5862")).toMatchObject({ kind: "Websocket" });
        expect(() => create("tcp://127.0.0.1:5762")).toThrow(/raw TCP/);
    });

    it("uses its own native TCP link on the desktop", () => {
        platform.tauri = true;
        expect(create("tcp://127.0.0.1:5762")).toEqual({ kind: "TauriTcp", options: own });
        expect(create("/dev/ttyUSB1")).toEqual({ kind: "TauriSerial", options: unmonitored });
        expect(create("ws://127.0.0.1:5862")).toMatchObject({ kind: "Websocket" });
    });

    it("uses its own native TCP and USB serial links on Android", () => {
        platform.android = true;
        expect(create("tcp://192.168.4.1:5760")).toEqual({ kind: "CapacitorTcp", options: own });
        expect(create("usb_1234")).toEqual({ kind: "CapacitorSerial", options: own });
    });

    it("gives every native transport a link of its own", () => {
        platform.tauri = true;
        const links = [create("tcp://127.0.0.1:5762"), create("tcp://127.0.0.1:5762")].map(
            (t) => (t.options as { link: string }).link,
        );
        expect(new Set(links).size).toBe(2);
    });
});
