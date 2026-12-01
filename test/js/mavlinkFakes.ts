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

import { vi } from "vitest";

import {
    encodeFrame,
    MavlinkParser,
    type AnyMavlinkFrame,
    type MavlinkFrame,
    type MavlinkMessageInput,
    type MavlinkMessageName,
} from "../../src/js/protocols/mavlink/codec";
import {
    MAV_AUTOPILOT,
    MAV_CMD,
    MAV_MISSION_RESULT,
    MAV_PARAM_ERROR,
    MAV_RESULT,
    MAV_STATE,
    MAV_TYPE,
    MAVLINK_MESSAGES,
} from "../../src/js/protocols/mavlink/definitions";
import { decodeParamValue, encodeParamValue } from "../../src/js/protocols/mavlink/params";
import type { MissionItem as MissionItemFields } from "../../src/js/protocols/mavlink/missionItems";

/** A transport double that behaves like the real ones: "connect" with detail false on failure, "receive" chunks. */
export class FakeTransport extends EventTarget {
    connected = false;
    failOpen = false;
    /** Resolve connect() first and dispatch "connect" only when open() is called, as a WebSocket does. */
    openLater = false;
    sent: Uint8Array[] = [];

    connect = vi.fn((_path: string, _options?: unknown): Promise<boolean | void> => {
        if (this.openLater) {
            return Promise.resolve(undefined);
        }
        if (this.failOpen) {
            this.dispatchEvent(new CustomEvent("connect", { detail: false }));
            return Promise.resolve(false);
        }
        this.open();
        return Promise.resolve(true);
    });

    open(): void {
        this.connected = true;
        this.dispatchEvent(new CustomEvent("connect", { detail: { connectionId: "fake" } }));
    }

    disconnect = vi.fn((): Promise<boolean> => {
        this.connected = false;
        // The real transports announce their own disconnect too.
        this.dispatchEvent(new CustomEvent("disconnect", { detail: true }));
        return Promise.resolve(true);
    });

    dispose = vi.fn((): Promise<void> => Promise.resolve());

    send = vi.fn((data: Uint8Array): Promise<{ bytesSent: number }> => {
        this.sent.push(data);
        return Promise.resolve({ bytesSent: data.length });
    });

    getDevices = vi.fn((): Promise<unknown[]> => Promise.resolve([]));

    getConnectedDevice(): unknown {
        return null;
    }

    receive(data: Uint8Array): void {
        this.dispatchEvent(new CustomEvent("receive", { detail: data }));
    }

    /** The peer went away. */
    drop(): void {
        this.connected = false;
        this.dispatchEvent(new CustomEvent("disconnect", { detail: false }));
    }
}

/** A frame as the flight controller (system 1, component 1) sends it. */
export function vehicleFrame<N extends MavlinkMessageName>(
    name: N,
    input: MavlinkMessageInput<N>,
    header: { sysid?: number; compid?: number; seq?: number } = {},
): Uint8Array {
    return encodeFrame(name, input, { sysid: header.sysid ?? 1, compid: header.compid ?? 1, seq: header.seq ?? 0 });
}

export function vehicleHeartbeat(
    header: { sysid?: number; compid?: number; seq?: number } = {},
    autopilot: number = MAV_AUTOPILOT.BETAFLIGHT,
    baseMode = 0x51,
): Uint8Array {
    return vehicleFrame(
        "HEARTBEAT",
        { type: MAV_TYPE.QUADROTOR, autopilot, base_mode: baseMode, custom_mode: 7, system_status: MAV_STATE.STANDBY },
        header,
    );
}

export interface VehicleParam {
    id: string;
    type: number;
    value: number;
    min: number;
    max: number;
}

/**
 * Answers like the firmware's telemetry/mavlink_param.c: PARAM_VALUE for list and read, PARAM_ERROR then
 * PARAM_VALUE for a refused set, and PREFLIGHT_STORAGE refused while armed. Every frame crosses the wire
 * codec in both directions.
 */
export class FakeVehicle {
    armed = false;
    saved = 0;
    /** Indices whose PARAM_VALUE is lost the first time the list streams. */
    dropOnList = new Set<number>();
    /** Lose the PARAM_VALUE echo that follows a refused PARAM_SET. */
    loseEchoAfterError = false;
    /** Requests the vehicle never answers, by message name, counted down per request. */
    ignore: Partial<Record<MavlinkMessageName, number>> = {};
    received: AnyMavlinkFrame[] = [];
    private readonly fromGcs = new MavlinkParser();
    private seq = 0;
    /** Where the vehicle's replies go, as wire bytes. */
    deliver: (bytes: Uint8Array) => void = () => undefined;

    constructor(readonly params: VehicleParam[]) {}

    /** A sender for a MavlinkParamClient used without a link. */
    readonly sender = {
        send: <N extends MavlinkMessageName>(name: N, input: MavlinkMessageInput<N>): Promise<boolean> => {
            this.accept(encodeFrame(name, input, { sysid: 255, compid: 190, seq: 0 }));
            return Promise.resolve(true);
        },
    };

