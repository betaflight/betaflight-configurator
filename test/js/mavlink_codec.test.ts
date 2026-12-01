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

import { describe, expect, it } from "vitest";

import {
    crcAccumulate,
    encodeFrame,
    Float32Bits,
    MavlinkParser,
    type AnyMavlinkFrame,
    type MavlinkMessageInput,
    type MavlinkMessageName,
} from "../../src/js/protocols/mavlink/codec";
import {
    MAV_AUTOPILOT,
    MAV_CMD,
    MAV_FRAME,
    MAV_PARAM_TYPE,
    MAV_PROTOCOL_CAPABILITY,
    MAV_RESULT,
    MAV_SEVERITY,
    MAV_STATE,
    MAV_TYPE,
    MAVLINK_FRAME_INFO,
    MAVLINK_MESSAGES,
} from "../../src/js/protocols/mavlink/definitions";

// Frames packed by the MAVLink C library (mavlink/c_library_v2@6b4243f0, the revision the firmware
// builds) with mavlink_msg_*_pack() and mavlink_msg_to_send_buffer(). The expected fields below are the
// arguments that program passed, so these tests check the codec against the reference implementation,
// not against itself. Strings were zero-padded to the field width before packing: the C pack functions
// copy the full width, so a short string literal would pull in whatever follows it in memory.
const VECTORS = {
    HEARTBEAT: "fd0900000001010000007856341202165103038f82",
    PARAM_VALUE: "fd190000010101160000020000001600100053525f4558545f535441540000000000016656",
    PARAM_SET: "fd17000002ffbe170000d4fe0000010141505f4c414e445f5241544500000000044ccd",
    PARAM_REQUEST_READ: "fd14000003ffbe140000ffff010157505f4f524249545f524144495553315552",
    AUTOPILOT_VERSION:
        "fd4e000004010194000018200000000000800df0fecaefbeadde0006e907000000000000000000000000830440570102030405060708" +
        "000000000000000009090909000000000102030405060708090a0b0c0d0e0f101112c6ed",
    COMMAND_LONG: "fd20000005ffbe4c00000000f0410050c3470000c0bf00000000000000000000000000000000ff01010134a5",
    COMMAND_ACK: "fd0a00000601014d0000f500010000000000ffbed976",
    STATUSTEXT:
        "fd340000070101fd00000642657461666c6967687420726561647900000000000000000000000000000000000000000000000000" +
        "000000000000000000075cd9",
    GPS_RAW_INT:
        "fd330000080101180000cb04fb711f010000c0c9e9eb004a1f5ac7cfffff78009600f4012823030c50c30000e8030000d0070000" +
        "2c0100009411000001bad1",
    MISSION_ITEM_INT:
        "fd25000009ffbe4900000000204000000000000000000000c07f4a52401c43f417050000c84103001000010106000106ef",
    ATTITUDE: "fd1000000a01011e000040e20100cdcccc3dcdcc4cbed00f49404086",
    PARAM_SET_NAN_BITS: "fd1700000bffbe170000ffffffff010141505f4d41585f44495354000000000006085a",
    HEARTBEAT_V1: "fe090c010100785634120216510303cf5d",
    SYS_STATUS_V1: "fe1f0d010101010000000200000003000000f4015c2bffff000000000000000000000000ff258c",
} as const;

function bytes(hexString: string): Uint8Array {
    return Uint8Array.from(hexString.match(/../g)!.map((b) => Number.parseInt(b, 16)));
}

function hex(data: Uint8Array): string {
    return Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("");
}

function parseOne(hexString: string): AnyMavlinkFrame {
    const parser = new MavlinkParser();
    const frames = parser.push(bytes(hexString));
    expect(frames).toHaveLength(1);
    return frames[0];
}

function floatBits(frame: AnyMavlinkFrame, field: string): number {
    const def = MAVLINK_MESSAGES[frame.name].fields.find((f) => f.name === field)!;
    return new DataView(frame.payload.buffer, frame.payload.byteOffset).getUint32(def.offset, true);
}

const CAPABILITIES =
    BigInt(
        MAV_PROTOCOL_CAPABILITY.MAVLINK2 |
            MAV_PROTOCOL_CAPABILITY.COMMAND_INT |
            MAV_PROTOCOL_CAPABILITY.PARAM_ENCODE_BYTEWISE,
    ) | 0x8000000000000000n;

