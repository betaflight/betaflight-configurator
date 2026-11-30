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
 * Dynamic notch layout, CUSTOM mode (notch groups).
 *
 * The firmware's `dyn_notch_mode = STANDARD | CUSTOM` splits the notches into two groups, each with
 * its own count, band and Q (`dyn_notch_g1_*`, `dyn_notch_g2_*`). The app reads and writes them by
 * name (see stores/dynNotchCustom.ts).
 *
 * `computeDynNotchLayout()` repeats, step by step and in 32-bit float, what the firmware does in
 * dynNotchInit() (src/main/flight/dyn_notch_filter.c), so the tab can show which frequencies each
 * group can really detect and which settings the firmware would change at start-up.
 * test/js/dynNotchCustom.test.ts checks it against values printed by the firmware code.
 */

export const DYN_NOTCH_COUNT_MAX = 7;
export const DYN_NOTCH_GROUP_COUNT = 2;
export const DYN_NOTCH_UPDATE_MIN_HZ = 2000;
const SDFT_SAMPLE_SIZE = 72;
const SDFT_BIN_COUNT = SDFT_SAMPLE_SIZE / 2;
const NO_GROUP = 0xff;

/** Same bits as DYN_NOTCH_GROUP_* in dyn_notch_filter.h: why a group is off or reduced at start-up. */
export const DYN_NOTCH_GROUP_FLAGS = Object.freeze({
    ZERO_COUNT: 1 << 0,
    MIN_GE_MAX: 1 << 1,
    OVERLAP: 1 << 2,
    TOTAL: 1 << 3,
    NYQUIST: 1 << 4,
    NO_BINS: 1 << 5,
});

/** Settings that make the firmware change a group at start-up: the tab does not save them. */
export const DYN_NOTCH_BLOCKING_FLAGS =
    DYN_NOTCH_GROUP_FLAGS.MIN_GE_MAX |
    DYN_NOTCH_GROUP_FLAGS.OVERLAP |
    DYN_NOTCH_GROUP_FLAGS.TOTAL |
    DYN_NOTCH_GROUP_FLAGS.NYQUIST |
    DYN_NOTCH_GROUP_FLAGS.NO_BINS;

/** CLI ranges (src/main/cli/settings.c). */
export const DYN_NOTCH_GROUP_LIMITS = Object.freeze({
    count: { min: 0, max: DYN_NOTCH_COUNT_MAX },
    hz: { min: 20, max: 1000 },
    q: { min: 1, max: 1000 },
});

export const DYN_NOTCH_MODES = Object.freeze(["STANDARD", "CUSTOM"]);

/** CLI names, in the order the tab reads them. */
export const DYN_NOTCH_SETTING_NAMES = Object.freeze([
    "dyn_notch_mode",
    "dyn_notch_g1_count",
    "dyn_notch_g1_min_hz",
    "dyn_notch_g1_max_hz",
    "dyn_notch_g1_q",
    "dyn_notch_g2_count",
    "dyn_notch_g2_min_hz",
    "dyn_notch_g2_max_hz",
    "dyn_notch_g2_q",
]);

export interface DynNotchGroupInput {
    count: number;
    minHz: number;
    maxHz: number;
    q: number;
}

export interface DynNotchCoverage {
    coverageMinHz: number;
    coverageMaxHz: number;
}

export interface DynNotchGroupLayout extends DynNotchCoverage {
    flags: number;
    configuredCount: number;
    count: number;
    firstSlot: number;
    minHz: number;
    maxHz: number;
    q: number;
    firstBin: number;
    lastBin: number;
    firstPeakBin: number;
    lastPeakBin: number;
    peakMinHz: number;
    peakMaxHz: number;
}

interface DynNotchBinStep {
    binStepHz: number;
    nextResolutionHz: number;
}

interface DynNotchLayoutBase extends DynNotchBinStep {
    looprateHz: number;
    belowMinLoop: boolean;
    active: boolean;
    count: number;
    sampleCount: number;
    resolutionHz: number;
    startBin: number;
    endBin: number;
    minHz: number;
    maxHz: number;
}