    /** Flight modes served as AVAILABLE_MODES, as the firmware's bfMavModeDescriptors. */
    modes: { name: string; standardMode: number; properties: number }[] = [];
    modesSeq = 2;
    /** Mode indices (1-based) lost the first time the whole list is sent. */
    dropModes = new Set<number>();
    /** Answers to COMMAND_LONG by command id: one MAV_RESULT, or several sent in turn (IN_PROGRESS first). */
    commandResults = new Map<number, number | number[]>();

    /** The stored mission, as items the vehicle reads back. */
    mission: MissionItemFields[] = [];
    /**
     * True models firmware with the mission round-trip fix: it keeps DO_CHANGE_SPEED items and NAV_WAYPOINT's
     * pass radius, and gives each plan an id. False models older firmware: it refuses speed items as
     * unsupported, reads every waypoint back with a pass radius of 0, and has no ids.
     */
    missionRoundTrip = true;
    /** Refuses uploads and clears, as the firmware does while it flies the mission. */
    flyingMission = false;
    /** MISSION_ITEM_INT seqs lost the first time they are sent. */
    dropMissionItems = new Set<number>();
    private incoming: MissionItemFields[] = [];
    private incomingCount = 0;

    missionId(): number {
        if (!this.missionRoundTrip || this.mission.length === 0) {
            return 0;
        }
        let hash = 17;
        for (const it of this.mission) {
            hash = (hash * 31 + it.command + Math.round(it.x) + Math.round(it.y) + Math.round(it.z * 100)) >>> 0;
        }
        return hash || 1;
    }

    private missionAck(type: number, opaqueId = 0): void {
        this.reply("MISSION_ACK", {
            target_system: 255,
            target_component: 190,
            type,
            mission_type: 0,
            opaque_id: opaqueId,
        });
    }

    private requestItem(seq: number): void {
        this.reply("MISSION_REQUEST_INT", { target_system: 255, target_component: 190, seq, mission_type: 0 });
    }

    /** The mission protocol, as telemetry/mavlink_mission.c runs it. Returns false for other messages. */
    private handleMission(frame: AnyMavlinkFrame): boolean {
        switch (frame.name) {
            case "MISSION_REQUEST_LIST":
                this.reply("MISSION_COUNT", {
                    target_system: 255,
                    target_component: 190,
                    count: this.mission.length,
                    mission_type: 0,
                    opaque_id: this.missionId(),
                });
                return true;
            case "MISSION_REQUEST_INT": {
                const seq = frame.fields.seq;
                const it = this.mission[seq];
                if (this.dropMissionItems.delete(seq) || !it) {
                    return true;
                }
                this.reply("MISSION_ITEM_INT", {
                    target_system: 255,
                    target_component: 190,
                    seq,
                    current: 0,
                    autocontinue: 1,
                    mission_type: 0,
                    ...it,
                    param3: !this.missionRoundTrip && it.command === MAV_CMD.NAV_WAYPOINT ? 0 : it.param3,
                });
                return true;
            }
            case "MISSION_COUNT":
                if (this.flyingMission) {
                    this.missionAck(MAV_MISSION_RESULT.MAV_MISSION_DENIED);
                    return true;
                }
                this.incoming = [];
                this.incomingCount = frame.fields.count;
                if (this.incomingCount === 0) {
                    this.mission = [];
                    this.missionAck(MAV_MISSION_RESULT.MAV_MISSION_ACCEPTED, this.missionId());
                } else {
                    this.requestItem(0);
                }
                return true;
            case "MISSION_ITEM_INT": {
                const { seq, command, frame: itemFrame, param1, param2, param3, param4, x, y, z } = frame.fields;
                if (seq !== this.incoming.length) {
                    return true;
                }
                if (!this.missionRoundTrip && command === MAV_CMD.DO_CHANGE_SPEED) {
                    this.missionAck(MAV_MISSION_RESULT.MAV_MISSION_UNSUPPORTED);
                    return true;
                }
                this.incoming.push({ command, frame: itemFrame, param1, param2, param3, param4, x, y, z });
                if (this.incoming.length < this.incomingCount) {
                    this.requestItem(this.incoming.length);
                } else {
                    this.mission = this.incoming;
                    this.missionAck(MAV_MISSION_RESULT.MAV_MISSION_ACCEPTED, this.missionId());
                }
                return true;
            }
            case "MISSION_CLEAR_ALL":
                if (this.flyingMission) {
                    this.missionAck(MAV_MISSION_RESULT.MAV_MISSION_DENIED);
                } else {
                    this.mission = [];
                    this.missionAck(MAV_MISSION_RESULT.MAV_MISSION_ACCEPTED);
                }
                return true;
            default:
                return false;
        }
    }

