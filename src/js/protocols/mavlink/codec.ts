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

import {
    MAVLINK_FRAME_INFO,
    MAVLINK_MESSAGES,
    type MavlinkFieldDef,
    type MavlinkFloatFields,
    type MavlinkMessageDef,
    type MavlinkMessagePayloads,
    type MavlinkOptionalFields,
} from "./definitions";

const MAVLINK_STX_V1 = 0xfe;
const MAVLINK_STX_V2 = 0xfd;
const HEADER_V1 = 6;
const HEADER_V2 = 10;
const CHECKSUM_LENGTH = 2;
const SIGNATURE_LENGTH = 13;
const INCOMPAT_FLAG_SIGNED = 0x01;
/** The value the protocol puts in HEARTBEAT.mavlink_version. */
const MAVLINK_VERSION = 3;

export type MavlinkMessageName = keyof typeof MAVLINK_MESSAGES;

export interface MavlinkFrame<N extends MavlinkMessageName = MavlinkMessageName> {
    version: 1 | 2;
    seq: number;
    sysid: number;
    compid: number;
    msgid: number;
    name: N;
    /** Set on a signed MAVLink 2 frame. The signature is not verified. */
    signed: boolean;
    fields: MavlinkMessagePayloads[N];
    /**
     * The payload zero-extended to the message's full length. Field offsets in MAVLINK_MESSAGES index into it.
     * Read a float field's bits here when they carry something other than a float (see Float32Bits).
     */
    payload: Uint8Array;
}

/**
 * A float field's exact bit pattern. The parameter protocol packs integers into PARAM_VALUE.param_value
 * and PARAM_SET.param_value bytewise, and an integer like int32 -1 (0xFFFFFFFF) is a NaN, whose bits a
 * JavaScript number does not reliably keep.
 */
export class Float32Bits {
    constructor(readonly bits: number) {}
}

/** A frame of any known message; narrow it by `name`. */
export type AnyMavlinkFrame = { [N in MavlinkMessageName]: MavlinkFrame<N> }[MavlinkMessageName];

/** A float field, or each element of a float array, also takes a Float32Bits. */
type WithFloatBits<T, F extends PropertyKey> = {
    [K in keyof T]: K extends F
        ? T[K] extends readonly number[]
            ? (number | Float32Bits)[]
            : number | Float32Bits
        : T[K];
};

/** Extensions, which an encoder may leave out (they default to zero). */
type ExtensionFields<N extends MavlinkMessageName> = Exclude<MavlinkOptionalFields[N], "mavlink_version">;

/**
 * What an encoder needs: every field except the extensions, which default to zero. HEARTBEAT.mavlink_version
 * is the protocol's, and always goes out as 3.
 */
export type MavlinkMessageInput<N extends MavlinkMessageName> = WithFloatBits<
    Omit<MavlinkMessagePayloads[N], MavlinkOptionalFields[N]> &
        Partial<Pick<MavlinkMessagePayloads[N], Extract<ExtensionFields<N>, keyof MavlinkMessagePayloads[N]>>>,
    MavlinkFloatFields[N]
>;

export interface MavlinkHeader {
    sysid: number;
    compid: number;
    seq: number;
}

export interface MavlinkParserStats {
    frames: number;
    /** Candidate frames dropped for a bad checksum. */
    crcErrors: number;
    /** Candidate frames carrying a message id the dialect does not define; their checksum can't be checked. */
    unknownIds: number;
}

const BY_ID = new Map<number, { name: MavlinkMessageName; def: MavlinkMessageDef }>(
    (Object.entries(MAVLINK_MESSAGES) as [MavlinkMessageName, MavlinkMessageDef][]).map(([name, def]) => [
        def.id,
        { name, def },
    ]),
);

/** MAVLink's X.25 checksum (CRC-16/MCRF4XX). */
export function crcAccumulate(byte: number, crc: number): number {
    let tmp = byte ^ (crc & 0xff);
    tmp = (tmp ^ (tmp << 4)) & 0xff;
    return ((crc >> 8) ^ (tmp << 8) ^ (tmp << 3) ^ (tmp >> 4)) & 0xffff;
}