describe("MAVLink decoding against the C library", () => {
    it("decodes a Betaflight heartbeat", () => {
        const frame = parseOne(VECTORS.HEARTBEAT);
        expect(frame).toMatchObject({
            version: 2,
            seq: 0,
            sysid: 1,
            compid: 1,
            msgid: 0,
            name: "HEARTBEAT",
            signed: false,
        });
        expect(frame.fields).toEqual({
            custom_mode: 0x12345678,
            type: MAV_TYPE.QUADROTOR,
            autopilot: MAV_AUTOPILOT.BETAFLIGHT,
            base_mode: 0x51,
            system_status: MAV_STATE.STANDBY,
            mavlink_version: 3,
        });
    });

    it("decodes a bytewise PARAM_VALUE, exposing the integer in the float's bits", () => {
        const frame = parseOne(VECTORS.PARAM_VALUE);
        expect(frame.name).toBe("PARAM_VALUE");
        if (frame.name !== "PARAM_VALUE") {
            return;
        }
        expect(frame.fields).toMatchObject({
            param_id: "SR_EXT_STAT",
            param_type: MAV_PARAM_TYPE.UINT8,
            param_count: 22,
            param_index: 16,
        });
        expect(floatBits(frame, "param_value")).toBe(2);
    });

    it("keeps NaN bit patterns in the raw payload (bytewise int32 -1)", () => {
        const frame = parseOne(VECTORS.PARAM_SET_NAN_BITS);
        expect(frame.fields).toMatchObject({ param_id: "AP_MAX_DIST", param_type: MAV_PARAM_TYPE.INT32 });
        expect(floatBits(frame, "param_value")).toBe(0xffffffff);
    });

    it("decodes a 16-character id that has no terminator", () => {
        const frame = parseOne(VECTORS.PARAM_REQUEST_READ);
        expect(frame.fields).toEqual({
            param_index: -1,
            target_system: 1,
            target_component: 1,
            param_id: "WP_ORBIT_RADIUS1",
        });
    });

    it("decodes 64-bit fields as bigint, arrays, and the uid2 extension", () => {
        const frame = parseOne(VECTORS.AUTOPILOT_VERSION);
        expect(frame.fields).toEqual({
            capabilities: CAPABILITIES,
            uid: 0xdeadbeefcafef00dn,
            flight_sw_version: 0x07e90600,
            middleware_sw_version: 0,
            os_sw_version: 0,
            board_version: 0,
            vendor_id: 0x0483,
            product_id: 0x5740,
            flight_custom_version: [1, 2, 3, 4, 5, 6, 7, 8],
            middleware_custom_version: [0, 0, 0, 0, 0, 0, 0, 0],
            os_custom_version: [9, 9, 9, 9, 0, 0, 0, 0],
            uid2: Array.from({ length: 18 }, (_, i) => i + 1),
        });
    });

    it("decodes floats and signed fields in COMMAND_LONG", () => {
        const frame = parseOne(VECTORS.COMMAND_LONG);
        expect(frame).toMatchObject({ sysid: 255, compid: 190 });
        expect(frame.fields).toEqual({
            param1: 30,
            param2: 100000,
            param3: -1.5,
            param4: 0,
            param5: 0,
            param6: 0,
            param7: 0,
            command: MAV_CMD.SET_MESSAGE_INTERVAL,
            target_system: 1,
            target_component: 1,
            confirmation: 0,
        });
    });

    it("decodes COMMAND_ACK extensions", () => {
        expect(parseOne(VECTORS.COMMAND_ACK).fields).toEqual({
            command: MAV_CMD.PREFLIGHT_STORAGE,
            result: MAV_RESULT.TEMPORARILY_REJECTED,
            progress: 0,
            result_param2: 0,
            target_system: 255,
            target_component: 190,
        });
    });

    it("decodes STATUSTEXT text up to the terminator", () => {
        expect(parseOne(VECTORS.STATUSTEXT).fields).toEqual({
            severity: MAV_SEVERITY.INFO,
            text: "Betaflight ready",
            id: 7,
            chunk_seq: 0,
        });
    });

    it("decodes GPS_RAW_INT with negative coordinates and extensions", () => {
        expect(parseOne(VECTORS.GPS_RAW_INT).fields).toEqual({
            time_usec: 1234567890123n,
            lat: -337000000,
            lon: 1512000000,
            alt: -12345,
            eph: 120,
            epv: 150,
            vel: 500,
            cog: 9000,
            fix_type: 3,
            satellites_visible: 12,
            alt_ellipsoid: 50000,
            h_acc: 1000,
            v_acc: 2000,
            vel_acc: 300,
            hdg_acc: 4500,
            yaw: 1,
        });
    });

    it("decodes MISSION_ITEM_INT including a NaN yaw", () => {
        const fields = parseOne(VECTORS.MISSION_ITEM_INT).fields;
        expect(fields).toMatchObject({
            param1: 2.5,
            param2: 0,
            param3: 0,
            x: 473977418,
            y: 85455939,
            z: 25,
            seq: 3,
            command: MAV_CMD.NAV_WAYPOINT,
            target_system: 1,
            target_component: 1,
            frame: MAV_FRAME.GLOBAL_RELATIVE_ALT_INT,
            current: 0,
            autocontinue: 1,
            mission_type: 0,
        });
        expect(Number.isNaN((fields as { param4: number }).param4)).toBe(true);
    });

    it("zero-extends a MAVLink 2 payload truncated by the sender", () => {
        const frame = parseOne(VECTORS.ATTITUDE);
        expect(frame.fields).toMatchObject({ time_boot_ms: 123456, rollspeed: 0, pitchspeed: 0, yawspeed: 0 });
        const { roll, pitch, yaw } = frame.fields as { roll: number; pitch: number; yaw: number };
        expect(roll).toBe(Math.fround(0.1));
        expect(pitch).toBe(Math.fround(-0.2));
        expect(yaw).toBe(Math.fround(3.14159));
    });

    it("decodes MAVLink 1 frames, with extensions read as zero", () => {
        const heartbeat = parseOne(VECTORS.HEARTBEAT_V1);
        expect(heartbeat).toMatchObject({ version: 1, seq: 12, sysid: 1, compid: 1, name: "HEARTBEAT" });
        expect(heartbeat.fields).toMatchObject({ autopilot: MAV_AUTOPILOT.BETAFLIGHT, custom_mode: 0x12345678 });

        const status = parseOne(VECTORS.SYS_STATUS_V1);
        expect(status.fields).toMatchObject({
            onboard_control_sensors_present: 1,
            onboard_control_sensors_enabled: 2,
            onboard_control_sensors_health: 3,
            load: 500,
            voltage_battery: 11100,
            current_battery: -1,
            battery_remaining: -1,
            // Extensions the C call set (4, 5, 6) but MAVLink 1 does not carry.
            onboard_control_sensors_present_extended: 0,
            onboard_control_sensors_enabled_extended: 0,
            onboard_control_sensors_health_extended: 0,
        });
    });
});

