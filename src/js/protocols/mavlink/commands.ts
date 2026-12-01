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

import type { AnyMavlinkFrame, MavlinkFrame } from "./codec";
import { MAV_RESULT } from "./definitions";
import type { ParamSender, ParamTarget } from "./params";

/** The seven float parameters of COMMAND_LONG; unset ones are sent as 0. */
export type CommandParams = [number?, number?, number?, number?, number?, number?, number?];

/** A position for COMMAND_INT. A missing coordinate is sent as "not given", never as zero. */
export interface CommandPosition {
    /** MAV_FRAME of the altitude, a global frame. */
    frame: number;
    /** Degrees. */
    lat?: number | null;
    lon?: number | null;
    /** Metres in `frame`. */
    alt?: number | null;
}

/** COMMAND_INT's "no coordinate" value for x and y. */
const INT32_MAX = 0x7fffffff;

export interface CommandResult {
    /** MAV_RESULT, or null when no acknowledgement arrived. */
    result: number | null;
    resultParam2: number;
}

export interface CommandClientOptions {
    /** How long to wait for an acknowledgement before sending again. */
    timeoutMs?: number;
    attempts?: number;
    /** How long a command may stay MAV_RESULT_IN_PROGRESS without an update. */
    progressTimeoutMs?: number;
    /** Our own ids: an acknowledgement addressed to another ground station is not ours. */
    self?: ParamTarget;
}

/**
 * The MAVLink command protocol over COMMAND_LONG: a command is resent, with its confirmation counter
 * raised, until a COMMAND_ACK for it arrives. MAV_RESULT_IN_PROGRESS keeps the command open until a
 * final result.
 */
export class MavlinkCommandClient {
    private readonly timeoutMs: number;
    private readonly attempts: number;
    private readonly progressTimeoutMs: number;
    private readonly waiters = new Set<(frame: AnyMavlinkFrame) => void>();
    /**
     * Acknowledgements name only the command, so calls for one command run one after the other: each
     * waits for the last one queued, quiet period included.
     */
    private readonly queues = new Map<number, Promise<CommandResult>>();
    /**
     * After a command was resent, an acknowledgement of a resend can still arrive once the call is over;
     * the next call for that command waits this long so it can't take that acknowledgement for its own.
     */
    private readonly quietUntil = new Map<number, number>();
    private readonly cancellers = new Set<() => void>();
    private readonly self: ParamTarget | null;
    private disposed = false;

    constructor(
        private readonly sender: ParamSender,
        private readonly target: ParamTarget,
        options: CommandClientOptions = {},
    ) {
        this.timeoutMs = options.timeoutMs ?? 1000;
        this.attempts = options.attempts ?? 3;
        this.progressTimeoutMs = options.progressTimeoutMs ?? 5000;
        this.self = options.self ?? null;
    }

    /** Feed every frame from the link. Frames from other systems are ignored. */
    handleFrame(frame: AnyMavlinkFrame): void {
        if (frame.sysid !== this.target.sysid || frame.compid !== this.target.compid) {
            return;
        }
        for (const waiter of [...this.waiters]) {
            waiter(frame);
        }
    }

    /**
     * Sends a command as COMMAND_LONG and resolves with the vehicle's final answer. For commands without
     * a position only: Betaflight reads param5 to param7 of COMMAND_LONG as a position in degrees and
     * metres AMSL, so an unused 0 there would be a real altitude. Use sendWithPosition for the others.
     */
    send(command: number, params: CommandParams = []): Promise<CommandResult> {
        return this.queue(command, (confirmation) =>
            this.sender.send("COMMAND_LONG", {
                target_system: this.target.sysid,
                target_component: this.target.compid,
                command,
                confirmation,
                param1: params[0] ?? 0,
                param2: params[1] ?? 0,
                param3: params[2] ?? 0,
                param4: params[3] ?? 0,
                param5: params[4] ?? 0,
                param6: params[5] ?? 0,
                param7: params[6] ?? 0,
            }),
        );
    }