function frameChecksum(bytes: Uint8Array, start: number, end: number, crcExtra: number): number {
    let crc = 0xffff;
    for (let i = start; i < end; i++) {
        crc = crcAccumulate(bytes[i], crc);
    }
    return crcAccumulate(crcExtra, crc);
}

const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();

function readScalar(view: DataView, type: MavlinkFieldDef["type"], offset: number): number | bigint {
    switch (type) {
        case "char":
        case "uint8_t":
            return view.getUint8(offset);
        case "int8_t":
            return view.getInt8(offset);
        case "uint16_t":
            return view.getUint16(offset, true);
        case "int16_t":
            return view.getInt16(offset, true);
        case "uint32_t":
            return view.getUint32(offset, true);
        case "int32_t":
            return view.getInt32(offset, true);
        case "float":
            return view.getFloat32(offset, true);
        case "double":
            return view.getFloat64(offset, true);
        case "uint64_t":
            return view.getBigUint64(offset, true);
        case "int64_t":
            return view.getBigInt64(offset, true);
    }
}

function writeScalar(view: DataView, type: MavlinkFieldDef["type"], offset: number, value: unknown): void {
    if (value instanceof Float32Bits) {
        if (type !== "float") {
            throw new TypeError(`Float32Bits given for a ${type} field`);
        }
        view.setUint32(offset, value.bits >>> 0, true);
        return;
    }
    switch (type) {
        case "char":
        case "uint8_t":
        case "int8_t":
            view.setUint8(offset, Number(value) & 0xff);
            return;
        case "uint16_t":
        case "int16_t":
            view.setUint16(offset, Number(value) & 0xffff, true);
            return;
        case "uint32_t":
        case "int32_t":
            view.setUint32(offset, Number(value) >>> 0, true);
            return;
        case "float":
            view.setFloat32(offset, Number(value), true);
            return;
        case "double":
            view.setFloat64(offset, Number(value), true);
            return;
        case "uint64_t":
        case "int64_t":
            view.setBigUint64(offset, BigInt.asUintN(64, BigInt(value as bigint | number)), true);
            return;
    }
}

const SIZE: Record<MavlinkFieldDef["type"], number> = {
    char: 1,
    int8_t: 1,
    uint8_t: 1,
    int16_t: 2,
    uint16_t: 2,
    int32_t: 4,
    uint32_t: 4,
    float: 4,
    int64_t: 8,
    uint64_t: 8,
    double: 8,
};

/**
 * Zero-extends a payload to the message's full length. A MAVLink 2 sender drops trailing zero bytes and an
 * older sender omits extensions, so a short payload reads as zero-extended.
 */
function extendPayload(name: MavlinkMessageName, payload: Uint8Array): Uint8Array {
    const def: MavlinkMessageDef = MAVLINK_MESSAGES[name];
    const full = new Uint8Array(def.maxLength);
    full.set(payload.subarray(0, def.maxLength));
    return full;
}

function decodeFull<N extends MavlinkMessageName>(name: N, full: Uint8Array): MavlinkMessagePayloads[N] {
    const def: MavlinkMessageDef = MAVLINK_MESSAGES[name];
    const view = new DataView(full.buffer, full.byteOffset, full.byteLength);
    const fields: Record<string, unknown> = {};
    for (const field of def.fields) {
        if (field.type === "char" && field.arrayLength) {
            const bytes = full.subarray(field.offset, field.offset + field.arrayLength);
            const end = bytes.indexOf(0);
            fields[field.name] = textDecoder.decode(end < 0 ? bytes : bytes.subarray(0, end));
        } else if (field.arrayLength) {
            fields[field.name] = Array.from({ length: field.arrayLength }, (_, i) =>
                readScalar(view, field.type, field.offset + i * SIZE[field.type]),
            );
        } else {
            fields[field.name] = readScalar(view, field.type, field.offset);
        }
    }
    return fields as MavlinkMessagePayloads[N];
}

