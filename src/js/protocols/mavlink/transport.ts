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

import type { SerialProtocol } from "../../serial";
import { isAndroid, isTauri } from "../../utils/checkCompatibility";
import CapacitorSerial from "../CapacitorSerial";
import CapacitorTcp from "../CapacitorTcp";
import TauriSerial from "../TauriSerial";
import TauriTcp from "../TauriTcp";
import WebSerial from "../WebSerial";
import Websocket from "../WebSocket";

/** Prefix of the native connection ids MAVLink transports use, next to MSP's "main". */
export const MAVLINK_LINK_ID = "mavlink";

let linksCreated = 0;

const WEBSOCKET_URL = /^wss?:\/\//i;
const TCP_URL = /^tcp:\/\//i;

export type MavlinkTransportKind = "serial" | "tcp" | "websocket";

/**
 * Which kind of transport a MAVLink target needs: ws:// and wss:// a WebSocket, tcp:// a raw socket,
 * anything else a serial port path.
 */
export function mavlinkTransportKind(path: string): MavlinkTransportKind {
    if (WEBSOCKET_URL.test(path)) {
        return "websocket";
    }
    return TCP_URL.test(path) ? "tcp" : "serial";
}

/**
 * Creates a transport of its own for the MAVLink link, so it runs beside the MSP connection in
 * `serial.ts` instead of replacing it. The native backends keep the two apart by link id.
 * @throws when the platform has no transport for the target (raw TCP in a browser).
 */
export function createMavlinkTransport(path: string): SerialProtocol {
    const kind = mavlinkTransportKind(path);
    if (kind === "websocket") {
        return new Websocket();
    }
    // Each transport gets a native link of its own: the backends close a link by name, so an attempt that
    // is given up on and closed late must not reach the socket of the attempt that replaced it. The
    // backends keep a small entry per name for the session.
    // The MSP transport already watches for devices; a second watcher would only duplicate it.
    const options = { link: `${MAVLINK_LINK_ID}-${++linksCreated}`, monitorDevices: false };
    if (kind === "tcp") {
        if (isAndroid()) {
            return new CapacitorTcp(options);
        }
        if (isTauri()) {
            return new TauriTcp(options);
        }
        throw new Error("A browser can't open a raw TCP socket; use a ws:// bridge or the desktop app");
    }
    if (isAndroid()) {
        return new CapacitorSerial(options);
    }
    // Web Serial and the Tauri serial plugin open ports by path, and each instance keeps its own port.
    const serialOptions = { monitorDevices: false };
    return isTauri() ? new TauriSerial(serialOptions) : new WebSerial(serialOptions);
}
