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

import { onMounted, onUnmounted, ref, type Ref } from "vue";
import { initMap, type MapLayer } from "../js/utils/map";
import { ipCoordinates } from "../js/utils/ipGeolocation";
import { useMapViewport } from "./useMapViewport";

export type LocatedMapInstance = ReturnType<typeof initMap>;

export interface LocatedMapOptions {
    /** Zoom level 15 shows about one nautical mile (1852 m) across. */
    zoom?: number;
    layer?: MapLayer;
    /** Adds the caller's layers and handlers once the map exists; the loading state clears after it. */
    onReady: (instance: LocatedMapInstance) => void;
}

// Final fallback coordinates (Sydney Harbour Bridge, Australia)
const FALLBACK_LAT = -33.8523;
const FALLBACK_LON = 151.2108;

/**
 * An OpenLayers map centred where the user is: the browser's location, else the consent-gated IP
 * lookup, else a fixed point. Shared by the Flight Plan and MAVLink guided maps. Bind `mapRef` to the
 * map element and `mapContainerRef` to the element that fullscreens and resizes with it.
 */
export function useLocatedMap(options: LocatedMapOptions) {
    const mapRef = ref<HTMLElement | null>(null);
    const mapContainerRef = ref<HTMLElement | null>(null);
    // A Ref<T> rather than ref<T>()'s inferred type, which unwraps the OpenLayers classes into
    // structural copies that no longer match OpenLayers' own signatures.
    const mapInstance = ref(null) as Ref<LocatedMapInstance | null>;
    const isLoading = ref(true);
    const viewport = useMapViewport(mapContainerRef, () => mapInstance.value?.map);

    const initializeMapAtLocation = (latitude: number, longitude: number, logMessage: string) => {
        // Location lookups resolve asynchronously; the tab may have been left by then.
        if (!mapRef.value) {
            return;
        }
        mapInstance.value = initMap({
            target: mapRef.value,
            defaultZoom: options.zoom ?? 15,
            defaultLat: latitude,
            defaultLon: longitude,
            defaultLayer: options.layer ?? "satellite",
        });

        console.log(logMessage);
        options.onReady(mapInstance.value);
        isLoading.value = false;
    };

    // Browser location was unavailable: try the consent-gated IP lookup, then the fixed fallback.
    const initializeWithoutBrowserLocation = async () => {
        if (!mapRef.value) {
            return;
        }
        const ipLocation = await ipCoordinates(true);
        if (ipLocation) {
            initializeMapAtLocation(ipLocation.lat, ipLocation.lon, "Map initialized at IP-based location");
        } else {
            initializeMapAtLocation(FALLBACK_LAT, FALLBACK_LON, "Map initialized at final fallback location");
        }
    };

    onMounted(() => {
        if (!mapRef.value) {
            console.error("Map ref not available");
            return;
        }

        // Attach before the map exists: geolocation makes initialization async, and the
        // observer only needs the container.
        viewport.observeContainer();

        if (!navigator.geolocation) {
            console.warn("Browser geolocation not supported");
            void initializeWithoutBrowserLocation();
            return;
        }

        // prettier-ignore
        navigator.geolocation.getCurrentPosition( // NOSONAR - user-initiated, required for map centering
            (position) => {
                const { latitude, longitude } = position.coords;
                initializeMapAtLocation(latitude, longitude, "Map initialized at browser location");
            },
            (error) => {
                console.warn("Browser geolocation failed:", error.message);
                void initializeWithoutBrowserLocation();
            },
            {
                enableHighAccuracy: true,
                timeout: 5000,
                maximumAge: 0,
            },
        );
    });

    onUnmounted(() => {
        console.log("Cleaning up map");
        viewport.teardown();
        mapInstance.value?.destroy();
    });

    return {
        mapRef,
        mapContainerRef,
        mapInstance,
        isLoading,
        isFullscreen: viewport.isFullscreen,
        toggleFullscreen: viewport.toggleFullscreen,
    };
}
