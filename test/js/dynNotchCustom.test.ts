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
    notchWidthHz,
    computeDynNotchLayout,
    computeStandardDynNotchLayout,
    dynNotchLayoutBlocksSave,
    targetLooptimeUs,
    DYN_NOTCH_GROUP_FLAGS,
    type DynNotchGroupLayout,
} from "../../src/js/dynNotchCustom";
import vectors from "./dynNotchCustom.vectors.json";
import standardVectors from "./dynNotchStandard.vectors.json";

// The vectors were printed by the firmware itself: dynNotchInit() + dynNotchGetInfo() built for the
// host (unit test build of the firmware PR), for 7 gyro rates x 3 PID denominators x 18 group
// settings (valid, overlapping, too many notches, min >= max, above Nyquist, narrow bands, single
// group, no group).
const toGroups = (g: number[][]) => g.map(([count, minHz, maxHz, q]) => ({ count, minHz, maxHz, q }));

describe("computeDynNotchLayout matches the firmware", () => {
    const active = vectors.filter((v) => v.active);
    const inactive = vectors.filter((v) => !v.active);

    it("has both active and inactive reference cases", () => {
        expect(active.length).toBeGreaterThan(100);
        expect(inactive.length).toBeGreaterThan(100);
    });

    it.each(active.map((v) => [`${v.sampleRateHz}/${v.pidDenom} ${JSON.stringify(v.groups)}`, v]))(
        "active layout %s",
        (_name, v) => {
            const l = computeDynNotchLayout({
                sampleRateHz: v.sampleRateHz,
                pidDenom: v.pidDenom,
                groups: toGroups(v.groups),
            });
            expect(l.active).toBe(true);
            expect(l.looprateHz).toBe(v.looprateHz);
            expect(l.count).toBe(v.count);
            expect(l.sampleCount).toBe(v.sampleCount);
            expect(l.resolutionHz).toBe(Math.fround(v.resolutionHz));
            expect(l.startBin).toBe(v.startBin);
            expect(l.endBin).toBe(v.endBin);
            expect(l.minHz).toBe(v.minHz);
            expect(l.maxHz).toBe(v.maxHz);
            v.out.forEach((ref, i) => {
                const g = l.groups[i];
                for (const [key, value] of Object.entries(ref)) {
                    expect(g[key as keyof DynNotchGroupLayout], `group ${i + 1} ${key}`).toBe(value);
                }
            });
        },
    );

    it.each(inactive.map((v) => [`${v.sampleRateHz}/${v.pidDenom} ${JSON.stringify(v.groups)}`, v]))(
        "inactive layout %s",
        (_name, v) => {
            const l = computeDynNotchLayout({
                sampleRateHz: v.sampleRateHz,
                pidDenom: v.pidDenom,
                groups: toGroups(v.groups),
            });
            expect(l.active).toBe(false);
            expect(l.looprateHz).toBe(v.looprateHz);
            if (!l.belowMinLoop) {
                v.out.forEach((ref, i) => {
                    expect(l.groups[i].flags).toBe(ref.flags);
                    expect(l.groups[i].count).toBe(ref.count);
                });
            }
        },
    );
});

