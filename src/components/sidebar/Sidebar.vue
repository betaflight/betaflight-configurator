<template>
    <UNavigationMenu
        :items="visibleItems"
        orientation="vertical"
        :collapsed="isCompact"
        tooltip
        :ui="navMenuUi"
        class="sidebar-nav pb-2"
    />
    <div
        class="flex flex-row gap-1 border-t border-default pt-2 mt-auto items-center flex-wrap"
        :class="{ 'sidebar-footer--compact': isCompact }"
    >
        <UTooltip :text="`${t('settingsSearchTitle')} (Ctrl/Cmd + K)`" :delay-duration="300">
            <UButton
                icon="i-lucide-search"
                variant="ghost"
                color="neutral"
                square
                :aria-label="t('settingsSearchTitle')"
                @click="settingsSearchOpen = true"
                size="xs"
                :class="{ 'mr-auto': !isCompact }"
            />
        </UTooltip>
        <UTooltip :text="$t('sidebarSettingsMenu')" :delay-duration="300">
            <UDropdownMenu
                :items="settingsMenuItems"
                :content="{ side: 'top', align: isCompact ? 'start' : 'end' }"
                :ui="{ content: 'z-3001' }"
            >
                <UButton
                    icon="i-lucide-settings"
                    variant="ghost"
                    color="neutral"
                    square
                    :aria-label="$t('sidebarSettingsMenu')"
                    size="xs"
                />
            </UDropdownMenu>
        </UTooltip>
        <UserSession :is-compact="isCompact" />
    </div>
    <Teleport defer to="#mobile_menu_target">
        <UDropdownMenu
            @update:open="updateMobileMenuHeight"
            :items="mobileMenuItems"
            :content="{
                side: 'top',
                align: 'start',
                sideOffset: 8,
                reference: mobileStatusBar ?? undefined,
                avoidCollisions: false,
            }"
            :ui="{ content: 'z-3001 max-h-[var(--mobile-menu-available-height)] overflow-y-auto' }"
        >
            <UButton
                icon="i-lucide-ellipsis"
                variant="ghost"
                color="neutral"
                square
                :aria-label="t('sidebarSettingsMenu')"
            />
        </UDropdownMenu>
    </Teleport>
    <SettingsSearch v-model="settingsSearchOpen" :expert-mode="expertModeOn" @select="onSettingSelected" />
    <OptionsDialog v-model="optionsOpen" />
</template>

<script setup lang="ts">
import { computed, inject, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useTranslation } from "i18next-vue";
import UserSession from "@/components/user-session/UserSession.vue";
import type { DropdownMenuItem } from "@nuxt/ui";
import { useVisibleTabs } from "./useVisibleTabs";
import { useNavigationStore } from "@/stores/navigation";
import { vueTabState } from "@/js/vue_tab_mounter.js";
import { navigateToTab } from "@/js/tab_switch.js";
import { TABS } from "@/js/tab_adapters";
import DarkTheme, { setDarkTheme } from "@/js/DarkTheme";
import { get as getConfig, set as setConfig } from "@/js/ConfigStorage";
import { applyExpertMode } from "@/js/utils/applyExpertMode";
import { isExpertModeEnabled } from "@/js/utils/isExpertModeEnabled";
import { EventBus } from "@/components/eventBus";
import OptionsDialog from "@/components/dialogs/OptionsDialog.vue";
import SettingsSearch from "@/components/settings-search/SettingsSearch.vue";
import type { SettingsSearchEntry } from "virtual:settings-search-index";

const { t } = useTranslation();
const settingsSearchOpen = ref(false);
const mobileStatusBar = ref<HTMLElement | null>(null);
let mobileBarObserver: ResizeObserver | undefined;
function updateMobileMenuHeight() {
    const scale = Number.parseFloat(getComputedStyle(document.body).getPropertyValue("--ui-scale")) || 1;
    document.documentElement.style.setProperty(
        "--mobile-menu-available-height",
        `${Math.max(0, (mobileStatusBar.value?.getBoundingClientRect().top ?? 0) / scale - 16)}px`,
    );
}

function onSettingsSearchShortcut(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.code === "KeyK") {
        event.preventDefault();
        settingsSearchOpen.value = true;
    }
}
const sidebarExpanded = inject("sidebarExpanded", ref(true));
const closeMobileSidebar = inject("closeMobileSidebar", () => {});
const isCompact = computed(() => !sidebarExpanded.value);
const navMenuUi = computed(() => {
    const linkBase = "data-active:before:bg-primary/10 cursor-pointer";
    return {
        link: isCompact.value ? `${linkBase} justify-center` : linkBase,
    };
});
const activeItems = useVisibleTabs();

const visibleItems = computed(() =>
    activeItems.value.map((item) => ({
        label: t(item.i18n),
        icon: item.icon,
        active: vueTabState.activeTabName === (item.tab ?? item.key),
        tooltip: { text: t(item.i18n) },
        onSelect: (event?: Event) => {
            event?.preventDefault?.();
            void navigateToTab(item.tab ?? item.key, { mode: item.mode, label: t(item.i18n) });
            closeMobileSidebar();
        },
    })),
);

// Options dialog
const optionsOpen = ref(false);
const navigationStore = useNavigationStore();
watch(
    () => navigationStore.optionsDialogOpen,
    (val) => {
        if (val) {
            optionsOpen.value = true;
            navigationStore.optionsDialogOpen = false;
        }
    },
);