export interface DynNotchStandardLayout extends DynNotchLayoutBase, DynNotchCoverage {
    firstPeakBin: number;
    lastPeakBin: number;
}

export interface DynNotchLayout extends DynNotchLayoutBase {
    groups: DynNotchGroupLayout[];
}

const f32 = Math.fround;

/** C lrintf() with the default rounding mode: halves go to the even neighbour. */
function lrintf(x: number): number {
    const floor = Math.floor(x);
    const diff = x - floor;
    if (diff > 0.5) {
        return floor + 1;
    }
    if (diff < 0.5) {
        return floor;
    }
    return floor % 2 === 0 ? floor : floor + 1;
}

/**
 * PID loop period as the firmware computes it (gyroSetTargetLooptime(), uint32 µs).
 * @param sampleRateHz gyro sample rate (MSP_BOARD_INFO)
 * @param pidDenom pid_process_denom (MSP_ADVANCED_CONFIG)
 */
export function targetLooptimeUs(sampleRateHz: number, pidDenom: number): number {
    if (!sampleRateHz || !pidDenom) {
        return 0;
    }
    return Math.trunc(f32(f32(pidDenom * 1e6) / sampleRateHz));
}

/** dynNotchUpdateRateSupported(): the dynamic notch needs a PID loop of at least 2 kHz. */
function dynNotchUpdateRateSupported(sampleRateHz: number, pidDenom: number): boolean {
    const looptime = targetLooptimeUs(sampleRateHz, pidDenom);
    return looptime !== 0 && looptime <= Math.trunc(1e6 / DYN_NOTCH_UPDATE_MIN_HZ);
}

function distanceToBand(hz: number, g: { minHz: number; maxHz: number }): number {
    if (hz < g.minHz) {
        return f32(g.minHz - hz);
    }
    if (hz > g.maxHz) {
        return f32(hz - g.maxHz);
    }
    return 0;
}

/** dynNotchInit(): looprateHz = 1e6f / looptimeUs, from the integer looptime. */
function loopRate(sampleRateHz: number, pidDenom: number): { looprateHz: number; nyquistHz: number } {
    const looptime = targetLooptimeUs(sampleRateHz, pidDenom);
    const looprateHz = looptime ? f32(1e6 / looptime) : 0;
    return { looprateHz, nyquistHz: f32(looprateHz / 2) };
}

/**
 * Frequencies the notches can really follow, for peaks searched in bins firstPeakBin..lastPeakBin.
 * The notch centre is interpolated between the peak bin and its neighbours, so the edges sit half a
 * bin beyond the first and last bin, then the band limits apply. Exception: when the last searched
 * bin is the second-to-last SDFT bin, the bin above it (next to the SDFT Nyquist frequency) collects
 * the energy of a tone above the bin centre, and that bin is never searched: the upper edge is half a
 * bin below. Checked with single tones on the firmware code (stock and custom, 3.2/4/8 kHz): the real
 * edges were within ~1 Hz of these values, the exception case 1.5-3 Hz above (on the safe side).
 */
function coverageHz(
    firstPeakBin: number,
    lastPeakBin: number,
    resolutionHz: number,
    bandMinHz: number,
    bandMaxHz: number,
): DynNotchCoverage {
    const lowHz = f32((firstPeakBin - 0.5) * resolutionHz);
    const highHz =
        lastPeakBin >= SDFT_BIN_COUNT - 2
            ? f32((lastPeakBin - 0.5) * resolutionHz)
            : f32((lastPeakBin + 0.5) * resolutionHz);
    return { coverageMinHz: Math.max(bandMinHz, lowHz), coverageMaxHz: Math.min(bandMaxHz, highHz) };
}

