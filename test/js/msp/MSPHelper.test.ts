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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import semver from "semver";
import MspHelper from "../../../src/js/msp/MSPHelper";
import MSPCodes, { MSP2TextType } from "../../../src/js/msp/MSPCodes";
import { createPinia, setActivePinia } from "pinia";
import { useFlightControllerStore } from "../../../src/stores/fc";
import { API_VERSION_1_47 } from "../../../src/js/data_storage";
import { MspBuffer, MspDataView } from "../../../src/js/msp/mspBytes";
import MSP, { type MspRequest, type MspResponse } from "../../../src/js/msp";

describe("MspHelper", () => {
    let fcStore: ReturnType<typeof useFlightControllerStore>;
    const mspHelper = new MspHelper();
    beforeEach(() => {
        // A fresh Pinia per test: the store starts from its initial state, and MspHelper resolves
        // the active Pinia on every handler call.
        setActivePinia(createPinia());
        fcStore = useFlightControllerStore();
    });
    describe("process_data", () => {
        const servoMixFrame = (bytes: number[]) => ({
            code: MSPCodes.MSP_SERVO_MIX_RULES,
            dataView: new MspDataView(new Uint8Array(bytes.map((v) => v & 0xff)).buffer),
            crcError: false,
            unsupported: 0,
            callbacks: [],
        });
        it("handles MSP_SERVO_MIX_RULES with a valid payload", () => {
            // Rate is signed (-50 round-trips); min/max are unsigned 0..100.
            mspHelper.process_data(servoMixFrame([3, 0, 100, 5, 0, 100, 0, 4, 0, -50, 0, 20, 80, 1]));

            expect(fcStore.servoRulesParseOk).toBe(true);
            expect(fcStore.servoRules).toEqual([
                { target: 3, input: 0, rate: 100, speed: 5, min: 0, max: 100, box: 0 },
                { target: 4, input: 0, rate: -50, speed: 0, min: 20, max: 80, box: 1 },
            ]);
        });
        it("reads MSP_SERVO_MIX_RULES min/max as unsigned bytes", () => {
            // A stored 156 (a -100 written without validation) must read as
            // 156, so it shows up as out of range instead of a valid -100.
            mspHelper.process_data(servoMixFrame([3, 0, 100, 0, 156, 100, 0]));

            expect(fcStore.servoRules[0].min).toBe(156);
        });
        it("handles an empty MSP_SERVO_MIX_RULES payload as zero rules", () => {
            mspHelper.process_data(servoMixFrame([]));

            expect(fcStore.servoRules).toEqual([]);
            expect(fcStore.servoRulesParseOk).toBe(true);
        });
        it("flags a malformed MSP_SERVO_MIX_RULES payload so Save can't wipe the FC rules", () => {
            mspHelper.process_data(servoMixFrame([1, 2, 3, 4, 5, 6, 7, 8, 9]));

            expect(fcStore.servoRules).toEqual([]);
            expect(fcStore.servoRulesParseOk).toBe(false);
        });
        it("refuses to process data with crc-error", () => {
            let callbackCalled = false;

            const callbackFunction = (item: MspResponse | null) => {
                callbackCalled = true;
                expect(item!["crcError"]).toEqual(true);
                expect(item!["command"]).toEqual(MSPCodes.MSP_BOARD_INFO);
                expect(item!["length"]).toEqual(0);
            };

            mspHelper.process_data({
                code: MSPCodes.MSP_BOARD_INFO,
                dataView: new MspDataView(new Uint8Array([]).buffer),
                crcError: true,
                unsupported: 0,
                callbacks: [
                    // A legacy (non-errorAware) request; process_data reads only code and callback here.
                    {
                        callback: callbackFunction,
                        code: MSPCodes.MSP_BOARD_INFO,
                    } as Partial<MspRequest> as MspRequest,
                ],
            });

            expect(callbackCalled).toEqual(true);
        });
        it("handles MSP_API_VERSION correctly", () => {
            const randomValues = crypto.getRandomValues(new Uint8Array(3));
            const [mspProtocolVersion, apiVersionMajor, apiVersionMinor] = randomValues;
            mspHelper.process_data({
                code: MSPCodes.MSP_API_VERSION,
                dataView: new MspDataView(randomValues.buffer),
                crcError: false,
                unsupported: 0,
                callbacks: [],
            });

            expect(fcStore.config.mspProtocolVersion).toEqual(mspProtocolVersion);
            expect(fcStore.config.apiVersion).toEqual(`${apiVersionMajor}.${apiVersionMinor}.0`);
        });
        it("keeps a valid default apiVersion when MSP_API_VERSION payload is empty (MSP corruption)", () => {
            // An empty/truncated payload makes readU8() return null, which would
            // otherwise build the unparseable "null.null.0" and make every downstream
            // semver comparison throw "Invalid Version".
            mspHelper.process_data({
                code: MSPCodes.MSP_API_VERSION,
                dataView: new MspDataView(new Uint8Array([]).buffer),
                crcError: false,
                unsupported: 0,
                callbacks: [],
            });

            expect(fcStore.config.apiVersion).not.toContain("null");
            expect(fcStore.config.apiVersion).toEqual("0.0.0"); // unchanged default
            expect(semver.valid(fcStore.config.apiVersion)).not.toBeNull();
        });
        it("keeps a valid default apiVersion when MSP_API_VERSION payload is truncated (MSP corruption)", () => {
            // Only the protocol-version byte present, major/minor missing -> "X.null.null".
            mspHelper.process_data({
                code: MSPCodes.MSP_API_VERSION,
                dataView: new MspDataView(new Uint8Array([42]).buffer),
                crcError: false,
                unsupported: 0,
                callbacks: [],
            });

            expect(fcStore.config.apiVersion).not.toContain("null");
            expect(fcStore.config.apiVersion).toEqual("0.0.0");
            expect(semver.valid(fcStore.config.apiVersion)).not.toBeNull();
        });
        it("does not let a corrupt MSP_API_VERSION throw in a downstream semver comparison", () => {
            mspHelper.process_data({
                code: MSPCodes.MSP_API_VERSION,
                dataView: new MspDataView(new Uint8Array([]).buffer),
                crcError: false,
                unsupported: 0,
                callbacks: [],
            });

            // Mirrors the guard in serial_backend.js after the MSP_API_VERSION callback.
            expect(() => semver.gte(fcStore.config.apiVersion, API_VERSION_1_47)).not.toThrow();
        });
        it("handles MSP_PIDNAMES correctly", () => {
            const pidNamesCount = 1 + crypto.getRandomValues(new Uint8Array(1))[0];
            const expectedNames = Array.from({ length: pidNamesCount }).map((_) => generateRandomString());

            const lowLevelData = new MspBuffer();
            appendStringToArray(lowLevelData, `${expectedNames.join(";")};`);

            mspHelper.process_data({
                code: MSPCodes.MSP_PIDNAMES,
                dataView: new MspDataView(new Uint8Array(lowLevelData).buffer),
                crcError: false,
                unsupported: 0,
                callbacks: [],
            });

            expect(fcStore.pidNames).toEqual(expectedNames);
        });
        it("handles MSP_MOTOR correctly", () => {
            const motorCount = crypto.getRandomValues(new Uint8Array(1))[0] % 8;
            const motorBytes = crypto.getRandomValues(new Uint16Array(motorCount));

            mspHelper.process_data({
                code: MSPCodes.MSP_MOTOR,
                dataView: new MspDataView(new Uint16Array(motorBytes).buffer),
                crcError: false,
                unsupported: 0,
                callbacks: [],
            });
            expect(new Uint16Array(fcStore.motorData).slice(0, motorCount)).toEqual(motorBytes);
            expect(fcStore.motorData.slice(motorCount, 8)).toContain(undefined);
        });
        it("handles a negative MSP_BATTERY_STATE amperage", () => {
            // The firmware sends the current as a signed 16-bit value in 0.01 A steps.
            const payload = new DataView(new ArrayBuffer(11));
            payload.setUint8(0, 4); // cell count
            payload.setUint16(1, 1500, true); // capacity, mAh
            payload.setUint8(3, 168); // legacy voltage, 0.1 V
            payload.setUint16(4, 0, true); // mAh drawn
            payload.setInt16(6, -2, true); // amperage, 0.01 A
            payload.setUint8(8, 0); // battery state
            payload.setUint16(9, 1680, true); // voltage, 0.01 V

            mspHelper.process_data({
                code: MSPCodes.MSP_BATTERY_STATE,
                dataView: new MspDataView(payload.buffer),
                crcError: false,
                unsupported: 0,
                callbacks: [],
            });

            expect(fcStore.batteryState.amperage).toEqual(-0.02);
        });
        it("handles MSP_BOARD_INFO correctly for API version", () => {
            fcStore.config.apiVersion = API_VERSION_1_47;
            const infoBuffer = new MspBuffer();

            const boardIdentifier = appendStringToArray(infoBuffer, generateRandomString(4)); // set board-identifier

            infoBuffer.push16(0xdead); // set board version
            infoBuffer.push8(0x12); // set board type
            infoBuffer.push8(0x32); // set target capabilities

            const targetName = appendStringToArray(infoBuffer, generateRandomString(), true); // set target name
            const boardName = appendStringToArray(infoBuffer, generateRandomString(), true); // set board name
            const manufacturerId = appendStringToArray(infoBuffer, generateRandomString(), true); // set board name
            const signature = crypto.getRandomValues(new Uint8Array(32));

            signature.forEach((element) => infoBuffer.push8(element));
            infoBuffer.push8(0xfa); // mcu type id
            infoBuffer.push8(0xbb); // configuration state
            infoBuffer.push16(0xbaab); // sample rate
            infoBuffer.push32(0xdeadbeef); // configuration problems

            mspHelper.process_data({
                code: MSPCodes.MSP_BOARD_INFO,
                dataView: new MspDataView(new Uint8Array(infoBuffer).buffer),
                crcError: false,
                unsupported: 0,
                callbacks: [],
            });

            expect(fcStore.config.boardIdentifier).toEqual(boardIdentifier);
            expect(fcStore.config.boardVersion).toEqual(0xdead);
            expect(fcStore.config.boardType).toEqual(0x12);
            expect(fcStore.config.targetCapabilities).toEqual(0x32);
            expect(fcStore.config.targetName).toEqual(targetName);
            expect(fcStore.config.boardName).toEqual(boardName);
            expect(fcStore.config.manufacturerId).toEqual(manufacturerId);
            expect(new Uint8Array(fcStore.config.signature)).toEqual(signature);
            expect(fcStore.config.mcuTypeId).toEqual(0xfa);

            expect(fcStore.config.configurationState).toEqual(0xbb);
            expect(fcStore.config.sampleRateHz).toEqual(0xbaab);
            expect(fcStore.config.configurationProblems).toEqual(0xdeadbeef);
        });
        it("handles MSP_ATTITUDE_QUATERNION correctly", () => {
            // Encode known quaternion values as int16 (value * 32767)
            const qw = 0.7071;
            const qx = 0;
            const qy = -0.7071;
            const qz = 0;

            const buffer = new ArrayBuffer(8);
            const view = new MspDataView(buffer);
            view.setInt16(0, Math.round(qw * 32767), true);
            view.setInt16(2, Math.round(qx * 32767), true);
            view.setInt16(4, Math.round(qy * 32767), true);
            view.setInt16(6, Math.round(qz * 32767), true);

            mspHelper.process_data({
                code: MSPCodes.MSP_ATTITUDE_QUATERNION,
                dataView: new MspDataView(buffer),
                crcError: false,
                unsupported: 0,
                callbacks: [],
            });

            const q = fcStore.sensorData.quaternion!;
            expect(q).not.toBeNull();
            expect(q.w).toBeCloseTo(qw, 3);
            expect(q.x).toBeCloseTo(qx, 3);
            expect(q.y).toBeCloseTo(qy, 3);
            expect(q.z).toBeCloseTo(qz, 3);
        });
        it("handles MSP_ATTITUDE_QUATERNION with extreme values", () => {
            // Mixed extreme values: w=1.0, x=-1.0, y=0.0, z≈0.5
            const buffer = new ArrayBuffer(8);
            const view = new MspDataView(buffer);
            view.setInt16(0, 32767, true); // w = 32767/32767 = 1.0
            view.setInt16(2, -32767, true); // x = -32767/32767 = -1.0
            view.setInt16(4, 0, true); // y = 0/32767 = 0.0
            view.setInt16(6, 16384, true); // z = 16384/32767 ~= 0.5

            mspHelper.process_data({
                code: MSPCodes.MSP_ATTITUDE_QUATERNION,
                dataView: new MspDataView(buffer),
                crcError: false,
                unsupported: 0,
                callbacks: [],
            });

            const q = fcStore.sensorData.quaternion!;
            expect(q.w).toBeCloseTo(1, 3);
            expect(q.x).toBeCloseTo(-1, 3);
            expect(q.y).toBeCloseTo(0, 3);
            expect(q.z).toBeCloseTo(16384 / 32767, 3);
        });
    });

    describe("sendServoMixRules", () => {
        const reply = (unsupported: number) => ({
            command: MSPCodes.MSP_SET_SERVO_MIX_RULE,
            data: new MspDataView(new ArrayBuffer(0)),
            length: 0,
            crcError: false,
            unsupported,
        });

        afterEach(() => {
            vi.restoreAllMocks();
        });

        it("stops at the first rule the flight controller rejects", async () => {
            const promise = vi
                .spyOn(MSP, "promise")
                .mockResolvedValueOnce(reply(0))
                .mockResolvedValueOnce(reply(1))
                .mockResolvedValue(reply(0));

            await expect(mspHelper.sendServoMixRules()).rejects.toThrow("rule 2");
            expect(promise).toHaveBeenCalledTimes(2);
        });
    });

    describe("sendServoConfigurations", () => {
        afterEach(() => {
            vi.restoreAllMocks();
        });

        it("builds every payload from the config as it was when the send started", async () => {
            const servo = (indexOfChannelToForward: number) => ({
                min: 1000,
                max: 2000,
                middle: 1500,
                rate: 100,
                indexOfChannelToForward,
                reversedInputSources: 0,
            });
            fcStore.servoConfig = [servo(2), servo(2)];
            const sentForwarding: number[] = [];
            vi.spyOn(MSP, "promise").mockImplementation(async (_code, data) => {
                // payload: index, min16, max16, middle16, rate, then the forwarded channel at byte 8
                sentForwarding.push((data as MspBuffer)[8]);
                // a read-back reply landing between servos replaces the store
                fcStore.servoConfig = [servo(255), servo(255)];
                return undefined;
            });

            await mspHelper.sendServoConfigurations();

            expect(sentForwarding).toEqual([2, 2]);
        });
    });

    describe("simplified filter calculate replies", () => {
        // Reply layout: U8 mode, U8 multiplier, U16 lpf1, U16 lpf2, U16 dyn min, U16 dyn max, 2x U32 reserved.
        function calculateReply(code: number, mode: number, multiplier: number, cutoffs: number[]) {
            const buffer = new MspBuffer();
            buffer.push8(mode).push8(multiplier);
            cutoffs.forEach((hz) => buffer.push16(hz));
            buffer.push32(0).push32(0);
            mspHelper.process_data({
                code,
                dataView: new MspDataView(new Uint8Array(buffer).buffer),
                crcError: false,
                unsupported: 0,
                callbacks: [],
            });
        }

        const cases = [
            {
                name: "gyro",
                code: MSPCodes.MSP_CALCULATE_SIMPLIFIED_GYRO,
                mode: "slider_gyro_filter",
                multiplier: "slider_gyro_filter_multiplier",
                fields: ["gyro_lowpass_hz", "gyro_lowpass2_hz", "gyro_lowpass_dyn_min_hz", "gyro_lowpass_dyn_max_hz"],
            },
            {
                name: "D-term",
                code: MSPCodes.MSP_CALCULATE_SIMPLIFIED_DTERM,
                mode: "slider_dterm_filter",
                multiplier: "slider_dterm_filter_multiplier",
                fields: [
                    "dterm_lowpass_hz",
                    "dterm_lowpass2_hz",
                    "dterm_lowpass_dyn_min_hz",
                    "dterm_lowpass_dyn_max_hz",
                ],
            },
        ] as const;

        const cutoffs = (fields: readonly (keyof typeof fcStore.filterConfig)[]) =>
            fields.map((field) => fcStore.filterConfig[field]);

        it.each(cases)("applies the $name cutoffs while the slider is on", ({ code, mode, multiplier, fields }) => {
            fcStore.tuningSliders[mode] = 1;
            fcStore.tuningSliders[multiplier] = 130;

            calculateReply(code, 1, 130, [0, 250, 200, 500]);

            expect(cutoffs(fields)).toEqual([0, 250, 200, 500]);
        });

        it.each(cases)(
            "keeps the $name slider off and the cutoffs manual when the reply lands after switching off",
            ({ code, mode, multiplier, fields }) => {
                fcStore.tuningSliders[mode] = 0;
                fcStore.tuningSliders[multiplier] = 130;
                fields.forEach((field, i) => (fcStore.filterConfig[field] = [150, 0, 0, 0][i]));

                // Echo of the request sent while the slider was still on.
                calculateReply(code, 1, 130, [0, 250, 200, 500]);

                expect(fcStore.tuningSliders[mode]).toBe(0);
                expect(cutoffs(fields)).toEqual([150, 0, 0, 0]);
            },
        );

        it.each(cases)(
            "does not overwrite the current $name multiplier with an older echo",
            ({ code, mode, multiplier }) => {
                fcStore.tuningSliders[mode] = 1;
                fcStore.tuningSliders[multiplier] = 140;

                calculateReply(code, 1, 120, [0, 250, 200, 500]);

                expect(fcStore.tuningSliders[multiplier]).toBe(140);
            },
        );
    });

    describe("MSP2 text types", () => {
        /*
         * These tests pin the type byte that goes on the wire and the fcStore.config field each type
         * lands in. MSPHelper is TypeScript now, so a stale MSP2TextType member no longer
         * compiles, but a case wired to the wrong member or the wrong field still would.
         */
        function buildTextPayload(textType: number, text: string) {
            const buffer = new MspBuffer();
            buffer.push8(textType);
            buffer.push8(text.length);
            appendStringToArray(buffer, text);
            return buffer;
        }

        function readBuffer(buffer: number[]) {
            const view = new MspDataView(new Uint8Array(buffer).buffer);
            view.offset = 0;
            return view;
        }

        beforeEach(() => {
            // Non-zero indices so the profile-indexed types cannot pass by hitting slot 0.
            fcStore.config.profile = 2;
            fcStore.config.rateProfile = 1;
            fcStore.config.batteryProfile = 1;
        });

        it.each([
            ["PILOT_NAME", MSP2TextType.PILOT_NAME, () => fcStore.config.pilotName],
            ["CRAFT_NAME", MSP2TextType.CRAFT_NAME, () => fcStore.config.craftName],
            [
                "PID_PROFILE_NAME",
                MSP2TextType.PID_PROFILE_NAME,
                () => fcStore.config.pidProfileNames[fcStore.config.profile],
            ],
            [
                "RATE_PROFILE_NAME",
                MSP2TextType.RATE_PROFILE_NAME,
                () => fcStore.config.rateProfileNames[fcStore.config.rateProfile],
            ],
            ["BUILDKEY", MSP2TextType.BUILDKEY, () => fcStore.config.buildKey],
            [
                "BATTERY_PROFILE_NAME",
                MSP2TextType.BATTERY_PROFILE_NAME,
                () => fcStore.config.batteryProfileNames[fcStore.config.batteryProfile],
            ],
        ])("decodes MSP2_GET_TEXT %s into its fcStore.config field", (name, textType, read) => {
            const text = `text-${name}`;

            mspHelper.process_data({
                code: MSPCodes.MSP2_GET_TEXT,
                dataView: new MspDataView(new Uint8Array(buildTextPayload(textType, text)).buffer),
                crcError: false,
                unsupported: 0,
                callbacks: [],
            });

            expect(read()).toEqual(text);
        });

        it("ignores a text type the configurator does not handle", () => {
            // RELEASENAME exists in the firmware header but has no case here yet.
            mspHelper.process_data({
                code: MSPCodes.MSP2_GET_TEXT,
                dataView: new MspDataView(new Uint8Array(buildTextPayload(MSP2TextType.RELEASENAME, "4.6.0")).buffer),
                crcError: false,
                unsupported: 0,
                callbacks: [],
            });

            expect(fcStore.config.pilotName).toEqual("");
            expect(fcStore.config.craftName).toEqual("");
            expect(fcStore.config.buildKey).toEqual("");
        });

        it.each([
            ["PILOT_NAME", MSP2TextType.PILOT_NAME],
            ["CRAFT_NAME", MSP2TextType.CRAFT_NAME],
            ["PID_PROFILE_NAME", MSP2TextType.PID_PROFILE_NAME],
            ["RATE_PROFILE_NAME", MSP2TextType.RATE_PROFILE_NAME],
            ["BUILDKEY", MSP2TextType.BUILDKEY],
            ["BATTERY_PROFILE_NAME", MSP2TextType.BATTERY_PROFILE_NAME],
        ])("crunches MSP2_GET_TEXT %s to the bare type byte", (name, textType) => {
            expect(mspHelper.crunch(MSPCodes.MSP2_GET_TEXT, textType)).toEqual([textType]);
        });

        it.each([
            ["PILOT_NAME", MSP2TextType.PILOT_NAME, 16, (value: string) => (fcStore.config.pilotName = value)],
            ["CRAFT_NAME", MSP2TextType.CRAFT_NAME, 16, (value: string) => (fcStore.config.craftName = value)],
            [
                "PID_PROFILE_NAME",
                MSP2TextType.PID_PROFILE_NAME,
                8,
                (value: string) => (fcStore.config.pidProfileNames[fcStore.config.profile] = value),
            ],
            [
                "RATE_PROFILE_NAME",
                MSP2TextType.RATE_PROFILE_NAME,
                8,
                (value: string) => (fcStore.config.rateProfileNames[fcStore.config.rateProfile] = value),
            ],
            [
                "BATTERY_PROFILE_NAME",
                MSP2TextType.BATTERY_PROFILE_NAME,
                8,
                (value: string) => (fcStore.config.batteryProfileNames[fcStore.config.batteryProfile] = value),
            ],
        ])(
            "crunches MSP2_SET_TEXT %s and truncates to the firmware field width",
            (name, textType, maxLength, write) => {
                const value = "0123456789abcdefghij"; // longer than every field width
                write(value);

                const view = readBuffer(mspHelper.crunch(MSPCodes.MSP2_SET_TEXT, textType));

                expect(view.readU8()).toEqual(textType);
                expect(mspHelper.getText(view)).toEqual(value.slice(0, maxLength));
            },
        );

        it("round-trips a craft name shorter than the field width", () => {
            fcStore.config.craftName = "Twig";

            const view = readBuffer(mspHelper.crunch(MSPCodes.MSP2_SET_TEXT, MSP2TextType.CRAFT_NAME));

            expect(view.readU8()).toEqual(MSP2TextType.CRAFT_NAME);
            expect(mspHelper.getText(view)).toEqual("Twig");
        });

        it("emits no payload for a text type MSP2_SET_TEXT cannot serialize", () => {
            expect(mspHelper.crunch(MSPCodes.MSP2_SET_TEXT, MSP2TextType.BUILDKEY)).toEqual([]);
        });
    });
});

/**
 * Appends given string to an array. If required, it will append length of the string by length.
 * @param destination array to which we append given string (and length if required)
 * @param source string to append to an array
 * @param prefixWithLength should we prefix the string by its length in the array
 * @returns {*} string that was requested to be inserted to the array
 */
function appendStringToArray(destination: MspBuffer, source: string, prefixWithLength = false) {
    const size = source.length;

    if (prefixWithLength) {
        destination.push8(source.length);
    }

    for (let i = 0; i < size; i++) {
        destination.push8(source.charCodeAt(i));
    }

    return source;
}

/**
 * Generates a random string of required length. If required length is -1, it will generate a random string of a random length.
 * @param length required random string length. If lower than 0, it will generate a string of random length.
 * @returns {string} random string (composed of letters [A-Za-z0-9])
 */
function generateRandomString(length = -1) {
    let result = "";
    const characters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    const charactersLength = characters.length;

    if (length < 0) {
        length = crypto.getRandomValues(new Uint8Array(1))[0];
    }

    const signature = crypto.getRandomValues(new Uint8Array(length));
    for (let i = 0; i < length; i++) {
        result += characters.charAt(signature[i] % charactersLength);
    }

    return result;
}