/** A field's input value; a missing MAVLink 2 extension field is 0, a missing base field an error. */
function inputValue(name: string, field: MavlinkFieldDef, values: Record<string, unknown>): unknown {
    const value = values[field.name];
    if (value !== undefined) {
        return value;
    }
    if (!field.extension) {
        throw new TypeError(`${name}.${field.name} is required`);
    }
    return 0;
}

/** Writes one field's value at its offset in the payload. */
function writeField(payload: Uint8Array, view: DataView, field: MavlinkFieldDef, value: unknown): void {
    if (field.type === "char" && field.arrayLength) {
        // A string that fills the field has no terminator, as in the C library. A longer one is cut
        // after its last whole character.
        textEncoder.encodeInto(String(value), payload.subarray(field.offset, field.offset + field.arrayLength));
    } else if (field.arrayLength) {
        const items = value as ArrayLike<unknown>;
        for (let i = 0; i < Math.min(items.length, field.arrayLength); i++) {
            writeScalar(view, field.type, field.offset + i * SIZE[field.type], items[i]);
        }
    } else {
        writeScalar(view, field.type, field.offset, value);
    }
}

/** Encodes fields into a full-length payload, before MAVLink 2 truncation. */
function encodePayload<N extends MavlinkMessageName>(name: N, input: MavlinkMessageInput<N>): Uint8Array {
    const def: MavlinkMessageDef = MAVLINK_MESSAGES[name];
    const payload = new Uint8Array(def.maxLength);
    const view = new DataView(payload.buffer);
    const values = input as Record<string, unknown>;
    for (const field of def.fields) {
        // The protocol's own field, as the C packer writes it whatever the caller passes.
        if (name === "HEARTBEAT" && field.name === "mavlink_version") {
            payload[field.offset] = MAVLINK_VERSION;
        } else {
            writeField(payload, view, field, inputValue(name, field, values));
        }
    }
    return payload;
}

/** Builds a MAVLink 2 frame. Trailing zero bytes are dropped from the payload, keeping at least one. */
export function encodeFrame<N extends MavlinkMessageName>(
    name: N,
    input: MavlinkMessageInput<N>,
    header: MavlinkHeader,
): Uint8Array<ArrayBuffer> {
    const def: MavlinkMessageDef = MAVLINK_MESSAGES[name];
    for (const [key, value] of [
        ["sysid", header.sysid],
        ["compid", header.compid],
        ["seq", header.seq],
    ] as const) {
        // The 8-bit header has no room for more; MAVLink's 32-bit ids are not supported.
        if (!Number.isInteger(value) || value < 0 || value > 0xff) {
            throw new RangeError(`${key} ${value} does not fit a MAVLink header`);
        }
    }
    const payload = encodePayload(name, input);
    let length = payload.length;
    while (length > 1 && payload[length - 1] === 0) {
        length--;
    }
    const frame = new Uint8Array(HEADER_V2 + length + CHECKSUM_LENGTH);
    frame[0] = MAVLINK_STX_V2;
    frame[1] = length;
    frame[2] = 0; // incompat flags: unsigned
    frame[3] = 0; // compat flags
    frame[4] = header.seq & 0xff;
    frame[5] = header.sysid & 0xff;
    frame[6] = header.compid & 0xff;
    frame[7] = def.id & 0xff;
    frame[8] = (def.id >> 8) & 0xff;
    frame[9] = (def.id >> 16) & 0xff;
    frame.set(payload.subarray(0, length), HEADER_V2);
    const crc = frameChecksum(frame, 1, HEADER_V2 + length, def.crcExtra);
    frame[HEADER_V2 + length] = crc & 0xff;
    frame[HEADER_V2 + length + 1] = crc >> 8;
    return frame;
}

/** Splits a byte stream into MAVLink 1 and 2 frames, resynchronising after noise or a bad frame. */
export class MavlinkParser {
    private buffer = new Uint8Array(0);
    readonly stats: MavlinkParserStats = { frames: 0, crcErrors: 0, unknownIds: 0 };

