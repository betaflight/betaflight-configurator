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
});
