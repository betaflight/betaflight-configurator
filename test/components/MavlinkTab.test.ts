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
import { flushPromises, shallowMount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { computed, defineComponent, h, ref } from "vue";

const connection = vi.hoisted(() => ({ disconnect: vi.fn(), connect: vi.fn() }));
const failsafe = vi.hoisted(() => ({ needsConfirm: false }));

vi.mock("i18next-vue", () => ({
    useTranslation: () => ({ t: (key: string) => key, i18next: { exists: () => false } }),
}));
vi.mock("../../src/js/gui_log", () => ({ gui_log: vi.fn() }));
vi.mock("../../src/js/msp", () => ({ default: { promise: vi.fn() } }));
vi.mock("../../src/js/device_handler", () => ({ default: { devicePicker: { selectedDevice: null } } }));
vi.mock("../../src/composables/useMavlinkConnection", () => ({
    MAVLINK_BAUD_RATES: [57600],
    useMavlinkConnection: () => ({
        target: ref("tcp://127.0.0.1:5762"),
        baudRate: ref(57600),
        ports: ref([]),
        error: ref(null),
        isSerialTarget: computed(() => false),
        targetSupported: computed(() => true),
        connected: computed(() => true),
        connecting: computed(() => false),
        refreshPorts: vi.fn(),
        requestPort: vi.fn(),
        connect: connection.connect,
        disconnect: connection.disconnect,
    }),
}));
vi.mock("../../src/composables/useMavlinkGcsFailsafe", () => ({
    useMavlinkGcsFailsafe: () => ({
        failsafeState: computed(() => "on"),
        vehicleArmed: computed(() => failsafe.needsConfirm),
        disconnectNeedsConfirm: computed(() => failsafe.needsConfirm),
    }),
}));

import type { SerialProtocol } from "../../src/js/serial";
import MavlinkLinkPanel from "../../src/components/tabs/mavlink/MavlinkLinkPanel.vue";
import MavlinkParamsPanel from "../../src/components/tabs/mavlink/MavlinkParamsPanel.vue";
import MavlinkTab from "../../src/components/tabs/MavlinkTab.vue";
import { MAV_PARAM_TYPE, MAV_PROTOCOL_CAPABILITY } from "../../src/js/protocols/mavlink/definitions";
import { useMavlinkStore } from "../../src/stores/mavlink";
import { useMavlinkParamsStore } from "../../src/stores/mavlinkParams";
import { FakeTransport, vehicleFrame, vehicleHeartbeat } from "../js/mavlinkFakes";

// Renders a dialog's body and footer while open, so its buttons can be reached.
const DialogStub = defineComponent({
    props: { modelValue: Boolean },
    setup(props, { slots }) {
        return () => (props.modelValue ? h("div", [slots.default?.(), slots.footer?.()]) : null);
    },
});

const mountOptions = {
    global: {
        renderStubDefaultSlot: true,
        mocks: { $t: (key: string) => key },
        stubs: { Dialog: DialogStub },
    },
};

/** Clicks a stubbed button: the stub has no DOM click handler, so emit the component event. */
async function click(wrapper: ReturnType<typeof shallowMount>, testId: string): Promise<void> {
    (wrapper.findComponent(`[data-testid="${testId}"]`) as VueWrapper).vm.$emit("click");
    await flushPromises();
}

describe("MavlinkLinkPanel", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        connection.disconnect.mockReset();
    });

    it("disconnects at once when nothing is at stake", async () => {
        failsafe.needsConfirm = false;
        const wrapper = shallowMount(MavlinkLinkPanel, mountOptions);
        await click(wrapper, "mavlink-disconnect");
        expect(connection.disconnect).toHaveBeenCalledOnce();
    });

    it("asks first when the vehicle is armed and the GCS failsafe may act", async () => {
        failsafe.needsConfirm = true;
        const wrapper = shallowMount(MavlinkLinkPanel, mountOptions);
        await click(wrapper, "mavlink-disconnect");
        expect(connection.disconnect).not.toHaveBeenCalled();

        await click(wrapper, "mavlink-disconnect-confirm");
        expect(connection.disconnect).toHaveBeenCalledOnce();
    });

    it("warns while connected that the GCS failsafe is on", () => {
        const wrapper = shallowMount(MavlinkLinkPanel, mountOptions);
        expect(wrapper.text()).toContain("mavlinkGcsFailsafeWarning");
    });
});

