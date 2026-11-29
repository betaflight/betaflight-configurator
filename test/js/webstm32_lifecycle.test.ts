import { describe, expect, it, vi } from "vitest";

const { endFlashing } = vi.hoisted(() => ({
    endFlashing: vi.fn(),
}));

vi.mock("../../src/js/localization", () => ({ i18n: { getMessage: (k: string) => k } }));
vi.mock("../../src/js/connection_state", () => ({ getConnectionState: () => ({ endFlashing }) }));
vi.mock("../../src/js/serial", () => ({
    // Like serial.js, calls the callback as a plain function once the port has closed.
    serial: {
        connectionId: "serial_1",
        disconnect: vi.fn(async (callback?: (result: boolean) => void) => {
            callback?.(true);
        }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
    },
}));

import STM32 from "../../src/js/protocols/webstm32";
import { serial } from "../../src/js/serial";
import { useConnectionStore } from "../../src/stores/connection";

describe("webstm32 lifecycle", () => {
    it("finishes a flash through the serial disconnect callback", async () => {
        const done = vi.fn();
        STM32.callback = done;
        const resetFlashingState = vi.fn();
        STM32.serialOptions = { resetFlashingState };
        endFlashing.mockClear();

        STM32.upload_procedure(99);
        await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(1));

        expect(serial.disconnect).toHaveBeenCalledTimes(1);
        expect(endFlashing).toHaveBeenCalledTimes(1);
        // The flasher returns to idle so the next firmware can be loaded and flashed.
        expect(resetFlashingState).toHaveBeenCalledTimes(1);
    });

    it("resets the flasher tab when the user rejects a board mismatch", () => {
        const reboot = vi.spyOn(STM32, "reboot").mockImplementation(() => {});
        const resetFlashingState = vi.fn();
        STM32.serialOptions = { resetFlashingState };

        expect(() => STM32.onAbort()).not.toThrow();

        expect(reboot).toHaveBeenCalledTimes(1);
        expect(resetFlashingState).toHaveBeenCalledTimes(1);
        expect(useConnectionStore().bootloaderRebootMode).toBe(0);
    });

    it("drops the pending bootloader reboot when the serial port fails to close", async () => {
        const connectionStore = useConnectionStore();
        const resetFlashingState = vi.fn();
        STM32.serialOptions = { resetFlashingState };
        connectionStore.connectLock = true;
        connectionStore.bootloaderRebootMode = 1;

        await STM32.handleDisconnect(false);

        expect(connectionStore.bootloaderRebootMode).toBe(0);
        expect(connectionStore.connectLock).toBe(false);
        expect(resetFlashingState).toHaveBeenCalledTimes(1);
    });
});
