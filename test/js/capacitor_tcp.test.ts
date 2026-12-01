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

type Listener = (event: Record<string, string>) => void;

const { plugin, listeners } = vi.hoisted(() => {
    const listeners: Record<string, Listener[]> = {};
    return {
        listeners,
        plugin: {
            addListener: vi.fn(async (name: string, listener: Listener) => {
                (listeners[name] ??= []).push(listener);
                return {
                    remove: vi.fn(async () => {
                        listeners[name] = listeners[name].filter((l) => l !== listener);
                    }),
                };
            }),
            connect: vi.fn(),
            send: vi.fn(),
            disconnect: vi.fn(),
        },
    };
});
vi.mock("@capacitor/core", () => ({ Capacitor: { Plugins: { BetaflightTcp: plugin } } }));

const { default: CapacitorTcp } = await import("../../src/js/protocols/CapacitorTcp");

/** Delivers a native event to every registered listener, as the Capacitor bridge does. */
function emit(name: string, event: Record<string, string>): void {
    for (const listener of listeners[name] ?? []) {
        listener(event);
    }
}

/** How many native listeners are registered, across every event. */
function listenerCount(): number {
    return Object.values(listeners).reduce((sum, list) => sum + list.length, 0);
}

describe("CapacitorTcp", () => {
    let tcp: InstanceType<typeof CapacitorTcp>;

    beforeEach(() => {
        plugin.connect.mockResolvedValue({ success: true });
        plugin.send.mockResolvedValue({ success: true });
        plugin.disconnect.mockResolvedValue({ success: true });
        for (const name of Object.keys(listeners)) {
            delete listeners[name];
        }
        tcp = new CapacitorTcp();
    });

    afterEach(() => {
        vi.clearAllMocks();
        plugin.connect.mockReset();
        plugin.send.mockReset();
        plugin.disconnect.mockReset();
    });

    it("connects to the bare host and keeps host:port, IPv6 bracketed", async () => {
        const connected = vi.fn();
        tcp.addEventListener("connect", connected);

        await tcp.connect("tcp://[fe80::1]:23");

        expect(plugin.connect).toHaveBeenCalledWith({ ip: "fe80::1", port: 23, link: "main" });
        expect(tcp.connected).toBe(true);
        expect(tcp.address).toBe("[fe80::1]:23");
        expect(connected.mock.calls[0][0].detail).toBe("[fe80::1]:23");
    });

    it("defaults to the bridge port", async () => {
        await tcp.connect("tcp://10.0.0.1");

        expect(plugin.connect).toHaveBeenCalledWith({ ip: "10.0.0.1", port: 5761, link: "main" });
    });

    it("reports a connect the plugin does not confirm as false", async () => {
        plugin.connect.mockResolvedValue({});
        const connected = vi.fn();
        tcp.addEventListener("connect", connected);

        await tcp.connect("tcp://10.0.0.1:5761");

        expect(tcp.connected).toBe(false);
        expect(connected.mock.calls[0][0].detail).toBe(false);
    });

    it("decodes received base64 into bytes and counts them", () => {
        const received = vi.fn();
        tcp.addEventListener("receive", received);

        emit("dataReceived", { link: "main", data: btoa("\x01\x02\x03") });

        expect(received.mock.calls[0][0].detail).toEqual(new Uint8Array([1, 2, 3]));
        expect(tcp.bytesReceived).toBe(3);
    });

    it("sends nothing while disconnected", async () => {
        expect(await tcp.send(new Uint8Array([1]))).toEqual({ bytesSent: 0 });

        expect(plugin.send).not.toHaveBeenCalled();
    });

    it("sends base64 and reports the byte count", async () => {
        await tcp.connect("tcp://10.0.0.1:5761");
        const cb = vi.fn();

        expect(await tcp.send(new Uint8Array([1, 2, 3]).buffer, cb)).toEqual({ bytesSent: 3 });

        expect(plugin.send).toHaveBeenCalledWith({ data: btoa("\x01\x02\x03"), link: "main" });
        expect(cb).toHaveBeenCalledWith({ error: null, bytesSent: 3 });
        expect(tcp.bytesSent).toBe(3);
    });

    it("reports 0 bytes when the plugin does not confirm the send", async () => {
        await tcp.connect("tcp://10.0.0.1:5761");
        plugin.send.mockResolvedValue({});
        const cb = vi.fn();

        expect(await tcp.send(new Uint8Array([1]), cb)).toEqual({ bytesSent: 0 });

        expect(cb).toHaveBeenCalledWith({ error: expect.any(Error), bytesSent: 0 });
        expect(tcp.bytesSent).toBe(0);
    });

    it.each(["dataReceivedError", "connectionClosed"])("disconnects on %s", async (event) => {
        await tcp.connect("tcp://10.0.0.1:5761");
        const disconnected = vi.fn();
        tcp.addEventListener("disconnect", disconnected);

        emit(event, { link: "main", error: "reset", reason: "peer_closed" });
        await vi.waitFor(() => expect(disconnected).toHaveBeenCalled());

        expect(plugin.disconnect).toHaveBeenCalledWith({ link: "main" });
        expect(tcp.connected).toBe(false);
        expect(disconnected.mock.calls[0][0].detail).toBe(true);
    });

    it("reports a failed connect when the native listeners could not be registered", async () => {
        const failure = new Error("bridge not ready");
        plugin.addListener.mockRejectedValueOnce(failure);
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const unheard = new CapacitorTcp();
        const connected = vi.fn();
        unheard.addEventListener("connect", connected);

        await unheard.connect("tcp://10.0.0.1:5761");

        expect(plugin.connect).not.toHaveBeenCalled();
        // The two listeners that did register are removed again.
        const registered = plugin.addListener.mock.results.slice(-2).map((result) => result.value);
        for (const registration of registered) {
            expect((await registration).remove).toHaveBeenCalledTimes(1);
        }
        expect(unheard.connected).toBe(false);
        expect(connected.mock.calls[0][0].detail).toBe(false);
        expect(logged).toHaveBeenCalledWith("[TCP] Failed to register the native listeners:", failure);
        logged.mockRestore();
    });

    it("removes its native listeners when disposed, after a connect or a failed one", async () => {
        await tcp._listening;
        expect(listenerCount()).toBe(3);
        await tcp.connect("tcp://192.168.4.1:5760");
        await tcp.disconnect();
        await tcp.dispose();
        expect(listenerCount()).toBe(0);

        plugin.connect.mockResolvedValue({ success: false });
        for (let i = 0; i < 3; i++) {
            const attempt = new CapacitorTcp({ link: `mavlink-${i}` });
            await attempt.connect("tcp://192.168.4.1:5760");
            await attempt.dispose();
        }
        expect(listenerCount()).toBe(0);
    });

    it("passes its link on every plugin call", async () => {
        const mavlink = new CapacitorTcp({ link: "mavlink" });

        expect(mavlink.link).toBe("mavlink");
        await mavlink.connect("tcp://10.0.0.2:5760");
        await mavlink.send(new Uint8Array([1]));
        await mavlink.disconnect();

        expect(plugin.connect).toHaveBeenCalledWith({ ip: "10.0.0.2", port: 5760, link: "mavlink" });
        expect(plugin.send).toHaveBeenCalledWith({ data: btoa("\x01"), link: "mavlink" });
        expect(plugin.disconnect).toHaveBeenCalledWith({ link: "mavlink" });
    });

    it("hears only the connection events of its own link", async () => {
        const mavlink = new CapacitorTcp({ link: "mavlink", monitorDevices: false });
        await tcp.connect("tcp://10.0.0.1:5761");
        await mavlink.connect("tcp://10.0.0.2:5760");
        const mainReceived = vi.fn();
        const mavlinkReceived = vi.fn();
        const mainDisconnected = vi.fn();
        tcp.addEventListener("receive", mainReceived);
        mavlink.addEventListener("receive", mavlinkReceived);
        tcp.addEventListener("disconnect", mainDisconnected);

        emit("dataReceived", { link: "mavlink", data: btoa("\xfd") });
        emit("connectionClosed", { link: "mavlink", reason: "peer_closed" });
        await vi.waitFor(() => expect(mavlink.connected).toBe(false));

        expect(mavlinkReceived.mock.calls[0][0].detail).toEqual(new Uint8Array([0xfd]));
        expect(mainReceived).not.toHaveBeenCalled();
        expect(mainDisconnected).not.toHaveBeenCalled();
        expect(tcp.connected).toBe(true);
        expect(plugin.disconnect).toHaveBeenCalledTimes(1);
        expect(plugin.disconnect).toHaveBeenCalledWith({ link: "mavlink" });
    });
});
