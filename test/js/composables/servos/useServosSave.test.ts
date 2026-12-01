import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import MSP from "../../../../src/js/msp";
import MSPCodes from "../../../../src/js/msp/MSPCodes";
import { mspHelper } from "../../../../src/js/msp/MSPHelper";
import { MspCancelledError } from "../../../../src/js/msp/mspErrors";
import { useServosSave } from "../../../../src/composables/servos/useServosSave";
import { createPinia, setActivePinia } from "pinia";
import { useFlightControllerStore } from "../../../../src/stores/fc";

const saveToEeprom = vi.fn();

vi.mock("../../../../src/js/msp/MSPHelper", () => ({
    mspHelper: { sendServoConfigurations: vi.fn(), sendServoMixRules: vi.fn() },
}));
vi.mock("../../../../src/js/msp", () => ({ default: { promise: vi.fn() } }));
vi.mock("../../../../src/composables/useReboot", () => ({ useReboot: () => ({ saveToEeprom }) }));

function servoWithForward(indexOfChannelToForward: number) {
    return { min: 1000, max: 2000, middle: 1500, rate: 100, indexOfChannelToForward, reversedInputSources: 0 };
}

// Stands in for the MSP_SERVO_CONFIGURATIONS decoder: the reply replaces the store with what the FC holds.
function fcHolds(...forwards: number[]) {
    vi.mocked(MSP.promise).mockImplementation(async () => {
        useFlightControllerStore().servoConfig = forwards.map(servoWithForward);
        return undefined;
    });
}
vi.mock("../../../../src/js/gui_log", () => ({ gui_log: vi.fn() }));
vi.mock("../../../../src/js/localization", () => ({ i18n: { getMessage: (key: string) => key } }));