describe("bench values (SKYSTARSF405, BMI270 3.2 kHz, dyn_notch_info)", () => {
    it("CUSTOM 3+4, 100-200 Q4 / 201-500 Q5", () => {
        const l = computeDynNotchLayout({
            sampleRateHz: 3200,
            pidDenom: 1,
            groups: toGroups([
                [3, 100, 200, 400],
                [4, 201, 500, 500],
            ]),
        });
        // dyn_notch_info: loop 3205Hz, resolution 14.84Hz/bin, sampleCount 3, bins 7-34
        // G1 bins 7-13, peaks 118.71-192.90Hz; G2 bins 14-34, peaks 207.74-489.67Hz
        expect(l.looprateHz).toBe(3205);
        expect(l.resolutionHz.toFixed(2)).toBe("14.84");
        expect([l.sampleCount, l.startBin, l.endBin]).toEqual([3, 7, 34]);
        expect([l.groups[0].firstBin, l.groups[0].lastBin]).toEqual([7, 13]);
        expect([l.groups[0].peakMinHz.toFixed(2), l.groups[0].peakMaxHz.toFixed(2)]).toEqual(["118.71", "192.90"]);
        expect([l.groups[1].firstBin, l.groups[1].lastBin]).toEqual([14, 34]);
        expect([l.groups[1].peakMinHz.toFixed(2), l.groups[1].peakMaxHz.toFixed(2)]).toEqual(["207.74", "489.67"]);
        expect(dynNotchLayoutBlocksSave(l)).toBe(false);
    });

    it("PID loop period as the firmware truncates it", () => {
        expect(targetLooptimeUs(3200, 1)).toBe(312);
        expect(targetLooptimeUs(8000, 1)).toBe(125);
        expect(targetLooptimeUs(6664, 2)).toBe(300);
    });
});

describe("coverage: what the notches can really follow", () => {
    // Edges printed by the firmware code on the PC (dynNotchGetInfo + single-tone runs): a tone 1.5 Hz
    // inside every edge that is not the band limit was tracked, 1.5 Hz outside was not.
    const cases: [number, number[][], number[][]][] = [
        [
            3200,
            [
                [2, 100, 200, 400],
                [2, 201, 500, 500],
            ],
            [
                [111.3, 200.0],
                [201.0, 497.1],
            ],
        ],
        [
            3200,
            [
                [2, 40, 200, 350],
                [2, 201, 500, 500],
            ],
            [
                [51.9, 200.0],
                [201.0, 497.1],
            ],
        ],
        [
            3200,
            [
                [2, 70, 200, 350],
                [2, 201, 500, 500],
            ],
            [
                [81.6, 200.0],
                [201.0, 497.1],
            ],
        ],
        [
            3200,
            [
                [2, 90, 200, 400],
                [2, 201, 450, 500],
            ],
            [
                [96.5, 200.0],
                [201.0, 437.7],
            ],
        ],
        [
            3200,
            [
                [2, 100, 150, 400],
                [2, 300, 500, 500],
            ],
            [
                [111.3, 150.0],
                [300.0, 497.1],
            ],
        ],
        [
            8000,
            [
                [2, 100, 200, 400],
                [2, 201, 500, 500],
            ],
            // 13.89 Hz bins since the firmware takes the loop rate from the integer looptime;
            // single tones on the firmware PR: 104.5-200 Hz and 201.5-466.5 Hz followed
            [
                [104.2, 200.0],
                [201.4, 465.3],
            ],
        ],
        [
            8000,
            [
                [3, 80, 250, 400],
                [3, 251, 700, 500],
            ],
            [
                [100.0, 250.0],
                [255.6, 700.0],
            ],
        ],
        // top SDFT bin (tones: group 2 followed up to 500 Hz and 748 Hz)
        [
            3200,
            [
                [1, 100, 200, 400],
                [1, 201, 534, 500],
            ],
            [
                [111.3, 200.0],
                [201.0, 497.1],
            ],
        ],
        [
            3200,
            [
                [1, 100, 200, 400],
                [1, 201, 800, 500],
            ],
            [
                [100.2, 200.0],
                [211.4, 745.6],
            ],
        ],
    ];
    it.each(cases.map((c) => [`${c[0]} ${JSON.stringify(c[1])}`, c]))("%s", (_name, [rate, groups, expected]) => {
        const l = computeDynNotchLayout({ sampleRateHz: rate, pidDenom: 1, groups: toGroups(groups) });
        expected.forEach(([lo, hi], i) => {
            expect(l.groups[i].coverageMinHz.toFixed(1)).toBe(lo.toFixed(1));
            expect(l.groups[i].coverageMaxHz.toFixed(1)).toBe(hi.toFixed(1));
        });
    });
});

