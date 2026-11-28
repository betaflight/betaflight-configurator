import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/js/localization", () => ({
    i18n: {
        getMessage: (key: string, params?: Record<string, unknown>) =>
            params ? `${key}(${Object.values(params).join("|")})` : key,
    },
}));

const mocks = vi.hoisted(() => ({
    showYesNo: vi.fn(),
    gui_log: vi.fn(),
    unitSystem: { value: "metric" },
    osdStore: {} as Record<string, unknown>,
    fcStore: { config: { boardType: 2, uid: [1, 2, 3] } },
    connectionStore: { connectionValid: true, virtualMode: false },
    navigationStore: { allowedTabs: ["setup", "osd"], activeTab: "setup" },
}));

vi.mock("../../src/composables/useDialog", () => ({ useDialog: () => ({ showYesNo: mocks.showYesNo }) }));
vi.mock("../../src/js/gui_log", () => ({ gui_log: mocks.gui_log }));
vi.mock("../../src/composables/useDisplayUnits", () => ({
    useDisplayUnits: () => ({ unitSystem: mocks.unitSystem }),
}));
vi.mock("../../src/stores/osd", () => ({ useOsdStore: () => mocks.osdStore }));
vi.mock("../../src/stores/fc", () => ({ useFlightControllerStore: () => mocks.fcStore }));
vi.mock("../../src/stores/connection", () => ({ useConnectionStore: () => mocks.connectionStore }));
vi.mock("../../src/stores/navigation", () => ({ useNavigationStore: () => mocks.navigationStore }));

// The FC reports imperial (0); the app is set to metric (1).
function resetOsdStore() {
    mocks.osdStore = {
        unitMode: 0,
        dirty: false,
        state: { haveOsdFeature: true },
        fetchOsdConfig: vi.fn().mockResolvedValue(undefined),
        saveUnitMode: vi.fn().mockResolvedValue(undefined),
    };
}

async function loadModule() {
    vi.resetModules();
    return import("../../src/composables/osd/useOsdUnitsSync");
}

describe("displayUnitsToOsdUnitMode", () => {
    it("matches the firmware unit_e order", async () => {
        const { displayUnitsToOsdUnitMode } = await loadModule();
        expect(displayUnitsToOsdUnitMode("imperial")).toBe(0);
        expect(displayUnitsToOsdUnitMode("metric")).toBe(1);
        expect(displayUnitsToOsdUnitMode("british")).toBe(2);
    });
});

describe("offerOsdUnitsSync", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetOsdStore();
        mocks.unitSystem.value = "metric";
        mocks.connectionStore.connectionValid = true;
        mocks.connectionStore.virtualMode = false;
        mocks.navigationStore.activeTab = "setup";
        mocks.showYesNo.mockResolvedValue(true);
    });

    it("writes the app units to the FC when the user agrees", async () => {
        const { offerOsdUnitsSync } = await loadModule();
        await offerOsdUnitsSync();

        expect(mocks.osdStore.fetchOsdConfig).toHaveBeenCalled();
        expect(mocks.showYesNo).toHaveBeenCalledWith("osdUnitsSyncTitle", "osdUnitsSyncText(displayUnitsMetric)");
        expect(mocks.osdStore.saveUnitMode).toHaveBeenCalledWith(1);
        expect(mocks.gui_log).toHaveBeenCalledWith("osdUnitsSyncDone(displayUnitsMetric)");
    });

    it("does not ask when the units already match", async () => {
        mocks.osdStore.unitMode = 1;
        const { offerOsdUnitsSync } = await loadModule();
        await offerOsdUnitsSync();

        expect(mocks.showYesNo).not.toHaveBeenCalled();
        expect(mocks.osdStore.saveUnitMode).not.toHaveBeenCalled();
    });

    it("does not ask when the FC has no OSD feature", async () => {
        mocks.osdStore.state = { haveOsdFeature: false };
        const { offerOsdUnitsSync } = await loadModule();
        await offerOsdUnitsSync();

        expect(mocks.showYesNo).not.toHaveBeenCalled();
    });

    it("skips virtual mode without reading the FC", async () => {
        mocks.connectionStore.virtualMode = true;
        const { offerOsdUnitsSync } = await loadModule();
        await offerOsdUnitsSync();

        expect(mocks.osdStore.fetchOsdConfig).not.toHaveBeenCalled();
    });

    it("leaves the FC alone on No, and does not ask again for the same board until forced", async () => {
        mocks.showYesNo.mockResolvedValue(false);
        const { offerOsdUnitsSync } = await loadModule();

        await offerOsdUnitsSync();
        expect(mocks.osdStore.saveUnitMode).not.toHaveBeenCalled();

        await offerOsdUnitsSync();
        expect(mocks.showYesNo).toHaveBeenCalledTimes(1);

        await offerOsdUnitsSync({ force: true });
        expect(mocks.showYesNo).toHaveBeenCalledTimes(2);
    });

    it("folds into pending OSD tab edits instead of writing over them", async () => {
        mocks.navigationStore.activeTab = "osd";
        mocks.osdStore.dirty = true;
        const { offerOsdUnitsSync } = await loadModule();
        await offerOsdUnitsSync();

        expect(mocks.osdStore.fetchOsdConfig).not.toHaveBeenCalled();
        expect(mocks.osdStore.saveUnitMode).not.toHaveBeenCalled();
        expect(mocks.osdStore.unitMode).toBe(1);
    });

    it("does not write if the FC disconnected while the prompt was open", async () => {
        mocks.showYesNo.mockImplementation(async () => {
            mocks.connectionStore.connectionValid = false;
            return true;
        });
        const { offerOsdUnitsSync } = await loadModule();
        await offerOsdUnitsSync();

        expect(mocks.osdStore.saveUnitMode).not.toHaveBeenCalled();
    });
});