describe("MAVLink encoding against the C library", () => {
    type Case = { [N in MavlinkMessageName]: [keyof typeof VECTORS, N, MavlinkMessageInput<N>] }[MavlinkMessageName];
    const cases: Case[] = [
        [
            "HEARTBEAT",
            "HEARTBEAT",
            {
                custom_mode: 0x12345678,
                type: MAV_TYPE.QUADROTOR,
                autopilot: MAV_AUTOPILOT.BETAFLIGHT,
                base_mode: 0x51,
                system_status: MAV_STATE.STANDBY,
            },
        ],
        [
            "PARAM_SET",
            "PARAM_SET",
            {
                target_system: 1,
                target_component: 1,
                param_id: "AP_LAND_RATE",
                param_value: new Float32Bits(0xfed4), // int16 -300, bytewise
                param_type: MAV_PARAM_TYPE.INT16,
            },
        ],
        [
            "PARAM_SET_NAN_BITS",
            "PARAM_SET",
            {
                target_system: 1,
                target_component: 1,
                param_id: "AP_MAX_DIST",
                param_value: new Float32Bits(0xffffffff), // int32 -1, bytewise: a NaN pattern
                param_type: MAV_PARAM_TYPE.INT32,
            },
        ],
        [
            "PARAM_REQUEST_READ",
            "PARAM_REQUEST_READ",
            { target_system: 1, target_component: 1, param_id: "WP_ORBIT_RADIUS1", param_index: -1 },
        ],
        [
            "AUTOPILOT_VERSION",
            "AUTOPILOT_VERSION",
            {
                capabilities: CAPABILITIES,
                uid: 0xdeadbeefcafef00dn,
                flight_sw_version: 0x07e90600,
                middleware_sw_version: 0,
                os_sw_version: 0,
                board_version: 0,
                vendor_id: 0x0483,
                product_id: 0x5740,
                flight_custom_version: [1, 2, 3, 4, 5, 6, 7, 8],
                middleware_custom_version: [0, 0, 0, 0, 0, 0, 0, 0],
                os_custom_version: [9, 9, 9, 9],
                uid2: Array.from({ length: 18 }, (_, i) => i + 1),
            },
        ],
        [
            "COMMAND_LONG",
            "COMMAND_LONG",
            {
                target_system: 1,
                target_component: 1,
                command: MAV_CMD.SET_MESSAGE_INTERVAL,
                confirmation: 0,
                param1: 30,
                param2: 100000,
                param3: -1.5,
                param4: 0,
                param5: 0,
                param6: 0,
                param7: 0,
            },
        ],
        [
            "COMMAND_ACK",
            "COMMAND_ACK",
            {
                command: MAV_CMD.PREFLIGHT_STORAGE,
                result: MAV_RESULT.TEMPORARILY_REJECTED,
                target_system: 255,
                target_component: 190,
            },
        ],
        ["STATUSTEXT", "STATUSTEXT", { severity: MAV_SEVERITY.INFO, text: "Betaflight ready", id: 7 }],
        [
            "GPS_RAW_INT",
            "GPS_RAW_INT",
            {
                time_usec: 1234567890123n,
                fix_type: 3,
                lat: -337000000,
                lon: 1512000000,
                alt: -12345,
                eph: 120,
                epv: 150,
                vel: 500,
                cog: 9000,
                satellites_visible: 12,
                alt_ellipsoid: 50000,
                h_acc: 1000,
                v_acc: 2000,
                vel_acc: 300,
                hdg_acc: 4500,
                yaw: 1,
            },
        ],
        [
            "MISSION_ITEM_INT",
            "MISSION_ITEM_INT",
            {
                target_system: 1,
                target_component: 1,
                seq: 3,
                frame: MAV_FRAME.GLOBAL_RELATIVE_ALT_INT,
                command: MAV_CMD.NAV_WAYPOINT,
                current: 0,
                autocontinue: 1,
                param1: 2.5,
                param2: 0,
                param3: 0,
                param4: Number.NaN,
                x: 473977418,
                y: 85455939,
                z: 25,
            },
        ],
        [
            "ATTITUDE",
            "ATTITUDE",
            { time_boot_ms: 123456, roll: 0.1, pitch: -0.2, yaw: 3.14159, rollspeed: 0, pitchspeed: 0, yawspeed: 0 },
        ],
    ];

    it.each(cases)("encodes %s byte for byte", (vector, name, input) => {
        const expected = bytes(VECTORS[vector]);
        const header = { seq: expected[4], sysid: expected[5], compid: expected[6] };
        expect(hex(encodeFrame(name, input as never, header))).toBe(VECTORS[vector]);
    });

    it("rejects a missing required field", () => {
        expect(() =>
            encodeFrame("PARAM_REQUEST_LIST", { target_system: 1 } as never, { seq: 0, sysid: 255, compid: 190 }),
        ).toThrow(/target_component is required/);
    });

    it("rejects raw float bits for a non-float field", () => {
        expect(() =>
            encodeFrame(
                "PARAM_REQUEST_LIST",
                // @ts-expect-error -- an integer field takes no Float32Bits; the encoder checks untyped callers too
                { target_system: new Float32Bits(1), target_component: 1 },
                { seq: 0, sysid: 255, compid: 190 },
            ),
        ).toThrow(TypeError);
    });

    it("always sends the protocol's HEARTBEAT version", () => {
        const input = {
            type: MAV_TYPE.GCS,
            autopilot: MAV_AUTOPILOT.INVALID,
            base_mode: 0,
            custom_mode: 0,
            system_status: MAV_STATE.ACTIVE,
            mavlink_version: 0,
        };
        const [frame] = new MavlinkParser().push(
            encodeFrame("HEARTBEAT", input as never, { seq: 0, sysid: 255, compid: 190 }),
        );
        expect(frame.name === "HEARTBEAT" && frame.fields.mavlink_version).toBe(3);
    });

    it("cuts a string that is too long after its last whole character", () => {
        const text = `${"a".repeat(49)}é`;
        const [frame] = new MavlinkParser().push(
            encodeFrame("STATUSTEXT", { severity: MAV_SEVERITY.INFO, text }, { seq: 0, sysid: 1, compid: 1 }),
        );
        expect(frame.name === "STATUSTEXT" && frame.fields.text).toBe("a".repeat(49));
        expect(frame.payload[1 + 49]).toBe(0);
    });

    it("takes Float32Bits in a float array", () => {
        const q = [new Float32Bits(0x7fc00001), 0, 0, 1];
        expect(() =>
            encodeFrame(
                "HOME_POSITION",
                {
                    latitude: 0,
                    longitude: 0,
                    altitude: 0,
                    x: 0,
                    y: 0,
                    z: 0,
                    q,
                    approach_x: 0,
                    approach_y: 0,
                    approach_z: 0,
                },
                { seq: 0, sysid: 1, compid: 1 },
            ),
        ).not.toThrow();
    });

    it("rejects ids that don't fit the header", () => {
        const input = { target_system: 1, target_component: 1 };
        for (const header of [
            { seq: 0, sysid: 256, compid: 1 },
            { seq: 0, sysid: 1, compid: -1 },
            { seq: 256, sysid: 1, compid: 1 },
        ]) {
            expect(() => encodeFrame("PARAM_REQUEST_LIST", input, header)).toThrow(RangeError);
        }
    });

    it("keeps one payload byte when every byte is zero", () => {
        const frame = encodeFrame(
            "PARAM_REQUEST_LIST",
            { target_system: 0, target_component: 0 },
            {
                seq: 0,
                sysid: 255,
                compid: 190,
            },
        );
        expect(frame[1]).toBe(1);
        expect(new MavlinkParser().push(frame)[0].fields).toEqual({ target_system: 0, target_component: 0 });
    });
});