describe("bin width step", () => {
    const layout = (rate: number, g2max: number) =>
        computeDynNotchLayout({
            sampleRateHz: rate,
            pidDenom: 1,
            groups: toGroups([
                [2, 100, 200, 400],
                [2, 201, g2max, 500],
            ]),
        });

    it("3.2 kHz: up to 534 Hz keeps 14.84 Hz bins, above goes to 22.26", () => {
        const l = layout(3200, 500);
        expect(l.binStepHz).toBe(534);
        expect(l.nextResolutionHz.toFixed(2)).toBe("22.26");
        expect(layout(3200, 534).resolutionHz).toBe(l.resolutionHz);
        expect(layout(3200, 535).resolutionHz.toFixed(2)).toBe("22.26");
    });

    it("8 kHz: the step matches the width really used just above it", () => {
        const l = layout(8000, 500);
        expect(layout(8000, l.binStepHz).resolutionHz).toBe(l.resolutionHz);
        expect(layout(8000, l.binStepHz + 1).resolutionHz).toBe(l.nextResolutionHz);
    });

    it("no step when the bins are already as wide as they get", () => {
        expect(layout(3200, 900).binStepHz).toBe(0);
    });
});

describe("STANDARD layout", () => {
    // Printed by the firmware (dynNotchGetInfo after the stock dynNotchInit path): 6 gyro rates x
    // 2 PID denominators x 6 min x 7 max.
    it.each(standardVectors.map((v) => [`${v.sampleRateHz}/${v.pidDenom} ${v.minHz}-${v.maxHz}`, v]))(
        "matches the firmware %s",
        (_name, v) => {
            const l = computeStandardDynNotchLayout({
                sampleRateHz: v.sampleRateHz,
                pidDenom: v.pidDenom,
                minHz: v.minHz,
                maxHz: v.maxHz,
                count: 3,
            });
            expect(l.looprateHz).toBe(v.looprateHz);
            expect(!l.belowMinLoop).toBe(Boolean(v.active));
            if (v.active) {
                expect([l.sampleCount, l.startBin, l.endBin, l.minHz, l.maxHz]).toEqual([
                    v.sampleCount,
                    v.startBin,
                    v.endBin,
                    v.infoMinHz,
                    v.infoMaxHz,
                ]);
                expect(l.resolutionHz).toBe(Math.fround(v.resolutionHz));
            }
        },
    );

    it("bench: 90-450 Hz at 3.2 kHz (dyn_notch_info: bins 6-30, peaks 103.87-430.32 Hz)", () => {
        const l = computeStandardDynNotchLayout({ sampleRateHz: 3200, pidDenom: 1, minHz: 90, maxHz: 450, count: 3 });
        expect([l.startBin, l.endBin, l.firstPeakBin, l.lastPeakBin]).toEqual([6, 30, 7, 29]);
        expect((l.firstPeakBin * l.resolutionHz).toFixed(2)).toBe("103.87");
        expect((l.lastPeakBin * l.resolutionHz).toFixed(2)).toBe("430.32");
    });

    // Real edges found with single tones on the STANDARD implementation, 1 Hz steps (lowest / highest
    // tone a notch followed): 90-450 -> 97-437, 100-600 -> 101-589, 300-1000 -> 333-958,
    // 8k 100-600 -> 102-583, 4k 100-500 -> 102-491, 100-534 -> 112-500, 150-800 -> 168-748,
    // 8k 100-570 -> 103-533 (the last three use the top SDFT bin: upper edge half a bin lower).
    it.each([
        [3200, 90, 450, 96.5, 437.7],
        [3200, 100, 600, 100.2, 589.8],
        [3200, 300, 1000, 333.9, 957.1],
        [8000, 100, 600, 101.9, 583.3],
        [4000, 100, 500, 104.2, 465.3], // firmware PR, 0.5 Hz steps: 104.5-466.5
        [3200, 100, 534, 111.3, 497.1],
        [3200, 150, 800, 166.9, 745.6],
        [8000, 100, 570, 103.2, 531.7],
    ])("coverage %i Hz %i-%i", (rate, minHz, maxHz, lo, hi) => {
        const l = computeStandardDynNotchLayout({ sampleRateHz: rate, pidDenom: 1, minHz, maxHz, count: 1 });
        expect(l.coverageMinHz.toFixed(1)).toBe(lo.toFixed(1));
        expect(l.coverageMaxHz.toFixed(1)).toBe(hi.toFixed(1));
    });

    it("off below a 2 kHz loop and with no notches", () => {
        expect(
            computeStandardDynNotchLayout({ sampleRateHz: 8000, pidDenom: 5, minHz: 100, maxHz: 600, count: 3 })
                .belowMinLoop,
        ).toBe(true);
        // exactly 2 kHz (500 us) is supported
        expect(
            computeStandardDynNotchLayout({ sampleRateHz: 8000, pidDenom: 4, minHz: 100, maxHz: 600, count: 3 })
                .belowMinLoop,
        ).toBe(false);
        expect(
            computeStandardDynNotchLayout({ sampleRateHz: 3200, pidDenom: 1, minHz: 100, maxHz: 600, count: 0 }).active,
        ).toBe(false);
    });
});

