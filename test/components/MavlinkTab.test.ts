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
/** The Flight Plan tab's shared plan, as the mission panel sees it. */
const flightPlan = vi.hoisted(() => ({ waypoints: { value: [] as unknown[] }, loadPlan: vi.fn() }));
vi.mock("../../src/composables/useFlightPlan", async () => {
    const { computed } = await import("vue");
    return {
        useFlightPlan: () => ({
            sortedWaypoints: computed(() => flightPlan.waypoints.value),
            loadPlan: flightPlan.loadPlan,
        }),
    };
});

/** The guided panel's onReady; tests call it with a stand-in for the OpenLayers map. */
const located = vi.hoisted(() => ({ onReady: null as ((instance: unknown) => void) | null }));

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
// The guided map is OpenLayers; the panel tests hand it a stand-in through onReady instead.
vi.mock("../../src/composables/useLocatedMap", async () => {
    const { ref } = await import("vue");
    return {
        useLocatedMap: (options: { onReady: (instance: unknown) => void }) => {
            located.onReady = options.onReady;
            return { mapRef: ref(null), mapContainerRef: ref(null), isLoading: ref(false) };
        },
    };
});
vi.mock("../../src/composables/useMavlinkGcsFailsafe", () => ({
    useMavlinkGcsFailsafe: () => ({
        failsafeState: computed(() => "on"),
        vehicleArmed: computed(() => failsafe.needsConfirm),
        disconnectNeedsConfirm: computed(() => failsafe.needsConfirm),
    }),
}));

import type { SerialProtocol } from "../../src/js/serial";
import type { CommandResult } from "../../src/js/protocols/mavlink/commands";
import MavlinkLinkPanel from "../../src/components/tabs/mavlink/MavlinkLinkPanel.vue";
import MavlinkParamsPanel from "../../src/components/tabs/mavlink/MavlinkParamsPanel.vue";
import MavlinkControlPanel from "../../src/components/tabs/mavlink/MavlinkControlPanel.vue";
import MavlinkGuidedPanel from "../../src/components/tabs/mavlink/MavlinkGuidedPanel.vue";
import MavlinkMissionPanel from "../../src/components/tabs/mavlink/MavlinkMissionPanel.vue";
import { useMavlinkMissionStore } from "../../src/stores/mavlinkMission";
import { fromLonLat } from "ol/proj";
import { useMavlinkControlStore } from "../../src/stores/mavlinkControl";
import MavlinkTab from "../../src/components/tabs/MavlinkTab.vue";
import {
    MAV_CMD,
    MAV_MISSION_RESULT,
    MAV_MODE_FLAG,
    MAV_PARAM_TYPE,
    MAV_PROTOCOL_CAPABILITY,
    MAV_RESULT,
    MISSION_STATE,
} from "../../src/js/protocols/mavlink/definitions";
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

