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
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";

const mocks = vi.hoisted(() => ({
    initMap: vi.fn(),
    ipCoordinates: vi.fn(),
    destroy: vi.fn(),
}));

vi.mock("../../src/js/utils/map", () => ({ initMap: mocks.initMap }));
vi.mock("../../src/js/utils/ipGeolocation", () => ({ ipCoordinates: mocks.ipCoordinates }));

import { useLocatedMap } from "../../src/composables/useLocatedMap";

function mountMap(onReady = vi.fn()) {
    let api!: ReturnType<typeof useLocatedMap>;
    const Host = defineComponent({
        setup() {
            api = useLocatedMap({ zoom: 12, onReady });
            return () => h("div", { ref: api.mapContainerRef }, [h("div", { ref: api.mapRef })]);
        },
    });
    const wrapper = mount(Host, { attachTo: document.body });
    return { wrapper, api: () => api, onReady };
}

function geolocation(result: { lat: number; lon: number } | "fail" | "missing") {
    const getCurrentPosition = vi.fn((ok: PositionCallback, fail: PositionErrorCallback) =>
        result === "fail"
            ? fail({ message: "denied" } as GeolocationPositionError)
            : ok({
                  coords: { latitude: (result as { lat: number }).lat, longitude: (result as { lon: number }).lon },
              } as GeolocationPosition),
    );
    Object.defineProperty(navigator, "geolocation", {
        configurable: true,
        value: result === "missing" ? undefined : { getCurrentPosition },
    });
}

describe("useLocatedMap", () => {
    beforeEach(() => {
        vi.stubGlobal(
            "ResizeObserver",
            class {
                observe() {}
                disconnect() {}
            },
        );
        mocks.initMap.mockReset().mockReturnValue({ map: { updateSize: vi.fn() }, destroy: mocks.destroy });
        mocks.ipCoordinates.mockReset();
        mocks.destroy.mockReset();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("centres on the browser's location, then hands the map over and stops loading", async () => {
        geolocation({ lat: 47.1, lon: 8.5 });
        const { api, onReady } = mountMap();
        await flushPromises();
        expect(mocks.initMap).toHaveBeenCalledWith(
            expect.objectContaining({ defaultLat: 47.1, defaultLon: 8.5, defaultZoom: 12, defaultLayer: "satellite" }),
        );
        expect(onReady).toHaveBeenCalledWith(mocks.initMap.mock.results[0].value);
        expect(api().isLoading.value).toBe(false);
        expect(mocks.ipCoordinates).not.toHaveBeenCalled();
    });

    it("falls back to the IP location when the browser refuses", async () => {
        geolocation("fail");
        mocks.ipCoordinates.mockResolvedValue({ lat: 52.37, lon: 4.9 });
        mountMap();
        await flushPromises();
        expect(mocks.ipCoordinates).toHaveBeenCalledWith(true);
        expect(mocks.initMap).toHaveBeenCalledWith(expect.objectContaining({ defaultLat: 52.37, defaultLon: 4.9 }));
    });

    it("falls back to a fixed point with no location at all", async () => {
        geolocation("missing");
        mocks.ipCoordinates.mockResolvedValue(null);
        mountMap();
        await flushPromises();
        expect(mocks.initMap).toHaveBeenCalledWith(
            expect.objectContaining({ defaultLat: -33.8523, defaultLon: 151.2108 }),
        );
    });

    it("destroys the map on unmount", async () => {
        geolocation({ lat: 1, lon: 2 });
        const { wrapper } = mountMap();
        await flushPromises();
        wrapper.unmount();
        expect(mocks.destroy).toHaveBeenCalledOnce();
    });
});