describe("dynNotchLayoutBlocksSave", () => {
    const at3k2 = (groups: number[][]) =>
        computeDynNotchLayout({ sampleRateHz: 3200, pidDenom: 1, groups: toGroups(groups) });

    it("blocks overlapping bands", () => {
        const l = at3k2([
            [2, 100, 200, 400],
            [2, 200, 500, 500],
        ]);
        expect(l.groups[1].flags & DYN_NOTCH_GROUP_FLAGS.OVERLAP).toBeTruthy();
        expect(dynNotchLayoutBlocksSave(l)).toBe(true);
    });

    it("blocks more than 7 notches", () => {
        expect(
            dynNotchLayoutBlocksSave(
                at3k2([
                    [4, 100, 200, 400],
                    [4, 201, 500, 500],
                ]),
            ),
        ).toBe(true);
    });

    it("blocks min >= max", () => {
        expect(
            dynNotchLayoutBlocksSave(
                at3k2([
                    [2, 300, 200, 400],
                    [0, 201, 500, 500],
                ]),
            ),
        ).toBe(true);
    });

    it("blocks a band with no bin where a peak can be detected", () => {
        // 100-110 Hz at 14.84 Hz/bin is bin 7 only, the first analysed bin, which has no lower neighbour
        const l = at3k2([
            [2, 100, 110, 400],
            [2, 201, 500, 500],
        ]);
        expect(l.groups[0].flags & DYN_NOTCH_GROUP_FLAGS.NO_BINS).toBeTruthy();
        expect(dynNotchLayoutBlocksSave(l)).toBe(true);
    });

    // NYQUIST cannot happen with the CLI limit of 1000 Hz: at a 2 kHz or faster loop Nyquist is >= 1000 Hz.

    it("blocks CUSTOM without any notch, allows a single group", () => {
        expect(
            dynNotchLayoutBlocksSave(
                at3k2([
                    [0, 100, 200, 400],
                    [0, 201, 500, 500],
                ]),
            ),
        ).toBe(true);
        expect(
            dynNotchLayoutBlocksSave(
                at3k2([
                    [0, 100, 200, 400],
                    [3, 201, 500, 500],
                ]),
            ),
        ).toBe(false);
    });

    it("only warns below a 2 kHz PID loop (off in STANDARD too)", () => {
        const l = computeDynNotchLayout({
            sampleRateHz: 8000,
            pidDenom: 5,
            groups: toGroups([
                [2, 100, 200, 400],
                [2, 201, 500, 500],
            ]),
        });
        expect(l.belowMinLoop).toBe(true);
        expect(dynNotchLayoutBlocksSave(l)).toBe(false);
    });
});