    /** Feeds received bytes and returns every frame they complete. */
    push(chunk: Uint8Array): AnyMavlinkFrame[] {
        const joined = new Uint8Array(this.buffer.length + chunk.length);
        joined.set(this.buffer);
        joined.set(chunk, this.buffer.length);

        const frames: AnyMavlinkFrame[] = [];
        let pos = 0;
        while (pos < joined.length) {
            const stx = joined[pos];
            if (stx !== MAVLINK_STX_V1 && stx !== MAVLINK_STX_V2) {
                pos++;
                continue;
            }
            const result = this.parseAt(joined, pos);
            if (result === "incomplete") {
                break;
            }
            if (result === "invalid") {
                // Not a frame after all: resynchronise on the next start byte.
                pos++;
                continue;
            }
            if (result.frame) {
                frames.push(result.frame);
            }
            pos += result.length;
        }
        this.buffer = joined.slice(pos);
        return frames;
    }

    reset(): void {
        this.buffer = new Uint8Array(0);
    }

    /**
     * Reads the frame at pos. A frame of a dialect message this codec does not decode is checked and
     * skipped whole (frame null), so its payload is never scanned for start bytes.
     */
    private parseAt(
        bytes: Uint8Array,
        pos: number,
    ): "incomplete" | "invalid" | { frame: AnyMavlinkFrame | null; length: number } {
        const v2 = bytes[pos] === MAVLINK_STX_V2;
        const headerLength = v2 ? HEADER_V2 : HEADER_V1;
        if (bytes.length - pos < headerLength) {
            return "incomplete";
        }
        const payloadLength = bytes[pos + 1];
        // A receiver must drop a frame with an incompatibility flag it doesn't implement (its layout may
        // differ). Only signing is implemented, and its signature is not verified.
        const incompatFlags = v2 ? bytes[pos + 2] : 0;
        if ((incompatFlags & ~INCOMPAT_FLAG_SIGNED) !== 0) {
            return "invalid";
        }
        const signed = (incompatFlags & INCOMPAT_FLAG_SIGNED) !== 0;

        // Checked from the header alone, so noise that looks like a long frame doesn't hold back the
        // frames behind it.
        const msgid = v2 ? bytes[pos + 7] | (bytes[pos + 8] << 8) | (bytes[pos + 9] << 16) : bytes[pos + 5];
        const info = MAVLINK_FRAME_INFO.get(msgid);
        if (!info) {
            this.stats.unknownIds++;
            return "invalid";
        }
        const [crcExtra, minLength] = info;
        // MAVLink 1 has no truncation and no extensions: its payload is the base length exactly.
        if (!v2 && payloadLength !== minLength) {
            return "invalid";
        }

        const length = headerLength + payloadLength + CHECKSUM_LENGTH + (signed ? SIGNATURE_LENGTH : 0);
        if (bytes.length - pos < length) {
            return "incomplete";
        }
        const payloadEnd = pos + headerLength + payloadLength;
        const crc = frameChecksum(bytes, pos + 1, payloadEnd, crcExtra);
        if (crc !== (bytes[payloadEnd] | (bytes[payloadEnd + 1] << 8))) {
            this.stats.crcErrors++;
            return "invalid";
        }

        const known = BY_ID.get(msgid);
        if (!known) {
            return { frame: null, length };
        }
        this.stats.frames++;
        const seqOffset = v2 ? 4 : 2;
        const payload = extendPayload(known.name, bytes.subarray(pos + headerLength, payloadEnd));
        const frame = {
            version: v2 ? 2 : 1,
            seq: bytes[pos + seqOffset],
            sysid: bytes[pos + seqOffset + 1],
            compid: bytes[pos + seqOffset + 2],
            msgid,
            name: known.name,
            signed,
            fields: decodeFull(known.name, payload),
            payload,
        } as AnyMavlinkFrame;
        return { frame, length };
    }
}
