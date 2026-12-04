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

import type { SerialProtocol } from "../../src/js/serial";
import { encodeFrame, MavlinkParser, type AnyMavlinkFrame } from "../../src/js/protocols/mavlink/codec";
import { MAV_AUTOPILOT, MAV_STATE, MAV_TYPE } from "../../src/js/protocols/mavlink/definitions";
import { CLOSE_TIMEOUT_MS, MavlinkLink } from "../../src/js/protocols/mavlink/link";
import { FakeTransport, vehicleHeartbeat } from "./mavlinkFakes";

function sentFrames(transport: FakeTransport): AnyMavlinkFrame[] {
    const parser = new MavlinkParser();
    return transport.sent.flatMap((data) => parser.push(data));
}

describe("MavlinkLink", () => {
    let transport: FakeTransport;
    let link: MavlinkLink;

    beforeEach(() => {
        vi.useFakeTimers();
        transport = new FakeTransport();
        link = new MavlinkLink({ createTransport: () => transport as unknown as SerialProtocol });
    });

    afterEach(async () => {
        await link.disconnect();
        vi.useRealTimers();
    });

    it("sends a GCS heartbeat on connect and then once a second", async () => {
        expect(await link.connect("tcp://127.0.0.1:5762")).toBe(true);
        let frames = sentFrames(transport);
        expect(frames).toHaveLength(1);
        expect(frames[0]).toMatchObject({ name: "HEARTBEAT", sysid: 255, compid: 190 });
        expect(frames[0].fields).toMatchObject({
            type: MAV_TYPE.GCS,
            autopilot: MAV_AUTOPILOT.INVALID,
            system_status: MAV_STATE.ACTIVE,
        });

        await vi.advanceTimersByTimeAsync(3000);
        frames = sentFrames(transport);
        expect(frames.map((f) => f.name)).toEqual(["HEARTBEAT", "HEARTBEAT", "HEARTBEAT", "HEARTBEAT"]);
        expect(frames.map((f) => f.seq)).toEqual([0, 1, 2, 3]);
    });

    it("wraps the sequence number after 255", async () => {
        link = new MavlinkLink({
            heartbeatIntervalMs: 0,
            createTransport: () => transport as unknown as SerialProtocol,
        });
        await link.connect("tcp://127.0.0.1:5762");
        for (let i = 0; i < 257; i++) {
            await link.send("PARAM_REQUEST_LIST", { target_system: 1, target_component: 1 });
        }
        expect(
            sentFrames(transport)
                .slice(-3)
                .map((f) => f.seq),
        ).toEqual([254, 255, 0]);
    });

    it("emits a message for each frame, across chunk boundaries", async () => {
        await link.connect("tcp://127.0.0.1:5762");
        const received: AnyMavlinkFrame[] = [];
        link.addEventListener("message", (e) => received.push((e as CustomEvent<AnyMavlinkFrame>).detail));

        const a = vehicleHeartbeat();
        const b = vehicleHeartbeat({ seq: 1 });
        transport.receive(a.subarray(0, 5));
        transport.receive(new Uint8Array([...a.subarray(5), ...b.subarray(0, 3)]));
        expect(received).toHaveLength(1);
        transport.receive(b.subarray(3));
        expect(received.map((f) => [f.name, f.seq])).toEqual([
            ["HEARTBEAT", 0],
            ["HEARTBEAT", 1],
        ]);
        expect(link.stats).toMatchObject({ frames: 2, bytesReceived: a.length + b.length });
    });

    it("reports close and stops the heartbeat when the transport drops", async () => {
        await link.connect("tcp://127.0.0.1:5762");
        const close = vi.fn();
        link.addEventListener("close", close);

        transport.drop();
        expect(close).toHaveBeenCalledOnce();
        expect(link.connected).toBe(false);
        expect(transport.dispose).toHaveBeenCalledOnce();

        const before = transport.sent.length;
        await vi.advanceTimersByTimeAsync(5000);
        expect(transport.sent).toHaveLength(before);
    });

    it("closes the transport on disconnect without reporting close", async () => {
        await link.connect("tcp://127.0.0.1:5762");
        const close = vi.fn();
        link.addEventListener("close", close);

        await link.disconnect();
        expect(transport.disconnect).toHaveBeenCalledOnce();
        expect(transport.dispose).toHaveBeenCalledOnce();
        expect(transport.dispose.mock.invocationCallOrder[0]).toBeGreaterThan(
            transport.disconnect.mock.invocationCallOrder[0],
        );
        expect(close).not.toHaveBeenCalled();
        expect(await link.send("PARAM_REQUEST_LIST", { target_system: 1, target_component: 1 })).toBe(false);
    });

    it("fails when the transport reports a failed open", async () => {
        transport.failOpen = true;
        expect(await link.connect("tcp://127.0.0.1:5762")).toBe(false);
        expect(link.connected).toBe(false);
        expect(transport.sent).toHaveLength(0);
        await vi.advanceTimersByTimeAsync(0);
        expect(transport.dispose).toHaveBeenCalledOnce();
    });

    it("waits for a transport that opens after connect() resolves (WebSocket)", async () => {
        transport.openLater = true;
        const pending = link.connect("ws://127.0.0.1:5862");
        await vi.advanceTimersByTimeAsync(100);
        transport.open();
        expect(await pending).toBe(true);
    });

    it("finishes a disconnect and releases the transport when the close never settles", async () => {
        await link.connect("tcp://127.0.0.1:5762");
        transport.disconnect.mockImplementationOnce(() => new Promise<boolean>(() => undefined));
        let done = false;
        const pending = link.disconnect().then(() => (done = true));
        await vi.advanceTimersByTimeAsync(CLOSE_TIMEOUT_MS - 1);
        expect(done).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        await pending;
        expect(transport.dispose).toHaveBeenCalledOnce();
    });

    it("finishes a disconnect when releasing the transport never settles", async () => {
        await link.connect("tcp://127.0.0.1:5762");
        transport.dispose.mockImplementationOnce(() => new Promise<void>(() => undefined));
        let done = false;
        void link.disconnect().then(() => (done = true));
        await vi.advanceTimersByTimeAsync(0);
        expect(transport.dispose).toHaveBeenCalledOnce();
        expect(done).toBe(true);
    });

    it("finishes a failed open and releases the transport when its close never settles", async () => {
        transport.failOpen = true;
        transport.disconnect.mockImplementation(() => new Promise<boolean>(() => undefined));
        const pending = link.connect("tcp://127.0.0.1:5762");
        await vi.advanceTimersByTimeAsync(CLOSE_TIMEOUT_MS);
        expect(await pending).toBe(false);
        await vi.advanceTimersByTimeAsync(0);
        expect(transport.dispose).toHaveBeenCalledOnce();
    });

    it("gives up when the transport never answers", async () => {
        transport.openLater = true;
        const pending = link.connect("ws://127.0.0.1:5862");
        await vi.advanceTimersByTimeAsync(20_000);
        expect(await pending).toBe(false);
        expect(transport.disconnect).toHaveBeenCalled();
    });

    it("gives up on an adapter call that never settles, and closes the port if it opens late", async () => {
        let openLate!: (value: boolean) => void;
        transport.connect.mockImplementation(() => new Promise<boolean>((resolve) => (openLate = resolve)));
        const pending = link.connect("tcp://127.0.0.1:5762");
        await vi.advanceTimersByTimeAsync(20_000);
        expect(await pending).toBe(false);
        expect(link.connected).toBe(false);
        const closes = transport.disconnect.mock.calls.length;

        openLate(true);
        await vi.advanceTimersByTimeAsync(0);
        expect(transport.disconnect.mock.calls).toHaveLength(closes + 1);
        expect(transport.sent).toHaveLength(0);
    });

    it("fails when the platform has no transport for the target", async () => {
        link = new MavlinkLink({
            createTransport: () => {
                throw new Error("no raw TCP in a browser");
            },
        });
        expect(await link.connect("tcp://127.0.0.1:5762")).toBe(false);
    });

    it("refreshes the port list before opening a serial path, not a socket", async () => {
        await link.connect("/dev/ttyUSB1", { baudRate: 57600 });
        expect(transport.getDevices).toHaveBeenCalledOnce();
        expect(transport.connect).toHaveBeenCalledWith("/dev/ttyUSB1", { baudRate: 57600 });
        await link.disconnect();

        transport.getDevices.mockClear();
        await link.connect("tcp://127.0.0.1:5762");
        expect(transport.getDevices).not.toHaveBeenCalled();
    });

    it("reports a send the transport did not complete", async () => {
        link = new MavlinkLink({
            heartbeatIntervalMs: 0,
            createTransport: () => transport as unknown as SerialProtocol,
        });
        await link.connect("tcp://127.0.0.1:5762");
        transport.send.mockResolvedValueOnce({ bytesSent: 0 });
        expect(await link.send("PARAM_REQUEST_LIST", { target_system: 1, target_component: 1 })).toBe(false);
    });

    it("encodes what it sends with the link's own ids", async () => {
        link = new MavlinkLink({
            sysid: 254,
            compid: 191,
            heartbeatIntervalMs: 0,
            createTransport: () => transport as unknown as SerialProtocol,
        });
        await link.connect("tcp://127.0.0.1:5762");
        await link.send("PARAM_REQUEST_LIST", { target_system: 1, target_component: 1 });
        expect(transport.sent[0]).toEqual(
            encodeFrame(
                "PARAM_REQUEST_LIST",
                { target_system: 1, target_component: 1 },
                { sysid: 254, compid: 191, seq: 0 },
            ),
        );
    });
});
