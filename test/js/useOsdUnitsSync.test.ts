import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, reactive } from "vue";

vi.mock("../../src/js/localization", () => ({
    i18n: {
        getMessage: (key: string, params?: Record<string, unknown>) =>
            params ? `${key}(${Object.values(params).join("|")})` : key,
    },
}));

interface PendingPrompt {
    resolve: (answer: boolean) => void;
    onDismiss?: () => void;
}

const mocks = vi.hoisted(() => ({
    showYesNo: vi.fn(),
    gui_log: vi.fn(),
    unitSystem: { value: "metric" },
    osdStore: {} as Record<string, unknown> & {
        unitMode?: number | null;
        dirty?: boolean;
        fetchOsdConfig: ReturnType<typeof vi.fn>;
    },
    fcStore: { config: { boardType: 2, uid: [1, 2, 3] } },
    connectionStore: null as unknown as { connectionValid: boolean; virtualMode: boolean },
    navigationStore: { allowedTabs: ["setup", "osd"], activeTab: "setup" },
    dialogStore: null as unknown as { activeDialog: object | null; close: () => void },
    prompt: null as PendingPrompt | null,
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
vi.mock("../../src/stores/dialog", () => ({ useDialogStore: () => mocks.dialogStore }));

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

// Like the real dialog: the prompt sits in the store's slot until answered or closed from outside.
function promptOpens() {
    mocks.showYesNo.mockImplementation(
        (_title: string, _text: string, options: { onDismiss?: () => void } = {}) =>
            new Promise<boolean>((resolve) => {
                mocks.prompt = { resolve, onDismiss: options.onDismiss };
                mocks.dialogStore.activeDialog = {};
            }),
    );
}

function answer(value: boolean) {
    mocks.dialogStore.activeDialog = null;
    mocks.prompt?.resolve(value);
}

async function flush() {
    for (let i = 0; i < 10; i++) {
        await nextTick();
    }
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
        mocks.fcStore.config.uid = [1, 2, 3];
        mocks.connectionStore = reactive({ connectionValid: true, virtualMode: false });
        mocks.navigationStore.activeTab = "setup";
        mocks.prompt = null;
        mocks.dialogStore = reactive({
            activeDialog: null as object | null,
            close() {
                this.activeDialog = null;
                const prompt = mocks.prompt;
                prompt?.onDismiss?.();
                prompt?.resolve(false);
            },
        });
        mocks.showYesNo.mockResolvedValue(true);
    });

    it("writes the app units to the FC when the user agrees", async () => {
        const { offerOsdUnitsSync } = await loadModule();
        await offerOsdUnitsSync();

        expect(mocks.osdStore.fetchOsdConfig).toHaveBeenCalled();
        expect(mocks.showYesNo).toHaveBeenCalledWith(
            "osdUnitsSyncTitle",
            "osdUnitsSyncText(displayUnitsMetric)",
            expect.objectContaining({ onDismiss: expect.any(Function) }),
        );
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

    it("remembers a No for each board separately", async () => {
        mocks.showYesNo.mockResolvedValue(false);
        const { offerOsdUnitsSync } = await loadModule();

        await offerOsdUnitsSync();
        mocks.fcStore.config.uid = [4, 5, 6];
        await offerOsdUnitsSync();
        expect(mocks.showYesNo).toHaveBeenCalledTimes(2);

        mocks.fcStore.config.uid = [1, 2, 3];
        await offerOsdUnitsSync();
        expect(mocks.showYesNo).toHaveBeenCalledTimes(2);
    });

    it("closes the prompt on disconnect without writing, and asks again next time", async () => {
        promptOpens();
        const { offerOsdUnitsSync } = await loadModule();

        const check = offerOsdUnitsSync();
        await flush();
        expect(mocks.dialogStore.activeDialog).not.toBeNull();

        mocks.connectionStore.connectionValid = false;
        await check;
        expect(mocks.dialogStore.activeDialog).toBeNull();
        expect(mocks.osdStore.saveUnitMode).not.toHaveBeenCalled();

        // A dismissal is not a No, and the check is released for the next connect.
        mocks.connectionStore.connectionValid = true;
        mocks.showYesNo.mockResolvedValue(true);
        await offerOsdUnitsSync();
        expect(mocks.osdStore.saveUnitMode).toHaveBeenCalledWith(1);
    });

    it("does not ask if the FC disconnected while the config was loading", async () => {
        mocks.osdStore.fetchOsdConfig.mockImplementation(async () => {
            mocks.connectionStore.connectionValid = false;
        });
        const { offerOsdUnitsSync } = await loadModule();
        await offerOsdUnitsSync();

        expect(mocks.showYesNo).not.toHaveBeenCalled();

        // Not recorded as a No: the next connect asks.
        mocks.connectionStore.connectionValid = true;
        mocks.osdStore.fetchOsdConfig.mockResolvedValue(undefined);
        await offerOsdUnitsSync();
        expect(mocks.showYesNo).toHaveBeenCalledTimes(1);
    });

    it("runs a request made during a check once that check ends, with the new units", async () => {
        promptOpens();
        const { offerOsdUnitsSync } = await loadModule();

        const first = offerOsdUnitsSync();
        await flush();

        // Options closes with British while the metric prompt is still open.
        mocks.unitSystem.value = "british";
        void offerOsdUnitsSync({ force: true });
        answer(true);
        await first;
        await flush();

        // The stale metric answer is not written; the queued check asks for British instead.
        expect(mocks.osdStore.saveUnitMode).not.toHaveBeenCalledWith(1);
        expect(mocks.showYesNo).toHaveBeenCalledTimes(2);
        expect(mocks.showYesNo).toHaveBeenLastCalledWith(
            "osdUnitsSyncTitle",
            "osdUnitsSyncText(displayUnitsBritish)",
            expect.anything(),
        );
    });

    it("uses the open OSD tab's config instead of fetching over it", async () => {
        mocks.navigationStore.activeTab = "osd";
        const { offerOsdUnitsSync, setOsdTabReady } = await loadModule();
        setOsdTabReady(true);

        await offerOsdUnitsSync();

        expect(mocks.osdStore.fetchOsdConfig).not.toHaveBeenCalled();
        expect(mocks.osdStore.saveUnitMode).toHaveBeenCalledWith(1);
    });

    it("waits for a loading OSD tab before checking", async () => {
        mocks.navigationStore.activeTab = "osd";
        const { offerOsdUnitsSync, setOsdTabReady } = await loadModule();

        await offerOsdUnitsSync();
        expect(mocks.showYesNo).not.toHaveBeenCalled();

        setOsdTabReady(true);
        await flush();
        expect(mocks.osdStore.fetchOsdConfig).not.toHaveBeenCalled();
        expect(mocks.osdStore.saveUnitMode).toHaveBeenCalledWith(1);
    });

    it("folds into pending OSD tab edits instead of writing over them", async () => {
        mocks.navigationStore.activeTab = "osd";
        mocks.osdStore.dirty = true;
        const { offerOsdUnitsSync, setOsdTabReady } = await loadModule();
        setOsdTabReady(true);

        await offerOsdUnitsSync();

        expect(mocks.osdStore.fetchOsdConfig).not.toHaveBeenCalled();
        expect(mocks.osdStore.saveUnitMode).not.toHaveBeenCalled();
        expect(mocks.osdStore.unitMode).toBe(1);
    });
});
