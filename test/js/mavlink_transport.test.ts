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

const own = { link: "mavlink", monitorDevices: false };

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
        expect(create("serial_1")).toMatchObject({ kind: "WebSerial" });
        expect(create("ws://127.0.0.1:5862")).toMatchObject({ kind: "Websocket" });
        expect(() => create("tcp://127.0.0.1:5762")).toThrow(/raw TCP/);
    });

    it("uses its own native TCP link on the desktop", () => {
        platform.tauri = true;
        expect(create("tcp://127.0.0.1:5762")).toEqual({ kind: "TauriTcp", options: own });
        expect(create("/dev/ttyUSB1")).toMatchObject({ kind: "TauriSerial" });
        expect(create("ws://127.0.0.1:5862")).toMatchObject({ kind: "Websocket" });
    });

    it("uses its own native TCP and USB serial links on Android", () => {
        platform.android = true;
        expect(create("tcp://192.168.4.1:5760")).toEqual({ kind: "CapacitorTcp", options: own });
        expect(create("usb_1234")).toEqual({ kind: "CapacitorSerial", options: own });
    });
});