describe("MavlinkControlPanel", () => {
    let mavlink: ReturnType<typeof useMavlinkStore>;
    let control: ReturnType<typeof useMavlinkControlStore>;
    let transport: FakeTransport;

    beforeEach(async () => {
        setActivePinia(createPinia());
        transport = new FakeTransport();
        mavlink = useMavlinkStore();
        mavlink.setLinkOptions({
            heartbeatIntervalMs: 0,
            createTransport: () => transport as unknown as SerialProtocol,
        });
        control = useMavlinkControlStore();
        await mavlink.connect("tcp://127.0.0.1:5762");
    });

    afterEach(async () => {
        await mavlink.disconnect();
    });

    function heartbeat(armed: boolean) {
        const baseMode = MAV_MODE_FLAG.CUSTOM_MODE_ENABLED | (armed ? MAV_MODE_FLAG.SAFETY_ARMED : 0);
        transport.receive(
            vehicleFrame("HEARTBEAT", {
                type: 2,
                autopilot: 22,
                base_mode: baseMode,
                custom_mode: 0,
                system_status: 3,
            }),
        );
    }

    it.each([
        ["mavlink-arm", false, "arm"],
        ["mavlink-disarm", true, "disarm"],
        ["mavlink-rtl", true, "returnToLaunch"],
    ] as const)("sends nothing from %s until confirmed", async (button, armed, action) => {
        heartbeat(armed);
        const spy = vi.fn().mockResolvedValue({ result: MAV_RESULT.ACCEPTED, resultParam2: 0 });
        control[action] = spy;
        const wrapper = shallowMount(MavlinkControlPanel, mountOptions);
        await flushPromises();

        await click(wrapper, button);
        expect(spy).not.toHaveBeenCalled();
        await click(wrapper, "mavlink-confirm");
        expect(spy).toHaveBeenCalledOnce();
        expect(wrapper.text()).toContain("mavlinkResultAccepted");
    });

    it("withdraws a confirmation when another vehicle takes over the link", async () => {
        vi.useFakeTimers();
        heartbeat(true);
        const disarm = vi.fn().mockResolvedValue({ result: MAV_RESULT.ACCEPTED, resultParam2: 0 });
        control.disarm = disarm;
        const wrapper = shallowMount(MavlinkControlPanel, mountOptions);
        await flushPromises();
        await click(wrapper, "mavlink-disarm");

        await vi.advanceTimersByTimeAsync(3000);
        transport.receive(
            vehicleFrame(
                "HEARTBEAT",
                { type: 2, autopilot: 22, base_mode: MAV_MODE_FLAG.SAFETY_ARMED, custom_mode: 0, system_status: 4 },
                { sysid: 2 },
            ),
        );
        await flushPromises();
        expect(wrapper.find('[data-testid="mavlink-confirm"]').exists()).toBe(false);
        expect(disarm).not.toHaveBeenCalled();
        vi.useRealTimers();
    });

    it("withdraws a confirmation when another aircraft returns on the same ids", async () => {
        vi.useFakeTimers();
        heartbeat(true);
        const disarm = vi.fn().mockResolvedValue({ result: MAV_RESULT.ACCEPTED, resultParam2: 0 });
        control.disarm = disarm;
        const wrapper = shallowMount(MavlinkControlPanel, mountOptions);
        await flushPromises();
        await click(wrapper, "mavlink-disarm");

        await vi.advanceTimersByTimeAsync(3000);
        transport.receive(
            vehicleFrame(
                "HEARTBEAT",
                { type: 2, autopilot: 22, base_mode: MAV_MODE_FLAG.SAFETY_ARMED, custom_mode: 0, system_status: 4 },
                { seq: 1 },
            ),
        );
        await flushPromises();
        expect(wrapper.find('[data-testid="mavlink-confirm"]').exists()).toBe(false);
        expect(disarm).not.toHaveBeenCalled();
        vi.useRealTimers();
    });

    it("shows no outcome for a command a vehicle change cancelled", async () => {
        vi.useFakeTimers();
        heartbeat(true);
        let answer!: (result: CommandResult) => void;
        control.disarm = vi.fn(() => new Promise<CommandResult>((resolve) => (answer = resolve)));
        const wrapper = shallowMount(MavlinkControlPanel, mountOptions);
        await flushPromises();
        await click(wrapper, "mavlink-disarm");
        await click(wrapper, "mavlink-confirm");

        transport.receive(
            vehicleFrame(
                "HEARTBEAT",
                { type: 2, autopilot: 3, base_mode: MAV_MODE_FLAG.SAFETY_ARMED, custom_mode: 0, system_status: 4 },
                { seq: 1 },
            ),
        );
        answer({ result: null, resultParam2: 0 });
        await flushPromises();
        expect(wrapper.text()).not.toContain("mavlinkResultNoAnswer");
        vi.useRealTimers();
    });

    it("explains a refused arm on a build without remote arming", async () => {
        heartbeat(false);
        control.arm = vi.fn().mockResolvedValue({ result: MAV_RESULT.UNSUPPORTED, resultParam2: 0 });
        const wrapper = shallowMount(MavlinkControlPanel, mountOptions);
        await flushPromises();
        await click(wrapper, "mavlink-arm");
        await click(wrapper, "mavlink-confirm");
        expect(wrapper.text()).toContain("mavlinkArmUnsupported");
    });

    it("changes mode from the list", async () => {
        heartbeat(false);
        // A new vehicle resets the mode list; let that run before filling it.
        await flushPromises();
        control.modes = [
            { index: 1, name: "Acro", standardMode: 0, customMode: 0, properties: 0 },
            { index: 2, name: "Angle", standardMode: 0, customMode: 1, properties: 0 },
        ];
        const setMode = vi.fn().mockResolvedValue({ result: MAV_RESULT.ACCEPTED, resultParam2: 0 });
        control.setMode = setMode;
        const wrapper = shallowMount(MavlinkControlPanel, mountOptions);
        await flushPromises();

        (wrapper.findComponent('[data-testid="mavlink-mode"]') as VueWrapper).vm.$emit("update:model-value", 1);
        await flushPromises();
        expect(setMode).toHaveBeenCalledWith(expect.objectContaining({ name: "Angle", customMode: 1 }));
    });
});

