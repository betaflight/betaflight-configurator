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

import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import { createPinia, setActivePinia } from "pinia";

// --- Mocks (must be declared before the module under test is imported) ---

vi.mock("../../src/js/tab_switch", () => ({
    switchTab: vi.fn(),
}));

vi.mock("../../src/js/gui_log", () => ({
    gui_log: vi.fn(),
}));

vi.mock("../../src/js/localization", () => ({
    i18n: {
        getMessage: vi.fn((key) => key),
    },
}));

import loginManager from "../../src/js/LoginManager";
import { switchTab } from "../../src/js/tab_switch";
import { gui_log } from "../../src/js/gui_log";
import { useNavigationStore } from "../../src/stores/navigation";

function seedSession() {
    localStorage.setItem("userToken", JSON.stringify({ userToken: "user-token" }));
    localStorage.setItem(
        "accessToken",
        JSON.stringify({ accessToken: { token: "access-token", expiry: Date.now() + 60 * 60 * 1000 } }),
    );
}

describe("LoginManager.deleteAccount", () => {
    let onLogout: Mock<() => void>;
    let unsubscribe: (() => void) | undefined;

    beforeEach(() => {
        vi.clearAllMocks();
        setActivePinia(createPinia());
        useNavigationStore().allowedTabs = ["landing", "firmware_flasher"];
        localStorage.clear();
        seedSession();
        loginManager._profile = { email: "pilot@example.com" };
        onLogout = vi.fn();
        unsubscribe?.();
        unsubscribe = loginManager.onLogout(onLogout);
    });

    it("clears the session and notifies logout once the account is deleted", async () => {
        const deleteAccount = vi.spyOn(loginManager.getUserApi(), "deleteAccount").mockResolvedValue(undefined);

        await loginManager.deleteAccount("pilot@example.com");

        expect(deleteAccount).toHaveBeenCalledWith("pilot@example.com");
        expect(localStorage.getItem("userToken")).toBeNull();
        expect(localStorage.getItem("accessToken")).toBeNull();
        expect(loginManager._loginApi._userToken).toBeNull();
        expect(loginManager._loginApi._accessToken).toBeNull();
        expect(loginManager.getUserProfile()).toBeNull();
        expect(onLogout).toHaveBeenCalledTimes(1);
        expect(switchTab).toHaveBeenCalledWith("landing", { mode: "disconnected" });
        expect(gui_log).toHaveBeenCalledWith("userAccountDeleteSuccess");
    });

    it("rethrows and leaves the session intact when the API fails", async () => {
        vi.spyOn(loginManager.getUserApi(), "deleteAccount").mockRejectedValue(new Error("server error"));

        await expect(loginManager.deleteAccount("pilot@example.com")).rejects.toThrow("server error");

        expect(localStorage.getItem("userToken")).not.toBeNull();
        expect(localStorage.getItem("accessToken")).not.toBeNull();
        expect(loginManager.getUserProfile()).toEqual({ email: "pilot@example.com" });
        expect(onLogout).not.toHaveBeenCalled();
        expect(switchTab).not.toHaveBeenCalled();
    });
});

describe("LoginManager.showLoginDialog", () => {
    beforeEach(() => {
        loginManager.setDialogOpener(null);
    });

    it("opens the dialog straight away when an opener is registered", () => {
        const opener = vi.fn();
        loginManager.setDialogOpener(opener);

        loginManager.showLoginDialog();

        expect(opener).toHaveBeenCalledTimes(1);
    });

    it("opens the dialog once an opener registers after the request", () => {
        const opener = vi.fn();

        loginManager.showLoginDialog();
        loginManager.setDialogOpener(opener);
        loginManager.setDialogOpener(opener);

        expect(opener).toHaveBeenCalledTimes(1);
    });
});
