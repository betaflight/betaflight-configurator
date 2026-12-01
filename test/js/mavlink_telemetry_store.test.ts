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
import { createPinia, setActivePinia } from "pinia";

import type { SerialProtocol } from "../../src/js/serial";
import { MAV_SEVERITY } from "../../src/js/protocols/mavlink/definitions";
import { useMavlinkStore } from "../../src/stores/mavlink";
import { useMavlinkTelemetryStore } from "../../src/stores/mavlinkTelemetry";
import { FakeTransport, vehicleFrame, vehicleHeartbeat } from "./mavlinkFakes";

function sysStatus(voltage: number, current: number, remaining: number): Uint8Array {
    return vehicleFrame("SYS_STATUS", {
        onboard_control_sensors_present: 0,
        onboard_control_sensors_enabled: 0,
        onboard_control_sensors_health: 0,
        load: 0,
        voltage_battery: voltage,
        current_battery: current,
        drop_rate_comm: 0,
        errors_comm: 0,
        errors_count1: 0,
        errors_count2: 0,
        errors_count3: 0,
        errors_count4: 0,
        battery_remaining: remaining,
    });
}

function gpsRaw(satellites: number, header: { sysid?: number } = {}): Uint8Array {
    return vehicleFrame(
        "GPS_RAW_INT",
        {
            time_usec: 0n,
            fix_type: 3,
            lat: -337000000,
            lon: 1512000000,
            alt: 12345,
            eph: 0,
            epv: 0,
            vel: 0,
            cog: 0,
            satellites_visible: satellites,
        },
        header,
    );
}

function statusText(text: string): Uint8Array {
    return vehicleFrame("STATUSTEXT", { severity: MAV_SEVERITY.WARNING, text });
}

describe("useMavlinkTelemetryStore", () => {
    let transport: FakeTransport;
    let mavlink: ReturnType<typeof useMavlinkStore>;
    let telemetry: ReturnType<typeof useMavlinkTelemetryStore>;

    beforeEach(async () => {
        vi.useFakeTimers();
        setActivePinia(createPinia());
        transport = new FakeTransport();
        mavlink = useMavlinkStore();
        mavlink.setLinkOptions({
            heartbeatIntervalMs: 0,
            createTransport: () => transport as unknown as SerialProtocol,
        });
        telemetry = useMavlinkTelemetryStore();
        await mavlink.connect("tcp://127.0.0.1:5762");
        transport.receive(vehicleHeartbeat());
    });

    afterEach(async () => {
        await mavlink.disconnect();
        vi.useRealTimers();
    });

    it("converts attitude to degrees", () => {
        transport.receive(
            vehicleFrame("ATTITUDE", {
                time_boot_ms: 0,
                roll: Math.PI / 6,
                pitch: -Math.PI / 4,
                yaw: Math.PI,
                rollspeed: 0,
                pitchspeed: 0,
                yawspeed: 0,
            }),
        );
        expect(telemetry.attitude!.roll).toBeCloseTo(30, 4);
        expect(telemetry.attitude!.pitch).toBeCloseTo(-45, 4);
        expect(telemetry.attitude!.yaw).toBeCloseTo(180, 4);
    });

    it("reads the battery in volts, amps and percent", () => {
        transport.receive(sysStatus(16_800, 1234, 87));
        expect(telemetry.battery).toEqual({ voltage: 16.8, current: 12.34, remaining: 87 });
    });

    it("treats the battery's unknown values as no data", () => {
        transport.receive(sysStatus(0xffff, -1, -1));
        expect(telemetry.battery).toEqual({ voltage: null, current: null, remaining: null });
    });

    it("reads GPS position, and 255 satellites as unknown", () => {
        transport.receive(gpsRaw(12));
        expect(telemetry.gps).toEqual({ fixType: 3, satellites: 12, lat: -33.7, lon: 151.2, alt: 12.345 });
        transport.receive(gpsRaw(255));
        expect(telemetry.gps?.satellites).toBeNull();
    });

    it("reads the fused position and the home point", () => {
        transport.receive(
            vehicleFrame("GLOBAL_POSITION_INT", {
                time_boot_ms: 0,
                lat: -337000000,
                lon: 1512000000,
                alt: 45_500,
                relative_alt: 12_250,
                vx: 0,
                vy: 0,
                vz: 0,
                hdg: 9000,
            }),
        );
        expect(telemetry.position).toEqual({ lat: -33.7, lon: 151.2, altAmsl: 45.5, altRelative: 12.25, heading: 90 });

        transport.receive(
            vehicleFrame("HOME_POSITION", {
                latitude: -337000100,
                longitude: 1512000100,
                altitude: 33_250,
                x: 0,
                y: 0,
                z: 0,
                q: [1, 0, 0, 0],
                approach_x: 0,
                approach_y: 0,
                approach_z: 0,
            }),
        );
        expect(telemetry.home).toEqual({ lat: -33.70001, lon: 151.20001, alt: 33.25 });
    });

    it("reads an unknown heading as no data", () => {
        transport.receive(
            vehicleFrame("GLOBAL_POSITION_INT", {
                time_boot_ms: 0,
                lat: 0,
                lon: 0,
                alt: 0,
                relative_alt: 0,
                vx: 0,
                vy: 0,
                vz: 0,
                hdg: 0xffff,
            }),
        );
        expect(telemetry.position?.heading).toBeNull();
    });

    it("ignores another system's telemetry", () => {
        transport.receive(gpsRaw(12, { sysid: 2 }));
        expect(telemetry.gps).toBeNull();
    });

    it("keeps the latest status texts first, up to 20", () => {
        for (let i = 0; i < 22; i++) {
            transport.receive(statusText(`message ${i}`));
        }
        expect(telemetry.statusTexts).toHaveLength(20);
        expect(telemetry.statusTexts[0]).toMatchObject({ severity: MAV_SEVERITY.WARNING, text: "message 21" });
    });

    it("measures each message's rate over the window", async () => {
        for (let i = 0; i < 5; i++) {
            transport.receive(sysStatus(16_800, 0, 50));
        }
        transport.receive(vehicleHeartbeat({ seq: 1 }));
        await vi.advanceTimersByTimeAsync(1000);
        // Two heartbeats: the one beforeEach sent falls in this window too.
        expect(telemetry.rates).toEqual({ SYS_STATUS: 5, HEARTBEAT: 2 });

        await vi.advanceTimersByTimeAsync(1000);
        expect(telemetry.rates).toEqual({});
    });

    it("starts afresh when another vehicle takes over the link", async () => {
        transport.receive(sysStatus(16_800, 0, 50));
        transport.receive(statusText("from vehicle 1"));
        await vi.advanceTimersByTimeAsync(3000);
        transport.receive(vehicleHeartbeat({ sysid: 2 }));
        expect(mavlink.vehicle?.sysid).toBe(2);
        expect(telemetry.battery).toBeNull();
        expect(telemetry.statusTexts).toEqual([]);
    });

    it("starts afresh when another aircraft returns on the same ids", async () => {
        transport.receive(sysStatus(16_800, 0, 50));
        await vi.advanceTimersByTimeAsync(3000);
        transport.receive(vehicleHeartbeat({ seq: 1 }));
        expect(telemetry.battery).toBeNull();
    });

    it("clears everything when the link closes", async () => {
        transport.receive(sysStatus(16_800, 0, 50));
        transport.receive(statusText("hello"));
        await mavlink.disconnect();
        expect(telemetry.battery).toBeNull();
        expect(telemetry.statusTexts).toEqual([]);
        expect(telemetry.rates).toEqual({});
    });
});