describe("MavlinkParamsPanel", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
    });

    function withParams() {
        const store = useMavlinkParamsStore();
        store.params = [
            {
                id: "SR_POS",
                value: 1,
                type: MAV_PARAM_TYPE.UINT8,
                cliName: "mavlink_pos_rate",
                options: null,
                min: 0,
                max: 50,
            },
            {
                id: "GCS_SYSID",
                value: 0,
                type: MAV_PARAM_TYPE.UINT8,
                cliName: null,
                options: null,
                min: null,
                max: null,
            },
        ];
        store.loadedFrom = "mavlink";
        return store;
    }

    it("groups the settings, ground station first", () => {
        withParams();
        const text = shallowMount(MavlinkParamsPanel, mountOptions).text();
        expect(text.indexOf("mavlinkParamGroupGcs")).toBeLessThan(text.indexOf("mavlinkParamGroupStreamRate"));
    });

    it("writes a change and shows a refusal on its row", async () => {
        const store = withParams();
        const set = vi.fn().mockResolvedValue({ ok: false, reason: "rejected", error: 2 });
        store.set = set;
        const wrapper = shallowMount(MavlinkParamsPanel, mountOptions);

        const input = wrapper.findComponent('[data-testid="mavlink-param-SR_POS"]') as VueWrapper;
        input.vm.$emit("update:model-value", 99);
        await flushPromises();

        expect(set).toHaveBeenCalledWith("SR_POS", 99);
        expect(wrapper.text()).toContain("mavlinkParamRejected");
    });

    it("saves only when there are unsaved changes", async () => {
        const store = withParams();
        const save = vi.fn().mockResolvedValue({ ok: true });
        store.save = save;
        const wrapper = shallowMount(MavlinkParamsPanel, mountOptions);
        expect(wrapper.find('[data-testid="mavlink-params-save"]').attributes("disabled")).toBeDefined();

        store.unsaved = true;
        await flushPromises();
        await click(wrapper, "mavlink-params-save");
        expect(save).toHaveBeenCalledOnce();
    });
});

function autopilotVersionFields() {
    return {
        capabilities: BigInt(MAV_PROTOCOL_CAPABILITY.PARAM_ENCODE_BYTEWISE),
        uid: 0n,
        flight_sw_version: 0,
        middleware_sw_version: 0,
        os_sw_version: 0,
        board_version: 0,
        vendor_id: 0,
        product_id: 0,
        flight_custom_version: [],
        middleware_custom_version: [],
        os_custom_version: [],
    };
}

describe("MavlinkTab", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it("reads the settings once the vehicle offers the parameter protocol", async () => {
        vi.useFakeTimers();
        setActivePinia(createPinia());
        const transport = new FakeTransport();
        const mavlink = useMavlinkStore();
        mavlink.setLinkOptions({
            heartbeatIntervalMs: 0,
            createTransport: () => transport as unknown as SerialProtocol,
        });
        const params = useMavlinkParamsStore();
        const load = vi.fn().mockResolvedValue(undefined);
        params.load = load;

        shallowMount(MavlinkTab, mountOptions);
        await mavlink.connect("tcp://127.0.0.1:5762");
        transport.receive(vehicleHeartbeat());
        expect(load).not.toHaveBeenCalled();

        transport.receive(vehicleFrame("AUTOPILOT_VERSION", autopilotVersionFields()));
        await flushPromises();
        expect(load).toHaveBeenCalledOnce();

        // Another vehicle takes over; it serves its own settings, which are read too.
        params.loadedFrom = null;
        await vi.advanceTimersByTimeAsync(3000);
        transport.receive(vehicleHeartbeat({ sysid: 2 }));
        transport.receive(vehicleFrame("AUTOPILOT_VERSION", autopilotVersionFields(), { sysid: 2 }));
        await flushPromises();
        expect(load).toHaveBeenCalledTimes(2);
        await mavlink.disconnect();
    });
});