/**
 * Edges of a dynamic notch at its -3 dB points (about 71% of the signal, half the power) for a notch
 * centred on centerHz. The firmware notch is a TPT state-variable filter (svfNotchUpdate()) with
 * g = tan(pi * f * dt): its response is the analogue notch with the frequency axis warped by tan(), so
 * the edges are the analogue ones (product = centre^2, difference = centre / Q) in the warped domain.
 * At high frequency and low loop rate this makes the notch narrower than centre / Q would say
 * (500 Hz, Q 5 at 3.2 kHz: 459-543 Hz instead of 452-552 Hz).
 * @param p.centerHz notch centre
 * @param p.q Q x 100, as in the CLI (500 = Q 5)
 * @param p.sampleRateHz gyro sample rate
 * @param p.pidDenom pid_process_denom
 */
export function notchWidthHz({
    centerHz,
    q,
    sampleRateHz,
    pidDenom,
}: {
    centerHz: number;
    q: number;
    sampleRateHz: number;
    pidDenom: number;
}): { lowHz: number; highHz: number } | null {
    const looptime = targetLooptimeUs(sampleRateHz, pidDenom);
    if (!looptime || !(q > 0) || !(centerHz > 0)) {
        return null;
    }
    const dt = looptime * 1e-6;
    const k = Math.PI * dt;
    if (centerHz * dt >= 0.5) {
        return null;
    }
    const g = Math.tan(k * centerHz);
    const halfWidth = g / (q / 100) / 2;
    const r = Math.sqrt(g * g + halfWidth * halfWidth);
    return { lowHz: Math.atan(r - halfWidth) / k, highHz: Math.atan(r + halfWidth) / k };
}

/** Highest max (whole Hz) that keeps the current bin width, and the width just above it. */
function binStep(looprateHz: number, nyquistHz: number, sampleCount: number): DynNotchBinStep {
    if (sampleCount <= 1) {
        return { binStepHz: 0, nextResolutionHz: 0 };
    }
    let binStepHz = Math.floor(nyquistHz / sampleCount) + 1;
    while (binStepHz > 1 && Math.trunc(Math.max(1, f32(nyquistHz / binStepHz))) < sampleCount) {
        binStepHz--;
    }
    return { binStepHz, nextResolutionHz: f32(f32(looprateHz / (sampleCount - 1)) / SDFT_SAMPLE_SIZE) };
}

/**
 * What dynNotchInit() sets up in STANDARD mode (one band for all notches), so it also describes
 * a firmware without CUSTOM mode.
 */
export function computeStandardDynNotchLayout({
    sampleRateHz,
    pidDenom,
    minHz,
    maxHz,
    count,
}: {
    sampleRateHz: number;
    pidDenom: number;
    minHz: number;
    maxHz: number;
    count: number;
}): DynNotchStandardLayout {
    const { looprateHz, nyquistHz } = loopRate(sampleRateHz, pidDenom);
    const out: DynNotchStandardLayout = {
        looprateHz: lrintf(looprateHz),
        belowMinLoop: !dynNotchUpdateRateSupported(sampleRateHz, pidDenom),
        active: false,
        count,
        sampleCount: 0,
        resolutionHz: 0,
        startBin: 0,
        endBin: 0,
        minHz: 0,
        maxHz: 0,
        firstPeakBin: 0,
        lastPeakBin: 0,
        coverageMinHz: 0,
        coverageMaxHz: 0,
        binStepHz: 0,
        nextResolutionHz: 0,
    };
    if (out.belowMinLoop) {
        return out;
    }
    const bandMinHz = minHz;
    const bandMaxHz = Math.min(Math.max(minHz, maxHz), nyquistHz);
    const sampleCount = Math.trunc(Math.max(1, f32(nyquistHz / bandMaxHz)));
    const resolutionHz = f32(f32(looprateHz / sampleCount) / SDFT_SAMPLE_SIZE);
    const startBin = Math.max(1, lrintf(f32(bandMinHz / resolutionHz)));
    const endBin = Math.min(SDFT_BIN_COUNT - 1, lrintf(f32(bandMaxHz / resolutionHz)));
    Object.assign(out, {
        sampleCount,
        resolutionHz,
        startBin,
        endBin,
        minHz: lrintf(bandMinHz),
        maxHz: lrintf(bandMaxHz),
        ...binStep(looprateHz, nyquistHz, sampleCount),
    });
    // peaks are searched in startBin + 1 .. endBin - 1 (a local maximum needs both neighbours)
    if (count > 0 && endBin - startBin >= 2) {
        out.active = true;
        out.firstPeakBin = startBin + 1;
        out.lastPeakBin = endBin - 1;
        Object.assign(out, coverageHz(out.firstPeakBin, out.lastPeakBin, resolutionHz, bandMinHz, bandMaxHz));
    }
    return out;
}

