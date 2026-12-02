import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, shallowMount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import ServosTab from "../../src/components/tabs/ServosTab.vue";
import { useFlightControllerStore } from "../../src/stores/fc";
import * as timers from "../../src/js/timers";
import MSP from "../../src/js/msp";
import MSPCodes from "../../src/js/msp/MSPCodes";
import { mspHelper } from "../../src/js/msp/MSPHelper";
import { MIXER_IDS } from "../../src/js/utils/servoMixerModel";

vi.mock("../../src/js/timers", () => ({
    addInterval: vi.fn(),
    removeInterval: vi.fn(),
    addTimeout: vi.fn(),
    removeTimeout: vi.fn(),
}));
vi.mock("../../src/js/msp", () => ({ default: { promise: vi.fn(), send_message: vi.fn() } }));
vi.mock("../../src/js/msp/MSPHelper", () => ({ mspHelper: { sendServoConfigurations: vi.fn() } }));
vi.mock("../../src/composables/useReboot", () => ({ useReboot: () => ({ saveToEeprom: vi.fn() }) }));
vi.mock("../../src/js/localization", () => ({ i18n: { getMessage: (key: string) => key } }));
vi.mock("i18next-vue", () => ({
    useTranslation: () => ({
        t: (key: string, params?: object) => (params ? `${key} ${JSON.stringify(params)}` : key),
    }),
}));
vi.mock("../../src/js/gui_log", () => ({ gui_log: vi.fn() }));

const SERVO = { min: 1000, middle: 1500, max: 2000, rate: 100, indexOfChannelToForward: 255, reversedInputSources: 0 };

/** The `<script setup>` bindings the tests drive; script setup exposes nothing to the type of `vm`. */
interface ServosVm {
    servoData: number[];
    servoConfigs: { min: number; middle: number; max: number; rate: number; indexOfChannelToForward: number }[];
    configHasChanged: boolean;
    liveMode: boolean;
    servoMixBoxItems: { value: number; label: string }[];
    saveServoConfig: () => Promise<void>;
    onServoChange: () => void;
}

function mountTab() {
    return shallowMount(ServosTab, {
        global: {
            renderStubDefaultSlot: true,
            mocks: { $t: (key: string) => key },
        },
    });
}

let fcStore: ReturnType<typeof useFlightControllerStore>;