const settingsMenuItems = computed<DropdownMenuItem[][]>(() => [
    [
        { label: t("tabOptions"), icon: "i-lucide-sliders-horizontal", onSelect: () => (optionsOpen.value = true) },
        {
            label: t("tabLog"),
            icon: "i-lucide-file-text",
            onSelect: () => (navigationStore.logPanelOpen = !navigationStore.logPanelOpen),
        },
    ],
    [
        {
            label: t("sidebarToggleDarkMode"),
            icon: isDark.value ? "i-lucide-sun" : "i-lucide-moon",
            onSelect: (event: Event) => {
                event.preventDefault();
                toggleDarkMode();
            },
        },
        {
            label: t("sidebarToggleExpertMode"),
            icon: "i-lucide-wrench",
            type: "checkbox",
            checked: expertModeOn.value,
            onSelect: (event: Event) => {
                event.preventDefault();
                toggleExpertMode();
            },
        },
    ],
]);

const mobileMenuItems = computed<DropdownMenuItem[][]>(() => [
    [{ label: t("settingsSearchTitle"), icon: "i-lucide-search", onSelect: () => (settingsSearchOpen.value = true) }],
    ...settingsMenuItems.value,
]);

// Re-sync isDark when the options dialog closes (user may have changed dark theme there).
watch(optionsOpen, (open) => {
    if (!open) {
        isDark.value = DarkTheme.enabled;
    }
});

// Dark mode toggle — seed from DarkTheme.configSetting (not reactive, update explicitly)
const isDark = ref(DarkTheme.enabled);

async function focusSetting(setting: SettingsSearchEntry) {
    let subtabSelected = !setting.subtab;

    for (let attempt = 0; attempt < 30; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 100));

        if (!subtabSelected) {
            const tabComponent = TABS[setting.tab]?._vueComponent as
                { selectSubtab?: (subtab: string) => void } | undefined;

            if (setting.subtab && typeof tabComponent?.selectSubtab === "function") {
                tabComponent.selectSubtab(setting.subtab);
                subtabSelected = true;
                continue;
            }
        }

        const rows = [...document.querySelectorAll<HTMLElement>("[data-setting-search-id]")];
        const target = rows.find((row) => row.dataset.settingSearchId === setting.searchId);

        if (!target) {
            continue;
        }

        let expandedUiBox = false;
        for (
            let uiBox = target.closest<HTMLElement>("[data-ui-box]");
            uiBox;
            uiBox = uiBox.parentElement?.closest<HTMLElement>("[data-ui-box]") ?? null
        ) {
            const toggle = uiBox.querySelector<HTMLElement>(':scope > [data-ui-box-toggle][aria-expanded="false"]');

            if (toggle) {
                toggle.click();
                expandedUiBox = true;
            }
        }

        if (expandedUiBox || target.offsetParent === null) {
            continue;
        }

        target.scrollIntoView({
            behavior: "smooth",
            block: "center",
        });

        // Rows are not focusable by default; make only this one focusable for the jump.
        if (!target.hasAttribute("tabindex")) {
            target.setAttribute("tabindex", "-1");
            target.addEventListener("blur", () => target.removeAttribute("tabindex"), { once: true });
        }

        target.focus({ preventScroll: true });

        target.animate(
            [
                { boxShadow: "0 0 0 0 transparent" },
                { boxShadow: "0 0 0 3px var(--ui-primary)" },
                { boxShadow: "0 0 0 0 transparent" },
            ],
            {
                duration: 600,
                iterations: 3,
                easing: "ease-out",
            },
        );

        return;
    }
}

function onSettingSelected(setting: SettingsSearchEntry) {
    const item = activeItems.value.find((sidebarItem) => (sidebarItem.tab ?? sidebarItem.key) === setting.tab);

    if (!item) {
        return;
    }

    closeMobileSidebar();
    void navigateToTab(setting.tab, { mode: item.mode, label: t(item.i18n) }).then((opened) => {
        if (opened) {
            void focusSetting(setting);
        }
    });
}

function toggleDarkMode() {
    const colorTheme = getConfig("colorTheme", "yellow").colorTheme ?? "yellow";
    if (colorTheme === "contrast") {
        return;
    }
    const newValue = isDark.value ? 1 : 0;
    isDark.value = !isDark.value;
    setDarkTheme(newValue);
    setConfig({ darkTheme: newValue });
}

// Expert mode toggle — reactive via EventBus
const expertModeOn = ref(isExpertModeEnabled());

const onExpertModeChange = (enabled: boolean) => {
    expertModeOn.value = enabled;
};

function toggleExpertMode() {
    applyExpertMode(!expertModeOn.value);
}

onMounted(async () => {
    await nextTick();
    mobileStatusBar.value = document.getElementById("status-bar");
    if (mobileStatusBar.value) {
        mobileBarObserver = new ResizeObserver(updateMobileMenuHeight);
        mobileBarObserver.observe(mobileStatusBar.value);
    }
    window.addEventListener("resize", updateMobileMenuHeight);
    updateMobileMenuHeight();
    expertModeOn.value = isExpertModeEnabled();
    isDark.value = DarkTheme.enabled;
    EventBus.$on("expert-mode-change", onExpertModeChange);
    window.addEventListener("keydown", onSettingsSearchShortcut);
});

onUnmounted(() => {
    mobileBarObserver?.disconnect();
    document.documentElement.style.removeProperty("--mobile-menu-available-height");
    window.removeEventListener("resize", updateMobileMenuHeight);
    EventBus.$off("expert-mode-change", onExpertModeChange);
    window.removeEventListener("keydown", onSettingsSearchShortcut);
});
</script>

<style lang="less">
/* Both rules style this component's own two root elements, by classes nothing else uses. */
.sidebar-nav {
    width: 100%;
}

.sidebar-footer--compact {
    flex-direction: column;
    align-items: center;
}
</style>
