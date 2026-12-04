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

const HOUR = 3_600_000;

function localHour(time: number, timeZone: string) {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
    }).formatToParts(time);
    const part = (type: string) => parts.find((item) => item.type === type)?.value;
    return {
        label: `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:00`,
        minute: Number(part("minute")),
    };
}

/**
 * Locates `now` in hourly forecast times given as local `YYYY-MM-DDTHH:00` strings, as Open-Meteo returns them.
 * Returns the hour's index and the fraction of it elapsed, or null when `now` is outside the forecast.
 */
export function currentHourPosition(times: string[], now: number, timeZone: string) {
    const { label, minute } = localHour(now, timeZone);
    const matches = times.flatMap((time, i) => (time === label ? [i] : []));
    if (!matches.length) return null;
    // A daylight-saving fall-back repeats a local hour; if an hour ago had the same label, we're in the repeat.
    const inRepeat = matches.length > 1 && localHour(now - HOUR, timeZone).label === label;
    return { index: matches[inRepeat ? 1 : 0], fraction: minute / 60 };
}

/**
 * Which of `count` evenly spaced hourly ticks get a label, so that labels `labelWidth` px wide don't overlap
 * on an axis `axisWidth` px wide. The first and last ticks are always labelled.
 */
export function timeAxisMajorTicks(count: number, axisWidth: number, labelWidth: number): boolean[] {
    const last = count - 1;
    // The start and end labels are edge-aligned rather than centred, so a neighbour needs 1.5 label widths.
    const minGap = 1.5 * labelWidth + 8;
    const hourWidth = axisWidth / Math.max(1, last);
    const step = [1, 2, 3, 4, 6, 12].find((n) => n * hourWidth >= minGap) ?? last;
    return Array.from({ length: count }, (_, i) => i === last || (i % step === 0 && (last - i) * hourWidth >= minGap));
}

export type LabelAlign = "start" | "center" | "end";

/**
 * Places the cursor's time label and the "Now" label under their markers on an axis `axisWidth` px wide.
 * A label centres on its marker unless that would cross an axis edge, in which case it hangs inward from the
 * marker. `nowLowered` asks the "Now" label to drop a row when the two labels would touch.
 */
export function markerLabelLayout(
    axisWidth: number,
    cursor: { px: number; width: number },
    now: { px: number; width: number } | null,
) {
    const place = ({ px, width }: { px: number; width: number }) => {
        if (px < width / 2) return { align: "start" as LabelAlign, from: px, to: px + width };
        if (axisWidth - px < width / 2) return { align: "end" as LabelAlign, from: px - width, to: px };
        return { align: "center" as LabelAlign, from: px - width / 2, to: px + width / 2 };
    };
    const cursorSpan = place(cursor);
    if (!now) return { cursor: cursorSpan.align, now: null, nowLowered: false };
    const nowSpan = place(now);
    const gap = 6;
    return {
        cursor: cursorSpan.align,
        now: nowSpan.align,
        nowLowered: nowSpan.from < cursorSpan.to + gap && cursorSpan.from < nowSpan.to + gap,
    };
}
