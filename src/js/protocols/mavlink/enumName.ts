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

/**
 * The entry name for a value of a generated MAVLink enum, without the enum's own prefix where an entry
 * kept it (GPS_FIX_TYPE_3D_FIX becomes 3D_FIX), or the number when the enum has no such entry.
 */
export function mavlinkEnumName(entries: Readonly<Record<string, number>>, value: number, prefix = ""): string {
    const name = Object.keys(entries).find((key) => entries[key] === value);
    if (name === undefined) {
        return String(value);
    }
    return prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name;
}