describe("MavlinkGuidedPanel", () => {
    let control: ReturnType<typeof useMavlinkControlStore>;
    let mavlink: ReturnType<typeof useMavlinkStore>;
    let transport: FakeTransport;

    beforeEach(async () => {
        setActivePinia(createPinia());
        located.onReady = null;
        transport = new FakeTransport();
        mavlink = useMavlinkStore();
        mavlink.setLinkOptions({
            heartbeatIntervalMs: 0,
            createTransport: () => transport as unknown as SerialProtocol,
        });
        control = useMavlinkControlStore();
        await mavlink.connect("tcp://127.0.0.1:5762");
        transport.receive(vehicleHeartbeat());
        await flushPromises();
    });

    afterEach(async () => {
        await mavlink.disconnect();
    });

    /** Hands the panel a stand-in map and returns a function that clicks it at a position. */
    function readyMap(): (lat: number, lon: number) => void {
        let onClick: ((event: { coordinate: number[] }) => void) | null = null;
        located.onReady!({
            map: { addLayer: vi.fn(), on: (_type: string, fn: typeof onClick) => (onClick = fn) },
            mapView: { setCenter: vi.fn() },
            iconGeometry: { setCoordinates: vi.fn() },
            iconFeature: { setStyle: vi.fn() },
            iconStyleGPS: {},
        });
        return (lat, lon) => onClick!({ coordinate: fromLonLat([lon, lat]) });
    }

    const accepted = () => vi.fn().mockResolvedValue({ result: MAV_RESULT.ACCEPTED, resultParam2: 0 });

    it("shows no craft on the map until the vehicle reports a position", async () => {
        shallowMount(MavlinkGuidedPanel, mountOptions);
        const iconFeature = { setStyle: vi.fn() };
        const gps = { name: "gps-style" };
        located.onReady!({
            map: { addLayer: vi.fn(), on: vi.fn() },
            mapView: { setCenter: vi.fn() },
            iconGeometry: { setCoordinates: vi.fn() },
            iconFeature,
            iconStyleGPS: gps,
        });
        expect(iconFeature.setStyle).toHaveBeenCalledOnce();
        expect(iconFeature.setStyle).not.toHaveBeenCalledWith(gps);

        transport.receive(
            vehicleFrame("GLOBAL_POSITION_INT", {
                time_boot_ms: 0,
                lat: -338500000,
                lon: 1512100000,
                alt: 0,
                relative_alt: 0,
                vx: 0,
                vy: 0,
                vz: 0,
                hdg: 0,
            }),
        );
        await flushPromises();
        expect(iconFeature.setStyle).toHaveBeenLastCalledWith(gps);
    });

    it("centres on another vehicle whose heartbeat and first position arrive together", async () => {
        shallowMount(MavlinkGuidedPanel, mountOptions);
        const setCenter = vi.fn();
        located.onReady!({
            map: { addLayer: vi.fn(), on: vi.fn() },
            mapView: { setCenter },
            iconGeometry: { setCoordinates: vi.fn() },
            iconFeature: { setStyle: vi.fn() },
            iconStyleGPS: {},
        });
        const position = (lat: number, lon: number, seq: number) =>
            vehicleFrame(
                "GLOBAL_POSITION_INT",
                { time_boot_ms: 0, lat, lon, alt: 0, relative_alt: 0, vx: 0, vy: 0, vz: 0, hdg: 0 },
                { seq },
            );
        transport.receive(position(-338500000, 1512100000, 1));
        await flushPromises();
        expect(setCenter).toHaveBeenCalledOnce();

        // Another aircraft on the same ids: its heartbeat and first position in one chunk.
        const heartbeat = vehicleFrame(
            "HEARTBEAT",
            { type: 2, autopilot: 3, base_mode: 0, custom_mode: 0, system_status: 3 },
            { seq: 2 },
        );
        const first = position(515000000, -1000000, 3);
        const chunk = new Uint8Array(heartbeat.length + first.length);
        chunk.set(heartbeat);
        chunk.set(first, heartbeat.length);
        transport.receive(chunk);
        await flushPromises();
        expect(setCenter).toHaveBeenCalledTimes(2);
        expect(setCenter.mock.calls[1][0]).toEqual(fromLonLat([-0.1, 51.5]));
    });

    it("hides the craft again when the link drops", async () => {
        shallowMount(MavlinkGuidedPanel, mountOptions);
        const iconFeature = { setStyle: vi.fn() };
        const gps = { name: "gps-style" };
        located.onReady!({
            map: { addLayer: vi.fn(), on: vi.fn() },
            mapView: { setCenter: vi.fn() },
            iconGeometry: { setCoordinates: vi.fn() },
            iconFeature,
            iconStyleGPS: gps,
        });
        transport.receive(
            vehicleFrame("GLOBAL_POSITION_INT", {
                time_boot_ms: 0,
                lat: -338500000,
                lon: 1512100000,
                alt: 0,
                relative_alt: 0,
                vx: 0,
                vy: 0,
                vz: 0,
                hdg: 0,
            }),
        );
        await flushPromises();
        expect(iconFeature.setStyle).toHaveBeenLastCalledWith(gps);

        transport.drop();
        await flushPromises();
        expect(iconFeature.setStyle).not.toHaveBeenLastCalledWith(gps);
    });

    it("offers to continue only while the vehicle has a paused mission", async () => {
        const wrapper = shallowMount(MavlinkGuidedPanel, mountOptions);
        const resume = () => wrapper.find('[data-testid="mavlink-resume"]').attributes("disabled");
        const missionState = (state: number) =>
            transport.receive(
                vehicleFrame("MISSION_CURRENT", {
                    seq: 1,
                    total: 3,
                    mission_state: state,
                    mission_mode: 0,
                    mission_id: 0,
                    fence_id: 0,
                    rally_points_id: 0,
                }),
            );
        await flushPromises();
        expect(resume()).toBe("true");
        missionState(MISSION_STATE.ACTIVE);
        await flushPromises();
        expect(resume()).toBe("true");
        missionState(MISSION_STATE.PAUSED);
        await flushPromises();
        expect(resume()).toBe("false");
    });

    it("starts the whole mission, and only when the vehicle has one", async () => {
        const startMission = accepted();
        control.startMission = startMission;
        const wrapper = shallowMount(MavlinkGuidedPanel, mountOptions);
        const current = (total: number, state: number) =>
            transport.receive(
                vehicleFrame("MISSION_CURRENT", { seq: 0, total, mission_state: state, mission_mode: 0 }),
            );
        const start = () => wrapper.find('[data-testid="mavlink-mission"]').attributes("disabled");
        await flushPromises();
        expect(start()).toBe("true");
        current(0, MISSION_STATE.NO_MISSION);
        await flushPromises();
        expect(start()).toBe("true");
        current(3, MISSION_STATE.NOT_STARTED);
        await flushPromises();
        expect(start()).toBe("false");

        await click(wrapper, "mavlink-mission");
        await click(wrapper, "mavlink-guided-confirm");
        expect(startMission).toHaveBeenCalledWith(2);
    });

    it("starts no mission when the vehicle reports none while the confirmation is open", async () => {
        const startMission = accepted();
        control.startMission = startMission;
        const wrapper = shallowMount(MavlinkGuidedPanel, mountOptions);
        const current = (total: number, state: number) =>
            transport.receive(
                vehicleFrame("MISSION_CURRENT", { seq: 0, total, mission_state: state, mission_mode: 0 }),
            );
        current(3, MISSION_STATE.NOT_STARTED);
        await flushPromises();
        await click(wrapper, "mavlink-mission");
        current(0xffff, MISSION_STATE.NO_MISSION);
        await flushPromises();
        await click(wrapper, "mavlink-guided-confirm");
        expect(startMission).not.toHaveBeenCalled();
        expect(wrapper.text()).toContain("mavlinkGuidedNoMission");
    });

    it("pauses at once, without a confirmation", async () => {
        const pause = accepted();
        control.pause = pause;
        const wrapper = shallowMount(MavlinkGuidedPanel, mountOptions);
        await click(wrapper, "mavlink-pause");
        expect(pause).toHaveBeenCalledOnce();
    });

    it("goes to the clicked point at the set altitude once confirmed", async () => {
        const goTo = accepted();
        control.goTo = goTo;
        const wrapper = shallowMount(MavlinkGuidedPanel, mountOptions);
        expect(wrapper.find('[data-testid="mavlink-goto"]').attributes("disabled")).toBeDefined();

        readyMap()(-33.85, 151.21);
        await flushPromises();
        await click(wrapper, "mavlink-goto");
        expect(goTo).not.toHaveBeenCalled();
        await click(wrapper, "mavlink-guided-confirm");

        expect(goTo).toHaveBeenCalledOnce();
        const [target, speed] = goTo.mock.calls[0];
        expect(target.lat).toBeCloseTo(-33.85, 9);
        expect(target.lon).toBeCloseTo(151.21, 9);
        expect(target.alt).toBe(10);
        expect(speed).toBeNull();
    });

    it("takes a target typed in, without the map", async () => {
        const orbit = accepted();
        control.orbit = orbit;
        const wrapper = shallowMount(MavlinkGuidedPanel, mountOptions);
        const typeIn = (testid: string, value: number) =>
            (wrapper.findComponent(`[data-testid="${testid}"]`) as VueWrapper).vm.$emit("update:modelValue", value);
        typeIn("mavlink-guided-lat", -33.85);
        await flushPromises();
        expect(wrapper.find('[data-testid="mavlink-orbit"]').attributes("disabled")).toBeDefined();
        typeIn("mavlink-guided-lon", 151.21);
        await flushPromises();

        await click(wrapper, "mavlink-orbit");
        await click(wrapper, "mavlink-guided-confirm");
        expect(orbit).toHaveBeenCalledOnce();
        expect(orbit.mock.calls[0][0]).toMatchObject({ lat: -33.85, lon: 151.21, alt: 10 });
    });

    it("drops the target when a coordinate field is cleared", async () => {
        const wrapper = shallowMount(MavlinkGuidedPanel, mountOptions);
        const typeIn = (testid: string, value: number | undefined) =>
            (wrapper.findComponent(`[data-testid="${testid}"]`) as VueWrapper).vm.$emit("update:modelValue", value);
        typeIn("mavlink-guided-lat", 0);
        typeIn("mavlink-guided-lon", 0);
        await flushPromises();
        expect(wrapper.find('[data-testid="mavlink-orbit"]').attributes("disabled")).toBe("false");

        typeIn("mavlink-guided-lat", undefined);
        await flushPromises();
        expect(wrapper.find('[data-testid="mavlink-orbit"]').attributes("disabled")).toBe("true");
    });

    it("withdraws a guided confirmation when another vehicle takes over the link", async () => {
        vi.useFakeTimers();
        const land = vi.fn().mockResolvedValue({ result: MAV_RESULT.ACCEPTED, resultParam2: 0 });
        control.land = land;
        const wrapper = shallowMount(MavlinkGuidedPanel, mountOptions);
        await click(wrapper, "mavlink-land");
        expect(wrapper.find('[data-testid="mavlink-guided-confirm"]').exists()).toBe(true);

        await vi.advanceTimersByTimeAsync(3000);
        transport.receive(vehicleHeartbeat({ sysid: 2 }));
        await flushPromises();
        expect(wrapper.find('[data-testid="mavlink-guided-confirm"]').exists()).toBe(false);
        expect(land).not.toHaveBeenCalled();
        vi.useRealTimers();
    });

    it("explains a takeoff refused on a build without remote arming", async () => {
        control.takeoff = vi.fn().mockResolvedValue({ result: MAV_RESULT.UNSUPPORTED, resultParam2: 0 });
        const wrapper = shallowMount(MavlinkGuidedPanel, mountOptions);
        await click(wrapper, "mavlink-takeoff");
        await click(wrapper, "mavlink-guided-confirm");
        expect(control.takeoff).toHaveBeenCalledWith(10);
        expect(wrapper.text()).toContain("mavlinkTakeoffUnsupported");
    });
});