describe("MavlinkParser stream handling", () => {
    const all = Object.values(VECTORS).map(bytes);
    const stream = new Uint8Array(all.reduce((n, f) => n + f.length, 0));
    all.reduce((offset, f) => (stream.set(f, offset), offset + f.length), 0);

    it("parses the same frames fed one byte at a time", () => {
        const parser = new MavlinkParser();
        const frames = Array.from(stream).flatMap((b) => parser.push(Uint8Array.of(b)));
        expect(frames.map((f) => f.seq)).toEqual(Array.from({ length: all.length }, (_, i) => i));
        expect(parser.stats).toEqual({ frames: all.length, crcErrors: 0, unknownIds: 0 });
    });

    it("skips noise between frames, including bytes that look like start markers", () => {
        // Each stray start marker claims a short payload; the parser reads that far, fails the checksum and
        // resynchronises. (A stray marker with a dialect id and a long payload delays parsing until that many
        // bytes arrive.)
        const noisy = new Uint8Array([
            0x00,
            0xfd,
            0x02,
            0x4d,
            0xfe,
            0x01,
            ...bytes(VECTORS.HEARTBEAT),
            0x55,
            ...bytes(VECTORS.COMMAND_ACK),
        ]);
        const parser = new MavlinkParser();
        const frames = parser.push(noisy);
        expect(frames.map((f) => f.name)).toEqual(["HEARTBEAT", "COMMAND_ACK"]);
    });

    it("drops a frame with a corrupted byte and recovers on the next one", () => {
        const bad = bytes(VECTORS.HEARTBEAT);
        bad[12] ^= 0x01;
        const parser = new MavlinkParser();
        const frames = parser.push(new Uint8Array([...bad, ...bytes(VECTORS.STATUSTEXT)]));
        expect(frames.map((f) => f.name)).toEqual(["STATUSTEXT"]);
        expect(parser.stats.crcErrors).toBe(1);
    });

    it("does not deliver a frame for an id outside the table", () => {
        // COMMAND_ACK with its msgid patched to 0x7fffff, an id no dialect assigns.
        const frame = bytes(VECTORS.COMMAND_ACK);
        frame.set([0xff, 0xff, 0x7f], 7);
        const parser = new MavlinkParser();
        expect(parser.push(new Uint8Array([...frame, ...bytes(VECTORS.HEARTBEAT)])).map((f) => f.name)).toEqual([
            "HEARTBEAT",
        ]);
        expect(parser.stats.unknownIds).toBeGreaterThan(0);
    });

    /** A MAVLink 2 frame with a valid checksum for any dialect message. */
    function rawFrame(msgid: number, payload: number[], incompatFlags = 0): Uint8Array {
        const frame = new Uint8Array(10 + payload.length + 2);
        frame.set([0xfd, payload.length, incompatFlags, 0, 0, 1, 1, msgid & 0xff, (msgid >> 8) & 0xff, msgid >> 16]);
        frame.set(payload, 10);
        let crc = 0xffff;
        for (const b of frame.subarray(1, 10 + payload.length)) {
            crc = crcAccumulate(b, crc);
        }
        crc = crcAccumulate(MAVLINK_FRAME_INFO.get(msgid)![0], crc);
        frame.set([crc & 0xff, crc >> 8], 10 + payload.length);
        return frame;
    }

    it("drops a frame with an incompatibility flag it does not implement", () => {
        // 0x02 would be MAVLink's 32-bit source id, which moves the message id.
        const frame = bytes(VECTORS.HEARTBEAT);
        const flagged = rawFrame(0, Array.from(frame.subarray(10, frame.length - 2)), 0x02);
        expect(
            new MavlinkParser().push(new Uint8Array([...flagged, ...bytes(VECTORS.COMMAND_ACK)])).map((f) => f.name),
        ).toEqual(["COMMAND_ACK"]);
    });

    it("doesn't wait for the payload a header with an unknown id claims", () => {
        // A long payload, so the HEARTBEAT behind it would wait for more bytes if the id were checked late.
        const noise = [0xfd, 0xff, 0x00, 0x00, 0x00, 0x01, 0x01, 0xff, 0xff, 0x7f];
        const frames = new MavlinkParser().push(new Uint8Array([...noise, ...bytes(VECTORS.HEARTBEAT)]));
        expect(frames.map((f) => f.name)).toEqual(["HEARTBEAT"]);
    });

    it("skips a dialect message it does not decode whole, without scanning its payload", () => {
        // LOG_DATA (120) is in the dialect but not decoded. Its data holds what looks like the header of a
        // long COMMAND_LONG frame, which would hold back the HEARTBEAT behind it.
        const LOG_DATA = 120;
        expect(MAVLINK_FRAME_INFO.has(LOG_DATA)).toBe(true);
        const data = new Array(MAVLINK_FRAME_INFO.get(LOG_DATA)![2]).fill(0);
        data.splice(20, 10, 0xfd, 0xff, 0, 0, 0, 1, 1, 76, 0, 0);
        const parser = new MavlinkParser();
        const frames = parser.push(new Uint8Array([...rawFrame(LOG_DATA, data), ...bytes(VECTORS.HEARTBEAT)]));
        expect(frames.map((f) => f.name)).toEqual(["HEARTBEAT"]);
        expect(parser.stats.crcErrors).toBe(0);
    });

    it("drops a MAVLink 1 frame whose length isn't the message's", () => {
        // A one-byte MAVLink 1 HEARTBEAT, with a valid checksum, would decode with zeros for the rest.
        const frame = [0xfe, 1, 0, 1, 1, 0, 6];
        let crc = 0xffff;
        for (const b of frame.slice(1)) {
            crc = crcAccumulate(b, crc);
        }
        crc = crcAccumulate(MAVLINK_MESSAGES.HEARTBEAT.crcExtra, crc);
        const parser = new MavlinkParser();
        const frames = parser.push(new Uint8Array([...frame, crc & 0xff, crc >> 8, ...bytes(VECTORS.COMMAND_ACK)]));
        expect(frames.map((f) => f.name)).toEqual(["COMMAND_ACK"]);
    });

    it("steps over the signature of a signed frame", () => {
        const plain = bytes(VECTORS.HEARTBEAT);
        const signed = new Uint8Array(plain.length + 13);
        signed.set(plain);
        signed[2] = 0x01; // MAVLINK_IFLAG_SIGNED, which the checksum covers
        let crc = 0xffff;
        for (const b of signed.subarray(1, plain.length - 2)) {
            crc = crcAccumulate(b, crc);
        }
        crc = crcAccumulate(MAVLINK_MESSAGES.HEARTBEAT.crcExtra, crc);
        signed.set([crc & 0xff, crc >> 8], plain.length - 2);
        signed.fill(0xfd, plain.length); // signature bytes that look like start markers

        const frames = new MavlinkParser().push(new Uint8Array([...signed, ...bytes(VECTORS.COMMAND_ACK)]));
        expect(frames.map((f) => [f.name, f.signed])).toEqual([
            ["HEARTBEAT", true],
            ["COMMAND_ACK", false],
        ]);
    });

    it("holds a partial frame until the rest arrives, and reset() discards it", () => {
        const frame = bytes(VECTORS.GPS_RAW_INT);
        const parser = new MavlinkParser();
        expect(parser.push(frame.subarray(0, 20))).toEqual([]);
        parser.reset();
        expect(parser.push(frame.subarray(20))).toEqual([]);
        expect(parser.push(frame).map((f) => f.name)).toEqual(["GPS_RAW_INT"]);
    });
});
