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
    Float32Bits,
    type AnyMavlinkFrame,
    type MavlinkFrame,
    type MavlinkMessageInput,
    type MavlinkMessageName,
} from "./codec";
import {
    MAV_CMD,
    MAV_PARAM_ERROR,
    MAV_PARAM_TYPE,
    MAV_RESULT,
    MAVLINK_MESSAGES,
    PREFLIGHT_STORAGE_PARAMETER_ACTION,
} from "./definitions";

/** A parameter as the vehicle reported it. Integer types carry their value bytewise (see decodeParamValue). */
export interface MavlinkParam {
    id: string;
    index: number;
    /** MAV_PARAM_TYPE */
    type: number;
    value: number;
}

export interface ParamTarget {
    sysid: number;
    compid: number;
}

/** What the client needs from a link: a way to send. Frames are fed in through handleFrame(). */
export interface ParamSender {
    send<N extends MavlinkMessageName>(name: N, input: MavlinkMessageInput<N>): Promise<boolean>;
}

export interface ParamClientOptions {
    /** How long a list may go quiet, or a reply take, before asking again. */
    timeoutMs?: number;
    /** How many times a request is sent before giving up. */
    attempts?: number;
}

export interface FetchResult {
    params: MavlinkParam[];
    /** False when some indices never arrived; `params` then holds what did. */
    complete: boolean;
    count: number | null;
}

export type SetResult =
    | { ok: true; param: MavlinkParam }
    /** `param` is the value the vehicle reports after refusing, when it sent one. */
    | { ok: false; reason: "rejected"; error: number; param?: MavlinkParam }
    | { ok: false; reason: "mismatch"; param: MavlinkParam }
    | { ok: false; reason: "timeout" };

export type SaveResult = { ok: true } | { ok: false; result: number | null };

const RANGES: Record<number, [number, number]> = {
    [MAV_PARAM_TYPE.UINT8]: [0, 0xff],
    [MAV_PARAM_TYPE.INT8]: [-0x80, 0x7f],
    [MAV_PARAM_TYPE.UINT16]: [0, 0xffff],
    [MAV_PARAM_TYPE.INT16]: [-0x8000, 0x7fff],
    [MAV_PARAM_TYPE.UINT32]: [0, 0xffffffff],
    [MAV_PARAM_TYPE.INT32]: [-0x80000000, 0x7fffffff],
};

const PARAM_VALUE_OFFSET = MAVLINK_MESSAGES.PARAM_VALUE.fields.find((f) => f.name === "param_value")!.offset;

/**
 * Reads a parameter value from a float field's bits. With MAV_PROTOCOL_CAPABILITY_PARAM_ENCODE_BYTEWISE
 * an integer sits in the low bytes of param_value as in a C union, not converted to a float.
 */
export function decodeParamValue(type: number, bits: number): number {
    switch (type) {
        case MAV_PARAM_TYPE.UINT8:
            return bits & 0xff;
        case MAV_PARAM_TYPE.INT8:
            return (bits << 24) >> 24;
        case MAV_PARAM_TYPE.UINT16:
            return bits & 0xffff;
        case MAV_PARAM_TYPE.INT16:
            return (bits << 16) >> 16;
        case MAV_PARAM_TYPE.UINT32:
            return bits >>> 0;
        case MAV_PARAM_TYPE.INT32: {
            // The same 32 bits read as signed.
            const view = new DataView(new ArrayBuffer(4));
            view.setUint32(0, bits >>> 0, true);
            return view.getInt32(0, true);
        }
        case MAV_PARAM_TYPE.REAL32: {
            const view = new DataView(new ArrayBuffer(4));
            view.setUint32(0, bits >>> 0, true);
            return view.getFloat32(0, true);
        }
        default:
            throw new RangeError(`Unsupported parameter type ${type}`);
    }
}

/** Bits in an integer parameter type. */
function integerWidth(type: number): number {
    if (type === MAV_PARAM_TYPE.UINT8 || type === MAV_PARAM_TYPE.INT8) {
        return 8;
    }
    return type <= MAV_PARAM_TYPE.INT16 ? 16 : 32;
}

/**
 * The bits to send for a value of a type, bytewise for integers.
 * @throws RangeError when the value is not an integer in the type's range.
 */
export function encodeParamValue(type: number, value: number): Float32Bits {
    if (type === MAV_PARAM_TYPE.REAL32) {
        const view = new DataView(new ArrayBuffer(4));
        view.setFloat32(0, value, true);
        return new Float32Bits(view.getUint32(0, true));
    }
    const range = RANGES[type];
    if (!range) {
        throw new RangeError(`Unsupported parameter type ${type}`);
    }
    if (!Number.isInteger(value) || value < range[0] || value > range[1]) {
        throw new RangeError(`${value} is out of range for parameter type ${type}`);
    }
    // Two's complement in the low bytes, upper bytes zero, as the firmware's union encoding produces.
    const width = integerWidth(type);
    const bits = width === 32 ? value >>> 0 : value & ((1 << width) - 1);
    return new Float32Bits(bits);
}