describe("MavlinkMissionPanel", () => {
    let mavlink: ReturnType<typeof useMavlinkStore>;
    let mission: ReturnType<typeof useMavlinkMissionStore>;
    let transport: FakeTransport;

    beforeEach(async () => {
        setActivePinia(createPinia());
        flightPlan.waypoints.value = [];
        transport = new FakeTransport();
        mavlink = useMavlinkStore();
        mavlink.setLinkOptions({
            heartbeatIntervalMs: 0,
            createTransport: () => transport as unknown as SerialProtocol,
        });
        mission = useMavlinkMissionStore();
        await mavlink.connect("tcp://127.0.0.1:5762");
        transport.receive(vehicleHeartbeat());
        await flushPromises();
    });

    afterEach(async () => {
        await mavlink.disconnect();
    });

    const planWaypoint = {
        uid: "a",
        latitude: 1,
        longitude: 2,
        altitude: 400,
        speed: 10,
        type: "flyover",
        duration: 0,
        pattern: "orbit",
        order: 0,
    };

    it("uploads the Flight Plan tab's plan once confirmed", async () => {
        flightPlan.waypoints.value = [planWaypoint, { ...planWaypoint, uid: "b", order: 1 }];
        const uploadPlan = vi.fn().mockResolvedValue(null);
        mission.uploadPlan = uploadPlan;
        const wrapper = shallowMount(MavlinkMissionPanel, mountOptions);
        await click(wrapper, "mavlink-mission-upload");
        expect(uploadPlan).not.toHaveBeenCalled();
        await click(wrapper, "mavlink-mission-confirm");
        expect(uploadPlan).toHaveBeenCalledWith(flightPlan.waypoints.value);
    });

    it("reads the Flight Plan tab's stored plan when that tab hasn't loaded it", () => {
        shallowMount(MavlinkMissionPanel, mountOptions);
        expect(flightPlan.loadPlan).toHaveBeenCalled();
    });

    it("lists what the vehicle did not keep, numbered as in the Flight Plan tab", async () => {
        mission.lastUpload = {
            result: MAV_MISSION_RESULT.MAV_MISSION_ACCEPTED,
            losses: [{ waypoint: 0, kind: "flyover" }],
            differences: [{ waypoint: 2, kind: "speed" }],
            verified: true,
        };
        const wrapper = shallowMount(MavlinkMissionPanel, mountOptions);
        await flushPromises();
        const report = wrapper.find('[data-testid="mavlink-mission-report"]').text();
        expect(report).toContain("mavlinkMissionUploaded");
        expect(report).toContain("mavlinkMissionLossFlyover");
        expect(report).toContain("mavlinkMissionDiffSpeed");
    });

    it("says a plan MAVLink can carry none of was not sent, not that the vehicle didn't answer", async () => {
        mission.lastUpload = {
            result: null,
            empty: true,
            losses: [{ waypoint: 0, kind: "yaw_rate" }],
            differences: [],
            verified: false,
        };
        const wrapper = shallowMount(MavlinkMissionPanel, mountOptions);
        await flushPromises();
        const report = wrapper.find('[data-testid="mavlink-mission-report"]').text();
        expect(report).toContain("mavlinkMissionNothingToSend");
        expect(report).toContain("mavlinkMissionLossYawRate");
        expect(report).not.toContain("mavlinkResultNoAnswer");
    });

    it("warns when the vehicle's mission changed since it was read", async () => {
        mission.items = [];
        mission.loadedMissionId = 5;
        transport.receive(
            vehicleFrame("MISSION_CURRENT", { seq: 0, total: 0, mission_state: 0, mission_mode: 0, mission_id: 6 }),
        );
        const wrapper = shallowMount(MavlinkMissionPanel, mountOptions);
        await flushPromises();
        expect(wrapper.find('[data-testid="mavlink-mission-stale"]').exists()).toBe(true);
    });

    it("names waypoints generically when the firmware can't tell flyover from fly-by", async () => {
        mission.items = [
            { command: MAV_CMD.NAV_WAYPOINT, frame: 5, param1: 0, param2: 0, param3: 0, param4: 0, x: 1, y: 2, z: 100 },
        ];
        mission.loadedMissionId = 0;
        const wrapper = shallowMount(MavlinkMissionPanel, mountOptions);
        await flushPromises();
        const table = wrapper.find('[data-testid="mavlink-mission-items"]').text();
        expect(table).toContain("mavlinkMissionWaypoint");
        expect(table).not.toContain("flightPlanTypeFlyover");
    });
});