    /** Handles REQUEST_MESSAGE for AVAILABLE_MODES and the commands in commandResults. */
    private handleCommand(frame: MavlinkFrame<"COMMAND_LONG">): boolean {
        const { command, param1, param2 } = frame.fields;
        if (command === MAV_CMD.REQUEST_MESSAGE && param1 === MAVLINK_MESSAGES.AVAILABLE_MODES.id) {
            this.ack(command, MAV_RESULT.ACCEPTED);
            const indices = param2 === 0 ? this.modes.map((_, i) => i + 1) : [param2];
            for (const index of indices) {
                if (param2 === 0 && this.dropModes.delete(index)) {
                    continue;
                }
                const mode = this.modes[index - 1];
                this.reply("AVAILABLE_MODES", {
                    number_modes: this.modes.length,
                    mode_index: index,
                    standard_mode: mode.standardMode,
                    custom_mode: index - 1,
                    properties: mode.properties,
                    mode_name: mode.name,
                    seq: this.modesSeq,
                });
            }
            return true;
        }
        if (!this.commandResults.has(command)) {
            return false;
        }
        for (const result of this.resultsFor(command)) {
            this.ack(command, result);
        }
        return true;
    }

    ack(command: number, result: number): void {
        this.reply("COMMAND_ACK", { command, result, target_system: 255, target_component: 190 });
    }

    /** Takes bytes the ground station sent. */
    accept(bytes: Uint8Array): void {
        for (const frame of this.fromGcs.push(bytes)) {
            this.received.push(frame);
            if ((this.ignore[frame.name] ?? 0) > 0) {
                this.ignore[frame.name]!--;
                continue;
            }
            queueMicrotask(() => this.handle(frame));
        }
    }

    reply<N extends MavlinkMessageName>(name: N, input: MavlinkMessageInput<N>): void {
        this.deliver(encodeFrame(name, input, { sysid: 1, compid: 1, seq: this.seq++ & 0xff }));
    }

    private sendValue(index: number): void {
        const p = this.params[index];
        this.reply("PARAM_VALUE", {
            param_id: p.id,
            param_value: encodeParamValue(p.type, p.value),
            param_type: p.type,
            param_count: this.params.length,
            param_index: index,
        });
    }

    private handle(frame: AnyMavlinkFrame): void {
        if (this.handleMission(frame)) {
            return;
        }
        switch (frame.name) {
            case "PARAM_REQUEST_LIST":
                return this.onParamRequestList();
            case "PARAM_REQUEST_READ":
                return this.onParamRequestRead(frame);
            case "PARAM_SET":
                return this.onParamSet(frame);
            case "COMMAND_INT":
                return this.onCommandInt(frame);
            case "COMMAND_LONG":
                return this.onCommandLong(frame);
            default:
        }
    }

    private onParamRequestList(): void {
        this.params.forEach((_, i) => {
            if (!this.dropOnList.delete(i)) {
                this.sendValue(i);
            }
        });
    }

    /** By index when it is set, as the firmware does, else by id; -1 when there is no such parameter. */
    private paramIndex(index: number, id: string): number {
        if (index < 0) {
            return this.params.findIndex((p) => p.id === id);
        }
        return index < this.params.length ? index : -1;
    }

    private onParamRequestRead(frame: MavlinkFrame<"PARAM_REQUEST_READ">): void {
        const { param_index: index, param_id: id } = frame.fields;
        const found = this.paramIndex(index, id);
        if (found < 0) {
            this.reply("PARAM_ERROR", {
                target_system: 255,
                target_component: 190,
                param_id: id,
                param_index: index,
                error: MAV_PARAM_ERROR.DOES_NOT_EXIST,
            });
        } else {
            this.sendValue(found);
        }
    }

    private onParamSet(frame: MavlinkFrame<"PARAM_SET">): void {
        const index = this.params.findIndex((p) => p.id === frame.fields.param_id);
        const p = this.params[index];
        const bits = new DataView(frame.payload.buffer).getUint32(0, true);
        const value = decodeParamValue(frame.fields.param_type, bits);
        const refused = value < p.min || value > p.max;
        if (refused) {
            this.reply("PARAM_ERROR", {
                target_system: 255,
                target_component: 190,
                param_id: p.id,
                param_index: index,
                error: MAV_PARAM_ERROR.VALUE_OUT_OF_RANGE,
            });
        } else {
            p.value = value;
        }
        if (!(this.loseEchoAfterError && refused)) {
            this.sendValue(index);
        }
    }

    /** The answers set for a command in commandResults, in the order they are sent. */
    private resultsFor(command: number): number[] {
        const results = this.commandResults.get(command);
        if (results === undefined) {
            return [];
        }
        return Array.isArray(results) ? results : [results];
    }

    private onCommandInt(frame: MavlinkFrame<"COMMAND_INT">): void {
        for (const result of this.resultsFor(frame.fields.command)) {
            this.ack(frame.fields.command, result);
        }
    }

    private onCommandLong(frame: MavlinkFrame<"COMMAND_LONG">): void {
        if (this.handleCommand(frame)) {
            return;
        }
        if (frame.fields.command === MAV_CMD.PREFLIGHT_STORAGE) {
            if (!this.armed && frame.fields.param1 === 1) {
                this.saved++;
            }
            this.reply("COMMAND_ACK", {
                command: MAV_CMD.PREFLIGHT_STORAGE,
                result: this.armed ? MAV_RESULT.TEMPORARILY_REJECTED : MAV_RESULT.ACCEPTED,
                target_system: 255,
                target_component: 190,
            });
        }
    }
}
