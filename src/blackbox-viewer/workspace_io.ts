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

import FileSystem from "../js/FileSystem";
import { loadHeaderLayout, saveHeaderLayout, type HeaderLayout } from "./header_layout";
import type { GraphPanelConfig } from "./stores/graph";
import type { WorkspaceList } from "./stores/workspace";
import { LEGACY_CHART_UNITS, parseChartUnits, rescaleGraphBounds, type ChartUnits } from "./display_units";

// Version 2 files may carry `chartUnits`: optional, so older viewers, which ignore it, still import them.
const WORKSPACE_EXPORT_VERSION = 2;

/** The pre-title format: one graph config per slot. */
interface LegacyWorkspaces {
    graphConfig: Array<GraphPanelConfig[] | null | undefined>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isHeaderLayout(value: unknown): value is HeaderLayout | undefined {
    if (value === undefined) {
        return true;
    }
    if (!isPlainObject(value)) {
        return false;
    }
    return ["hiddenGroups", "hiddenFields", "paneOrder"].every(
        (key) => Object.hasOwn(value, key) && Array.isArray(value[key]),
    );
}

const isOptional = (value: unknown, check: (value: unknown) => boolean) => value === undefined || check(value);

/** A range, as a field's curve and its default hold it: an object whose bounds, if any, are numbers. */
function isRange(value: unknown): boolean {
    return (
        isPlainObject(value) &&
        isOptional(value.min, (min) => typeof min === "number") &&
        isOptional(value.max, (max) => typeof max === "number")
    );
}

/** A curve or a default: an object, with its range (if any) a range. */
function isRangeHolder(value: unknown): boolean {
    return isPlainObject(value) && isOptional(value.MinMax, isRange);
}

function isGraphField(value: unknown): boolean {
    return (
        isPlainObject(value) &&
        typeof value.name === "string" &&
        isOptional(value.curve, isRangeHolder) &&
        isOptional(value.default, isRangeHolder)
    );
}

/**
 * A graph config: panels that are objects, each with its fields (if any) as objects whose curve and default
 * ranges are well formed. That is as far as the workspace upgrade and the unit conversion walk; deeper
 * than this the contents are trusted.
 */
function isGraphConfig(value: unknown): value is GraphPanelConfig[] {
    return (
        Array.isArray(value) &&
        value.every(
            (panel: unknown) =>
                isPlainObject(panel) &&
                isOptional(panel.fields, (fields) => Array.isArray(fields) && fields.every(isGraphField)),
        )
    );
}

function isWorkspaceList(value: unknown): value is WorkspaceList {
    return (
        Array.isArray(value) &&
        value.every(
            (workspace: unknown) =>
                workspace === null || (isPlainObject(workspace) && isGraphConfig(workspace.graphConfig)),
        )
    );
}

function reportInvalidWorkspace(error: unknown): void {
    console.error("Failed to load workspace file:", error);
    globalThis.alert("Invalid workspace file. No settings were changed.");
}

export function upgradeWorkspaceFormat(oldFormat: WorkspaceList | LegacyWorkspaces): WorkspaceList {
    if (!("graphConfig" in oldFormat) || !oldFormat.graphConfig) {
        return oldFormat as WorkspaceList;
    }

    const newFormat: WorkspaceList = [];

    oldFormat.graphConfig.forEach((element, id) => {
        if (element) {
            let title = "Unnamed";
            if (element.length > 0) {
                title = element[0].label;
            }

            newFormat[id] = {
                title: title,
                graphConfig: element,
            };
        } else {
            newFormat[id] = null;
        }
    });

    return newFormat;
}

/** `chartUnits` are the units the workspaces' graph bounds are in, recorded so an import can convert them. */
export async function saveWorkspaces(
    workspaceGraphConfigs: unknown,
    file?: string,
    chartUnits?: ChartUnits,
): Promise<void> {
    if (!isWorkspaceList(workspaceGraphConfigs)) {
        return;
    }

    // Built before the first await: while the dialog is open the units can change, which rescales the
    // bounds in place, and the file must record the units its bounds are in.
    const data = JSON.stringify(
        {
            version: WORKSPACE_EXPORT_VERSION,
            workspaces: workspaceGraphConfigs,
            headerLayout: loadHeaderLayout(),
            ...(chartUnits && { chartUnits }),
        },
        undefined,
        4,
    );

    // Open the save dialog first to keep the export button's user gesture, then
    // write through the shared FileSystem wrapper. The blackbox-viewer subsystem
    // is English-only for now, so the description is a plain string.
    let handle;
    try {
        handle = await FileSystem.pickSaveFile(
            file || "workspaces.json",
            "Workspaces file",
            ".json",
            "blackbox-workspace-file",
        );
    } catch (error) {
        if ((error as { name?: unknown } | null)?.name === "AbortError") {
            return; // user cancelled the dialog
        }
        console.error("Failed to open save dialog for workspaces export:", error);
        return;
    }

    if (!handle) {
        return;
    }

    try {
        await FileSystem.writeFile(handle, data);
    } catch (error) {
        console.error("Failed to write workspaces file:", error);
    }
}

/**
 * `chartUnits` gives the units the viewer keeps graph bounds in; given, the imported bounds are converted
 * to them from the units the file records, or from the old defaults for a file that records none. It is
 * read once the file is in, as the units can change while it is read.
 */
export async function loadWorkspaces(
    file: Pick<File, "text">,
    workspaceStore: { workspaceGraphConfigs: WorkspaceList },
    onSwitchWorkspace: (workspaces: WorkspaceList, id: number) => void,
    chartUnits?: () => ChartUnits,
): Promise<void> {
    let parsed: unknown;
    try {
        parsed = JSON.parse(await file.text());
    } catch (error) {
        reportInvalidWorkspace(error);
        return;
    }
    const tmp = parsed;

    const isVersioned = isPlainObject(tmp) && (Object.hasOwn(tmp, "version") || Object.hasOwn(tmp, "workspaces"));
    const isLegacy = isPlainObject(tmp) && Array.isArray(tmp.graphConfig);
    if (isVersioned && (tmp.version !== WORKSPACE_EXPORT_VERSION || !isWorkspaceList(tmp.workspaces))) {
        reportInvalidWorkspace(new Error("Invalid workspace file structure"));
        return;
    }
    const fileUnits =
        isVersioned && tmp.chartUnits !== undefined ? parseChartUnits(tmp.chartUnits) : LEGACY_CHART_UNITS;
    if (!fileUnits) {
        reportInvalidWorkspace(new Error("Invalid workspace chart units"));
        return;
    }
    if (isVersioned && !isHeaderLayout(tmp.headerLayout)) {
        reportInvalidWorkspace(new Error("Invalid workspace header layout"));
        return;
    }
    if (!isVersioned && !isLegacy && !isWorkspaceList(tmp)) {
        reportInvalidWorkspace(new Error("Unsupported workspace file structure"));
        return;
    }
    if (
        isLegacy &&
        !(tmp.graphConfig as unknown[]).every((graphConfig) => graphConfig === null || isGraphConfig(graphConfig))
    ) {
        reportInvalidWorkspace(new Error("Invalid original workspace file structure"));
        return;
    }

    // The checks above leave a versioned file, a legacy one, or a bare workspace list. A file
    // can claim to be both versioned and legacy; its workspace list then passes through the
    // upgrade unchanged, as it always has.
    let workspaces = tmp as WorkspaceList | LegacyWorkspaces;
    if (isVersioned) {
        workspaces = tmp.workspaces as WorkspaceList;
    }
    // The checks above cover what this walks; should a file still get past them, it is reported as
    // invalid like any other, before anything is applied.
    try {
        if (isLegacy) {
            workspaces = upgradeWorkspaceFormat(workspaces);
        }
        if (chartUnits) {
            rescaleGraphBounds(
                (workspaces as WorkspaceList).map((workspace) => workspace?.graphConfig),
                fileUnits,
                chartUnits(),
            );
        }
    } catch (error) {
        reportInvalidWorkspace(error);
        return;
    }
    if (isLegacy) {
        globalThis.alert("Old Workspace format. Upgrading...");
    }
    // Applied last, once nothing else can fail, so a file that fails does not change the header.
    if (isVersioned && tmp.headerLayout) {
        saveHeaderLayout(tmp.headerLayout);
    }
    workspaceStore.workspaceGraphConfigs = workspaces as WorkspaceList;
    onSwitchWorkspace(workspaceStore.workspaceGraphConfigs, 1);
    globalThis.alert("Workspaces Loaded");
}