function paramFromFrame(frame: MavlinkFrame<"PARAM_VALUE">): MavlinkParam {
    const bits = new DataView(frame.payload.buffer, frame.payload.byteOffset).getUint32(PARAM_VALUE_OFFSET, true);
    const { param_id: id, param_index: index, param_type: type } = frame.fields;
    return { id, index, type, value: decodeParamValue(type, bits) };
}

type Waiter = (frame: AnyMavlinkFrame) => void;

/**
 * The MAVLink parameter protocol, as the firmware implements it (telemetry/mavlink_param.c): integers
 * bytewise, PARAM_SET answered by PARAM_VALUE (after a PARAM_ERROR when refused), and nothing saved
 * until MAV_CMD_PREFLIGHT_STORAGE, which the firmware refuses while armed.
 */
export class MavlinkParamClient {
    /** Every parameter seen so far, by id, including values another ground station set. */
    readonly params = new Map<string, MavlinkParam>();
    private readonly timeoutMs: number;
    private readonly attempts: number;
    private readonly waiters = new Set<Waiter>();
    /** Ends each pending operation as unanswered; run by dispose(). */
    private readonly cancellers = new Set<() => void>();
    /** The last write to each parameter: a PARAM_VALUE doesn't say which write it answers. */
    private readonly writes = new Map<string, Promise<SetResult>>();
    private disposed = false;

    constructor(
        private readonly sender: ParamSender,
        private readonly target: ParamTarget,
        options: ParamClientOptions = {},
    ) {
        this.timeoutMs = options.timeoutMs ?? 1000;
        this.attempts = options.attempts ?? 3;
    }

    /** Feed every frame from the link. Frames from other systems are ignored. */
    handleFrame(frame: AnyMavlinkFrame): void {
        if (frame.sysid !== this.target.sysid || frame.compid !== this.target.compid) {
            return;
        }
        if (frame.name === "PARAM_VALUE") {
            const param = paramFromFrame(frame);
            this.params.set(param.id, param);
        }
        for (const waiter of this.waiters) {
            waiter(frame);
        }
    }

    /** Lists every parameter, asking again by index for any a lossy link dropped. */
    fetchAll(): Promise<FetchResult> {
        if (this.disposed) {
            return Promise.resolve({ params: [], complete: false, count: null });
        }
        return new Promise((resolve) => {
            const received = new Map<number, MavlinkParam>();
            let count: number | null = null;
            let rounds = 0;
            let timer: ReturnType<typeof setTimeout>;

            const finish = () => {
                clearTimeout(timer);
                this.waiters.delete(waiter);
                this.cancellers.delete(finish);
                const params = [...received.values()].sort((a, b) => a.index - b.index);
                resolve({ params, complete: count !== null && received.size === count, count });
            };
            const missing = () => Array.from({ length: count ?? 0 }, (_, i) => i).filter((i) => !received.has(i));
            const ask = () => {
                rounds++;
                if (count === null) {
                    void this.send("PARAM_REQUEST_LIST", {});
                } else {
                    for (const index of missing()) {
                        void this.send("PARAM_REQUEST_READ", { param_id: "", param_index: index });
                    }
                }
                arm();
            };
            const arm = () => {
                clearTimeout(timer);
                timer = setTimeout(() => (rounds < this.attempts ? ask() : finish()), this.timeoutMs);
            };
            const waiter: Waiter = (frame) => {
                if (frame.name !== "PARAM_VALUE") {
                    return;
                }
                const param = paramFromFrame(frame);
                count = frame.fields.param_count;
                // An index past the list (65535: a value with no list position) is no part of it.
                if (param.index >= count) {
                    return;
                }
                const progress = !received.has(param.index);
                received.set(param.index, param);
                if (missing().length === 0) {
                    finish();
                } else if (progress) {
                    // Only a new index extends the deadline: another ground station's updates to values
                    // already received must not hold the list open.
                    arm();
                }
            };

            this.waiters.add(waiter);
            this.cancellers.add(finish);
            ask();
        });
    }

    /** Reads one parameter by id. Resolves null when the vehicle does not have it or never answers. */
    async read(id: string): Promise<MavlinkParam | null> {
        const found = await this.lookup(id);
        return found === "missing" ? null : found;
    }

    /** Reads one parameter by id: "missing" when the vehicle says it has none, null when it never answers. */
    private lookup(id: string): Promise<MavlinkParam | "missing" | null> {
        return this.request<MavlinkParam | "missing" | null>(
            () => this.send("PARAM_REQUEST_READ", { param_id: id, param_index: -1 }),
            (frame) => {
                if (frame.name === "PARAM_VALUE" && frame.fields.param_id === id) {
                    return paramFromFrame(frame);
                }
                if (frame.name === "PARAM_ERROR" && frame.fields.param_id === id) {
                    return "missing";
                }
                return undefined;
            },
            null,
        );
    }

    /**
     * Sets a parameter. The change is live but not saved; call save() for that.
     * @throws RangeError when the value does not fit the parameter's type.
     */
    set(id: string, value: number): Promise<SetResult> {
        const previous = this.writes.get(id) ?? Promise.resolve();
        const write = previous.then(
            () => this.write(id, value),
            () => this.write(id, value),
        );
        this.writes.set(id, write);
        const forget = () => {
            if (this.writes.get(id) === write) {
                this.writes.delete(id);
            }
        };
        // Handled here; the caller still sees a rejection through `write`.
        write.then(forget, forget);
        return write;
    }