/**
 * What dynNotchInit() would set up in CUSTOM mode.
 */
export function computeDynNotchLayout({
    sampleRateHz,
    pidDenom,
    groups,
}: {
    sampleRateHz: number;
    pidDenom: number;
    groups: DynNotchGroupInput[];
}): DynNotchLayout {
    const { looprateHz, nyquistHz } = loopRate(sampleRateHz, pidDenom);

    const out: DynNotchLayout = {
        looprateHz: lrintf(looprateHz),
        active: false,
        belowMinLoop: false,
        count: 0,
        sampleCount: 0,
        resolutionHz: 0,
        startBin: 0,
        endBin: 0,
        minHz: 0,
        maxHz: 0,
        binStepHz: 0,
        nextResolutionHz: 0,
        groups: groups.map((c) => ({
            flags: 0,
            configuredCount: c.count,
            count: 0,
            firstSlot: 0,
            minHz: 0,
            maxHz: 0,
            q: c.q,
            firstBin: 0,
            lastBin: 0,
            firstPeakBin: 0,
            lastPeakBin: 0,
            peakMinHz: 0,
            peakMaxHz: 0,
            coverageMinHz: 0,
            coverageMaxHz: 0,
        })),
    };

    // as STANDARD: no dynamic notch below a 2 kHz PID loop
    if (!dynNotchUpdateRateSupported(sampleRateHz, pidDenom)) {
        out.belowMinLoop = true;
        return out;
    }

    // 1. runtime checks, in firmware order
    const g = out.groups;
    let total = 0;
    for (let i = 0; i < g.length; i++) {
        const c = groups[i];
        g[i].count = c.count;
        g[i].minHz = c.minHz;
        g[i].maxHz = c.maxHz;

        if (g[i].count === 0) {
            g[i].flags |= DYN_NOTCH_GROUP_FLAGS.ZERO_COUNT;
            continue;
        }
        if (g[i].minHz >= g[i].maxHz) {
            g[i].flags |= DYN_NOTCH_GROUP_FLAGS.MIN_GE_MAX;
            g[i].count = 0;
            continue;
        }
        if (g[i].maxHz > nyquistHz) {
            g[i].flags |= DYN_NOTCH_GROUP_FLAGS.NYQUIST;
            g[i].maxHz = Math.trunc(nyquistHz); // uint16_t field
            if (g[i].minHz >= g[i].maxHz) {
                g[i].count = 0;
                continue;
            }
        }
        if (i > 0 && g[i - 1].count > 0 && g[i].minHz <= g[i - 1].maxHz) {
            g[i].flags |= DYN_NOTCH_GROUP_FLAGS.OVERLAP;
            g[i].count = 0;
            continue;
        }
        if (total + g[i].count > DYN_NOTCH_COUNT_MAX) {
            g[i].flags |= DYN_NOTCH_GROUP_FLAGS.TOTAL;
            g[i].count = DYN_NOTCH_COUNT_MAX - total;
            if (g[i].count === 0) {
                continue;
            }
        }
        total += g[i].count;
    }

    // 2. SDFT over the union of the active bands, then bins to groups; a band without a usable
    //    bin is switched off and the layout is redone without it
    let unionMin = 0;
    let unionMax = 0;
    let sampleCount = 0;
    let resolutionHz = 0;
    let startBin = 0;
    let endBin = 0;
    const binGroup: number[] = new Array<number>(SDFT_BIN_COUNT);

    for (let attempt = 0; attempt <= g.length; attempt++) {
        let any = false;
        for (const grp of g) {
            if (grp.count === 0) {
                continue;
            }
            unionMin = any ? Math.min(unionMin, grp.minHz) : grp.minHz;
            unionMax = any ? Math.max(unionMax, grp.maxHz) : grp.maxHz;
            any = true;
        }
        if (!any) {
            return out; // no dynamic notch at all
        }

        sampleCount = Math.trunc(Math.max(1, f32(nyquistHz / unionMax)));
        const sdftSampleRateHz = f32(looprateHz / sampleCount);
        resolutionHz = f32(sdftSampleRateHz / SDFT_SAMPLE_SIZE);
        startBin = Math.max(1, lrintf(f32(unionMin / resolutionHz)));
        endBin = Math.min(SDFT_BIN_COUNT - 1, lrintf(f32(unionMax / resolutionHz)));

        binGroup.fill(NO_GROUP);
        g.forEach((grp, i) => {
            if (grp.count === 0) {
                return;
            }
            const first = Math.max(1, lrintf(f32(grp.minHz / resolutionHz)));
            const last = Math.min(SDFT_BIN_COUNT - 1, lrintf(f32(grp.maxHz / resolutionHz)));
            for (let bin = first; bin <= last; bin++) {
                if (binGroup[bin] === NO_GROUP) {
                    binGroup[bin] = i;
                } else {
                    // contested bin: to the group whose band contains (or is nearest to) the bin centre
                    const centreHz = f32(bin * resolutionHz);
                    if (distanceToBand(centreHz, grp) < distanceToBand(centreHz, g[binGroup[bin]])) {
                        binGroup[bin] = i;
                    }
                }
            }
        });

        let ok = true;
        g.forEach((grp, i) => {
            if (grp.count === 0) {
                return;
            }
            grp.firstBin = grp.lastBin = grp.firstPeakBin = grp.lastPeakBin = 0;
            for (let bin = 1; bin < SDFT_BIN_COUNT; bin++) {
                if (binGroup[bin] !== i) {
                    continue;
                }
                if (grp.firstBin === 0) {
                    grp.firstBin = bin;
                }
                grp.lastBin = bin;
                // a local maximum needs both neighbours: bins startBin + 1 .. endBin - 1 only
                if (bin > startBin && bin < endBin) {
                    if (grp.firstPeakBin === 0) {
                        grp.firstPeakBin = bin;
                    }
                    grp.lastPeakBin = bin;
                }
            }
            if (grp.firstPeakBin === 0) {
                grp.count = 0;
                grp.flags |= DYN_NOTCH_GROUP_FLAGS.NO_BINS;
                ok = false;
            }
        });
        if (ok) {
            break;
        }
    }

    // 3. notch slots, contiguous per group
    let slot = 0;
    for (const grp of g) {
        grp.firstSlot = slot;
        slot += grp.count;
        if (grp.count > 0) {
            grp.peakMinHz = f32(grp.firstPeakBin * resolutionHz);
            grp.peakMaxHz = f32(grp.lastPeakBin * resolutionHz);
            Object.assign(grp, coverageHz(grp.firstPeakBin, grp.lastPeakBin, resolutionHz, grp.minHz, grp.maxHz));
        }
    }

    Object.assign(out, {
        active: slot > 0,
        ...binStep(looprateHz, nyquistHz, sampleCount),
        count: slot,
        sampleCount,
        resolutionHz,
        startBin,
        endBin,
        minHz: lrintf(unionMin),
        maxHz: lrintf(unionMax),
    });
    return out;
}

/** True when the firmware would change a group at start-up, or CUSTOM has no notch at all. */
export function dynNotchLayoutBlocksSave(layout: DynNotchLayout): boolean {
    if (layout.belowMinLoop) {
        return false; // the dynamic notch is off below 2 kHz in STANDARD too: warn only
    }
    if (!layout.active) {
        return true;
    }
    return layout.groups.some((grp) => (grp.flags & DYN_NOTCH_BLOCKING_FLAGS) !== 0);
}