    /**
     * Sends a command as COMMAND_INT, which carries the position at full precision and names its frame.
     * @param params - param1 to param4; unset ones are sent as 0.
     */
    sendWithPosition(
        command: number,
        params: [number?, number?, number?, number?],
        position: CommandPosition,
    ): Promise<CommandResult> {
        const coordinate = (degrees: number | null | undefined) =>
            degrees === null || degrees === undefined ? INT32_MAX : Math.round(degrees * 1e7);
        return this.queue(command, () =>
            this.sender.send("COMMAND_INT", {
                target_system: this.target.sysid,
                target_component: this.target.compid,
                frame: position.frame,
                command,
                current: 0,
                autocontinue: 0,
                param1: params[0] ?? 0,
                param2: params[1] ?? 0,
                param3: params[2] ?? 0,
                param4: params[3] ?? 0,
                x: coordinate(position.lat),
                y: coordinate(position.lon),
                z: position.alt ?? Number.NaN,
            }),
        );
    }

    private queue(command: number, sendFrame: (confirmation: number) => Promise<boolean>): Promise<CommandResult> {
        const previous = this.queues.get(command);
        // With nothing queued, the command goes out now, before any acknowledgement can arrive.
        const call = previous
            ? previous.then(() => this.sendAfterQuiet(command, sendFrame))
            : this.sendAfterQuiet(command, sendFrame);
        this.queues.set(command, call);
        const forget = () => {
            if (this.queues.get(command) === call) {
                this.queues.delete(command);
            }
        };
        void call.then(forget, forget);
        return call;
    }

    private async sendAfterQuiet(
        command: number,
        sendFrame: (confirmation: number) => Promise<boolean>,
    ): Promise<CommandResult> {
        const quiet = (this.quietUntil.get(command) ?? 0) - Date.now();
        if (quiet > 0) {
            await new Promise((resolve) => setTimeout(resolve, quiet));
        }
        if (this.disposed) {
            return { result: null, resultParam2: 0 };
        }
        return this.run(command, sendFrame);
    }

    /** Ends pending commands as unanswered and sends nothing more, queued commands included. */
    dispose(): void {
        this.disposed = true;
        for (const cancel of [...this.cancellers]) {
            cancel();
        }
        this.waiters.clear();
    }

    private run(command: number, sendFrame: (confirmation: number) => Promise<boolean>): Promise<CommandResult> {
        return new Promise((resolve) => {
            let attempt = 0;
            let inProgress = false;
            let timer: ReturnType<typeof setTimeout>;

            let lastSentAt = 0;
            const finish = (result: CommandResult) => {
                clearTimeout(timer);
                this.waiters.delete(waiter);
                this.cancellers.delete(cancel);
                if (attempt > 1) {
                    this.quietUntil.set(command, lastSentAt + this.timeoutMs);
                }
                resolve(result);
            };
            const cancel = () => finish({ result: null, resultParam2: 0 });
            const sendOnce = () => {
                lastSentAt = Date.now();
                void sendFrame(attempt);
                attempt++;
                timer = setTimeout(onTimeout, this.timeoutMs);
            };
            const onTimeout = () => {
                // A command in progress has been accepted; resending it would start it again.
                if (!inProgress && attempt < this.attempts) {
                    sendOnce();
                } else {
                    finish({ result: null, resultParam2: 0 });
                }
            };
            const waiter = (frame: AnyMavlinkFrame) => {
                if (frame.name !== "COMMAND_ACK" || frame.fields.command !== command || !this.addressedToUs(frame)) {
                    return;
                }
                if (frame.fields.result === MAV_RESULT.IN_PROGRESS) {
                    inProgress = true;
                    clearTimeout(timer);
                    timer = setTimeout(onTimeout, this.progressTimeoutMs);
                    return;
                }
                finish({ result: frame.fields.result, resultParam2: frame.fields.result_param2 });
            };

            this.waiters.add(waiter);
            this.cancellers.add(cancel);
            sendOnce();
        });
    }

    /** An acknowledgement that names a recipient names us; older senders leave it 0. */
    private addressedToUs(frame: MavlinkFrame<"COMMAND_ACK">): boolean {
        const { target_system: system, target_component: component } = frame.fields;
        return (
            this.self === null ||
            ((system === 0 || system === this.self.sysid) && (component === 0 || component === this.self.compid))
        );
    }
}