/** Steady-state gain of the firmware SVF notch (svfNotchUpdate / svfNotchApply) for a pure tone. */
function svfNotchGain(centerHz: number, q: number, dt: number, toneHz: number): number {
    const f = Math.tan(Math.PI * centerHz * dt);
    const Q = q / 100;
    const invDenom = 1 / (1 + f * (f + 1 / Q));
    const a1 = invDenom;
    const a2q = f * invDenom * (1 / Q);
    const fq = f * Q;
    let ic1q = 0;
    let ic2 = 0;
    let energy = 0;
    let n = 0;
    const samples = Math.round(4 / dt);
    for (let i = 0; i < samples; i++) {
        const x = Math.sin(2 * Math.PI * toneHz * i * dt);
        const v3 = x - ic2;
        const v1q = a1 * ic1q + a2q * v3;
        const v2 = ic2 + fq * v1q;
        ic1q = 2 * v1q - ic1q;
        ic2 = 2 * v2 - ic2;
        if (i >= samples / 2) {
            energy += (x - v1q) ** 2;
            n++;
        }
    }
    return Math.sqrt((2 * energy) / n);
}

describe("notchWidthHz", () => {
    it("matches the -3 dB points of the firmware SVF notch", () => {
        const cases = [
            { sampleRateHz: 3200, pidDenom: 1, centerHz: 100, q: 400 },
            { sampleRateHz: 3200, pidDenom: 1, centerHz: 200, q: 500 },
            { sampleRateHz: 3200, pidDenom: 1, centerHz: 500, q: 500 },
            { sampleRateHz: 3200, pidDenom: 1, centerHz: 800, q: 300 },
            { sampleRateHz: 8000, pidDenom: 1, centerHz: 450, q: 400 },
            { sampleRateHz: 8000, pidDenom: 2, centerHz: 150, q: 250 },
        ];
        for (const c of cases) {
            const width = notchWidthHz(c);
            if (!width) {
                throw new Error(`no width for ${JSON.stringify(c)}`);
            }
            const dt = targetLooptimeUs(c.sampleRateHz, c.pidDenom) * 1e-6;
            for (const edge of [width.lowHz, width.highHz]) {
                expect(svfNotchGain(c.centerHz, c.q, dt, edge)).toBeCloseTo(Math.SQRT1_2, 2);
            }
            expect(width.lowHz).toBeLessThan(c.centerHz);
            expect(width.highHz).toBeGreaterThan(c.centerHz);
        }
    });

    it("gives the values shown in the GUI for the bench groups", () => {
        const at = (centerHz: number, q: number, sampleRateHz = 3200) => {
            const w = notchWidthHz({ centerHz, q, sampleRateHz, pidDenom: 1 });
            return w ? [Math.round(w.lowHz), Math.round(w.highHz)] : null;
        };
        expect(at(100, 400)).toEqual([88, 113]);
        expect(at(200, 400)).toEqual([177, 226]);
        expect(at(200, 500)).toEqual([181, 220]);
        expect(at(500, 500)).toEqual([459, 543]);
        expect(at(500, 500, 8000)).toEqual([454, 551]);
    });

    it("returns null without a loop rate, a Q or a centre below Nyquist", () => {
        expect(notchWidthHz({ centerHz: 200, q: 500, sampleRateHz: 0, pidDenom: 1 })).toBeNull();
        expect(notchWidthHz({ centerHz: 200, q: 0, sampleRateHz: 3200, pidDenom: 1 })).toBeNull();
        expect(notchWidthHz({ centerHz: 1700, q: 500, sampleRateHz: 3200, pidDenom: 1 })).toBeNull();
    });
});