describe("useServosSave", () => {
    let marshal: ReturnType<typeof vi.fn<() => void>>;
    let markClean: ReturnType<typeof vi.fn<() => void>>;
    let order: string[];

    beforeEach(() => {
        // reset, not clear: a failure stubbed in one test must not leak into the next
        vi.resetAllMocks();
        setActivePinia(createPinia());
        order = [];
        marshal = vi.fn(() => {
            order.push("marshal");
        });
        markClean = vi.fn(() => {
            order.push("markClean");
        });
        vi.mocked(mspHelper.sendServoConfigurations).mockImplementation(async () => {
            order.push("send");
        });
        saveToEeprom.mockImplementation(async () => {
            order.push("eeprom");
        });
        vi.mocked(mspHelper.sendServoMixRules).mockImplementation(async () => {
            order.push("rules");
        });
    });

    describe("saveServoConfig", () => {
        it("marshals, sends, persists, then moves the baseline", async () => {
            await useServosSave(marshal, markClean).saveServoConfig();

            expect(order).toEqual(["marshal", "send", "eeprom", "markClean"]);
            expect(mspHelper.sendServoMixRules).not.toHaveBeenCalled();
        });

        it("writes the given mixer rules after the servo config, before EEPROM", async () => {
            const rules = [{ target: 2, input: 0, rate: 100, speed: 0, min: 0, max: 100, box: 0 }];
            await useServosSave(marshal, markClean).saveServoConfig(rules);

            expect(useFlightControllerStore().servoRules).toEqual(rules);
            expect(order).toEqual(["marshal", "send", "rules", "eeprom", "markClean"]);
        });

        it("waits for the send before writing EEPROM", async () => {
            let release!: () => void;
            vi.mocked(mspHelper.sendServoConfigurations).mockImplementation(
                () =>
                    new Promise<void>((resolve) => {
                        release = resolve;
                    }),
            );

            const saving = useServosSave(marshal, markClean).saveServoConfig();
            await flushPromises();
            expect(saveToEeprom).not.toHaveBeenCalled();

            release();
            await saving;
            expect(saveToEeprom).toHaveBeenCalledOnce();
        });

        it("leaves the baseline alone and skips EEPROM when the send fails", async () => {
            vi.mocked(mspHelper.sendServoConfigurations).mockRejectedValue(new Error("MSP timeout"));
            vi.spyOn(console, "error").mockImplementation(() => {});
            const { saveServoConfig, isSaving } = useServosSave(marshal, markClean);

            await saveServoConfig();

            expect(saveToEeprom).not.toHaveBeenCalled();
            expect(markClean).not.toHaveBeenCalled();
            expect(isSaving.value).toBe(false);
        });

        it("leaves the baseline alone when the EEPROM write fails", async () => {
            saveToEeprom.mockRejectedValueOnce(new Error("EEPROM"));
            vi.spyOn(console, "error").mockImplementation(() => {});

            await useServosSave(marshal, markClean).saveServoConfig();

            expect(markClean).not.toHaveBeenCalled();
        });
    });

    describe("updateServos", () => {
        it("marshals then sends, without persisting or moving the baseline", async () => {
            useServosSave(marshal, markClean).updateServos();
            await flushPromises();

            expect(order).toEqual(["marshal", "send"]);
            expect(saveToEeprom).not.toHaveBeenCalled();
            expect(markClean).not.toHaveBeenCalled();
        });

        it("logs a genuine send failure", async () => {
            const error = new Error("MSP timeout");
            vi.mocked(mspHelper.sendServoConfigurations).mockRejectedValue(error);
            const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

            useServosSave(marshal, markClean).updateServos();
            await flushPromises();

            expect(consoleError).toHaveBeenCalledExactlyOnceWith("Failed to update servo configuration", error);
        });

        describe("after a failed send", () => {
            let fcStore: ReturnType<typeof useFlightControllerStore>;
            let forward: number;

            beforeEach(() => {
                fcStore = useFlightControllerStore();
                fcStore.servoConfig = [servoWithForward(255), servoWithForward(255)];
                forward = 2;
                marshal.mockImplementation(() => {
                    fcStore.servoConfig.forEach((cfg) => {
                        cfg.indexOfChannelToForward = forward;
                    });
                });
                vi.spyOn(console, "error").mockImplementation(() => {});
            });

            const forwarding = () => fcStore.servoConfig.map((cfg) => cfg.indexOfChannelToForward);

            it("reads the config back from the FC, keeping servos that were sent before the failure", async () => {
                vi.mocked(mspHelper.sendServoConfigurations).mockRejectedValue(new Error("MSP timeout"));
                fcHolds(2, 255);

                useServosSave(marshal, markClean).updateServos();
                await flushPromises();

                expect(MSP.promise).toHaveBeenCalledExactlyOnceWith(MSPCodes.MSP_SERVO_CONFIGURATIONS);
                expect(forwarding()).toEqual([2, 255]);
            });

            it("lands on the FC's values when two previews fail, not on the first preview's", async () => {
                vi.mocked(mspHelper.sendServoConfigurations).mockRejectedValue(new Error("MSP timeout"));
                fcHolds(255, 255);

                const { updateServos } = useServosSave(marshal, markClean);
                updateServos();
                forward = 3;
                updateServos();
                await flushPromises();

                expect(MSP.promise).toHaveBeenCalledOnce();
                expect(forwarding()).toEqual([255, 255]);
            });

            it("leaves the store to a newer preview that got through", async () => {
                let rejectFirst!: (error: Error) => void;
                vi.mocked(mspHelper.sendServoConfigurations)
                    .mockImplementationOnce(() => new Promise<void>((_, reject) => (rejectFirst = reject)))
                    .mockResolvedValueOnce(undefined);

                const { updateServos } = useServosSave(marshal, markClean);
                updateServos();
                forward = 3;
                updateServos();
                rejectFirst(new Error("MSP timeout"));
                await flushPromises();

                expect(MSP.promise).not.toHaveBeenCalled();
                expect(forwarding()).toEqual([3, 3]);
            });

            it("puts the tab's values back when a newer preview is sent while the read is out", async () => {
                let answerRead!: () => void;
                vi.mocked(MSP.promise).mockImplementation(
                    () =>
                        new Promise((resolve) => {
                            answerRead = () => {
                                fcStore.servoConfig = [servoWithForward(255), servoWithForward(255)];
                                resolve(undefined);
                            };
                        }),
                );
                vi.mocked(mspHelper.sendServoConfigurations)
                    .mockRejectedValueOnce(new Error("MSP timeout"))
                    .mockResolvedValueOnce(undefined);

                const { updateServos } = useServosSave(marshal, markClean);
                updateServos();
                await flushPromises();
                forward = 3;
                updateServos();
                answerRead();
                await flushPromises();

                expect(forwarding()).toEqual([3, 3]);
            });

            it("reads the config back when a save fails, and still skips EEPROM", async () => {
                vi.mocked(mspHelper.sendServoConfigurations).mockRejectedValue(new Error("MSP timeout"));
                fcHolds(2, 255);

                await useServosSave(marshal, markClean).saveServoConfig();

                expect(forwarding()).toEqual([2, 255]);
                expect(saveToEeprom).not.toHaveBeenCalled();
                expect(markClean).not.toHaveBeenCalled();
            });
        });

        it("stays quiet when the send is cancelled by a queue clear", async () => {
            vi.mocked(mspHelper.sendServoConfigurations).mockRejectedValue(new MspCancelledError());
            const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

            useServosSave(marshal, markClean).updateServos();
            await flushPromises();

            expect(consoleError).not.toHaveBeenCalled();
        });
    });
});