describe("Servos MSP wiring", () => {
    let wrapper: ReturnType<typeof mountTab>;
    const vm = () => wrapper.vm as unknown as ServosVm;

    beforeEach(async () => {
        vi.resetAllMocks();
        setActivePinia(createPinia());
        fcStore = useFlightControllerStore();
        fcStore.resetState();
        fcStore.config.apiVersion = "1.47.0";
        fcStore.servoConfig = [{ ...SERVO }, { ...SERVO }];
        vi.mocked(MSP.promise).mockResolvedValue(undefined);
        vi.mocked(mspHelper.sendServoConfigurations).mockResolvedValue(undefined);
        wrapper = mountTab();
        await flushPromises();
    });

    afterEach(() => {
        wrapper.unmount();
    });

    it("starts servo polling after the load and copies each reply into the bars", async () => {
        const servoTick = vi.mocked(timers.addInterval).mock.calls.find(([name]) => name === "servo_data_pull")![1];

        servoTick();
        const [code, , , onServoData] = vi.mocked(MSP.send_message).mock.calls.at(-1)!;
        expect(code).toBe(MSPCodes.MSP_SERVO);
        fcStore.servoData = [1100, 1900];
        (onServoData as () => void)();
        await flushPromises();

        expect(vm().servoData).toEqual([1100, 1900]);
    });

    it("sends the clamped edits and clears the dirty flag after a save", async () => {
        vm().servoConfigs[0].min = 100;
        expect(vm().configHasChanged).toBe(true);

        await vm().saveServoConfig();

        expect(mspHelper.sendServoConfigurations).toHaveBeenCalledOnce();
        expect(fcStore.servoConfig[0].min).toBe(500);
        expect(vm().configHasChanged).toBe(false);
    });

    it("previews an edit in live mode without persisting it", async () => {
        vm().liveMode = true;
        vm().servoConfigs[1].max = 1800;
        vm().onServoChange();
        const preview = vi.mocked(timers.addTimeout).mock.calls.find(([name]) => name === "servos_update")![1];

        preview();
        await flushPromises();

        expect(mspHelper.sendServoConfigurations).toHaveBeenCalledOnce();
        expect(fcStore.servoConfig[1].max).toBe(1800);
        expect(vm().configHasChanged).toBe(true);
    });

    it("labels box 0 through a locale key and keeps the BOXSERVO names", () => {
        expect(vm().servoMixBoxItems).toEqual([
            { value: 0, label: "servosMixerBoxAlways" },
            { value: 1, label: "BOXSERVO1" },
            { value: 2, label: "BOXSERVO2" },
            { value: 3, label: "BOXSERVO3" },
        ]);
    });

    it("names unused rows by CLI servo number, so their forwarding boxes differ", () => {
        const name = (vm() as unknown as { rowAccessibleName: (row: object) => string }).rowAccessibleName;

        expect(name({ slot: null, target: 5, label: "servosOutputUnused" })).toBe(
            'servosOutputUnusedCliServo {"index":5}',
        );
        expect(name({ slot: 1, target: 4, label: "Servo 2" })).toBe("Servo 2");
    });

    describe("deleting a custom mixer rule", () => {
        const rule = { target: 3, input: 0, rate: 100, speed: 0, min: 0, max: 100, box: 0 };
        const remove = (idx: number) =>
            (vm() as unknown as { removeServoMixRule: (i: number) => Promise<void> }).removeServoMixRule(idx);

        beforeEach(async () => {
            wrapper.unmount();
            fcStore.mixerConfig.mixer = MIXER_IDS.CUSTOM_AIRPLANE;
            fcStore.servoRules = [{ ...rule }, { ...rule, target: 4 }];
            wrapper = shallowMount(ServosTab, {
                attachTo: document.body,
                global: { renderStubDefaultSlot: true, mocks: { $t: (key: string) => key } },
            });
            await flushPromises();
        });

        // The stubs aren't focusable, so read which element focus() was called on.
        function focusedTarget(focus: ReturnType<typeof vi.spyOn>) {
            const el = focus.mock.contexts.at(-1) as HTMLElement;
            return el.hasAttribute("data-rule-add") ? "add" : el.getAttribute("data-rule-delete");
        }

        it("moves focus to the rule above when the last one is deleted, then to Add rule", async () => {
            const focus = vi.spyOn(HTMLElement.prototype, "focus");

            await remove(1);
            expect(focusedTarget(focus)).toBe("0");

            await remove(0);
            expect(focusedTarget(focus)).toBe("add");
        });

        it("moves focus to the rule that took the deleted one's place", async () => {
            const focus = vi.spyOn(HTMLElement.prototype, "focus");

            await remove(0);

            expect(focusedTarget(focus)).toBe("0");
        });
    });

    describe("when the servo mixer rules couldn't be read", () => {
        async function remountWithMixer(mixer: number) {
            wrapper.unmount();
            fcStore.mixerConfig.mixer = mixer;
            fcStore.servoRulesParseOk = false;
            wrapper = mountTab();
            await flushPromises();
            vm().servoConfigs[0].min = 1100;
        }

        it("still saves servo edits on a preset mixer, which doesn't use the rules", async () => {
            await remountWithMixer(MIXER_IDS.FLYING_WING);

            await vm().saveServoConfig();

            expect(mspHelper.sendServoConfigurations).toHaveBeenCalledOnce();
        });

        it("blocks Save on a custom mixer, so the unknown rules aren't overwritten", async () => {
            await remountWithMixer(MIXER_IDS.CUSTOM_AIRPLANE);

            await vm().saveServoConfig();

            expect(mspHelper.sendServoConfigurations).not.toHaveBeenCalled();
        });
    });
});