    private async write(id: string, value: number): Promise<SetResult> {
        const known = this.params.get(id) ?? (await this.lookup(id));
        if (known === "missing") {
            return { ok: false, reason: "rejected", error: MAV_PARAM_ERROR.DOES_NOT_EXIST };
        }
        if (known === null) {
            // No answer, or the client was disposed: nothing was written.
            return { ok: false, reason: "timeout" };
        }
        const paramValue = encodeParamValue(known.type, value);
        // A REAL32 comes back as the nearest float32.
        const expected = known.type === MAV_PARAM_TYPE.REAL32 ? Math.fround(value) : value;
        let error: number | null = null;
        return this.request<SetResult>(
            () => this.send("PARAM_SET", { param_id: id, param_value: paramValue, param_type: known.type }),
            (frame) => {
                if (frame.name === "PARAM_ERROR" && frame.fields.param_id === id) {
                    // The firmware follows a refusal with the value it kept; wait for that.
                    error = frame.fields.error;
                    return undefined;
                }
                if (frame.name !== "PARAM_VALUE" || frame.fields.param_id !== id) {
                    return undefined;
                }
                const param = paramFromFrame(frame);
                if (error !== null) {
                    return { ok: false, reason: "rejected", error, param };
                }
                return param.value === expected ? { ok: true, param } : { ok: false, reason: "mismatch", param };
            },
            { ok: false, reason: "timeout" },
            () => (error === null ? undefined : { ok: false, reason: "rejected", error }),
            // A refusal is final: wait out its echo instead of writing again.
            () => error !== null,
        );
    }

    /** Writes the parameters to flash. The firmware refuses while armed (MAV_RESULT_TEMPORARILY_REJECTED). */
    save(): Promise<SaveResult> {
        return this.request<SaveResult>(
            () =>
                this.send("COMMAND_LONG", {
                    command: MAV_CMD.PREFLIGHT_STORAGE,
                    confirmation: 0,
                    param1: PREFLIGHT_STORAGE_PARAMETER_ACTION.PARAM_WRITE_PERSISTENT,
                    param2: 0,
                    param3: 0,
                    param4: 0,
                    param5: 0,
                    param6: 0,
                    param7: 0,
                }),
            (frame) => {
                if (frame.name !== "COMMAND_ACK" || frame.fields.command !== MAV_CMD.PREFLIGHT_STORAGE) {
                    return undefined;
                }
                return frame.fields.result === MAV_RESULT.ACCEPTED
                    ? { ok: true }
                    : { ok: false, result: frame.fields.result };
            },
            { ok: false, result: null },
        );
    }

    /** Ends every pending request as unanswered and sends nothing more. */
    dispose(): void {
        this.disposed = true;
        for (const cancel of this.cancellers) {
            cancel();
        }
        this.waiters.clear();
    }

    private send<N extends "PARAM_REQUEST_LIST" | "PARAM_REQUEST_READ" | "PARAM_SET" | "COMMAND_LONG">(
        name: N,
        input: Omit<MavlinkMessageInput<N>, "target_system" | "target_component">,
    ): Promise<boolean> {
        if (this.disposed) {
            return Promise.resolve(false);
        }
        const targeted = { ...input, target_system: this.target.sysid, target_component: this.target.compid };
        return this.sender.send(name, targeted as unknown as MavlinkMessageInput<N>);
    }

    /**
     * Sends a request and resends it until `match` returns a result, up to `attempts` times.
     * `match` returns undefined for a frame that is not the answer; `stopResending` ends the resends early.
     */
    private request<T>(
        sendRequest: () => Promise<boolean>,
        match: (frame: AnyMavlinkFrame) => T | undefined,
        timedOut: T,
        partial: () => T | undefined = () => undefined,
        stopResending: () => boolean = () => false,
    ): Promise<T> {
        // A request made after dispose(), such as a write queued behind a cancelled one, is unanswered.
        if (this.disposed) {
            return Promise.resolve(timedOut);
        }
        return new Promise((resolve) => {
            let attempt = 0;
            let timer: ReturnType<typeof setTimeout>;
            const finish = (result: T) => {
                clearTimeout(timer);
                this.waiters.delete(waiter);
                this.cancellers.delete(cancel);
                resolve(result);
            };
            const cancel = () => finish(partial() ?? timedOut);
            const waiter: Waiter = (frame) => {
                const result = match(frame);
                if (result !== undefined) {
                    finish(result);
                }
            };
            const attemptOnce = () => {
                attempt++;
                void sendRequest();
                timer = setTimeout(() => {
                    if (attempt < this.attempts && !stopResending()) {
                        attemptOnce();
                    } else {
                        finish(partial() ?? timedOut);
                    }
                }, this.timeoutMs);
            };
            this.waiters.add(waiter);
            this.cancellers.add(cancel);
            attemptOnce();
        });
    }
}
