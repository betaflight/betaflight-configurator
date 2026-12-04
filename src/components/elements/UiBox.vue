<template>
    <div
        data-ui-box
        class="relative rounded-lg border-2"
        :class="[
            !collapsible || isOpen ? (highlight ? typeClass.box : 'border-neutral-500/30') : 'border-transparent',
            title ? 'mt-3' : '',
        ]"
    >
        <div
            v-if="title"
            data-ui-box-toggle
            :class="[
                'flex gap-2 items-center w-fit p-1 px-3 rounded-full text-[13px] font-semibold translate-y-[-50%]',
                // Collapsed, the pill is all the box holds, so it sits in flow to give the box its
                // size; ml-4 and the translate keep it where the absolute legend sits when open.
                collapsed ? 'ml-4' : 'absolute top-0 left-4',
                typeClass.pill,
                collapsible ? 'cursor-pointer select-none' : '',
                $slots.actions ? 'max-w-[calc(100%-6.5rem)] *:shrink-0' : '',
            ]"
            :role="collapsible ? 'button' : undefined"
            :tabindex="collapsible ? 0 : undefined"
            :aria-expanded="collapsible ? isOpen : undefined"
            @click="collapsible && toggle()"
            @keydown.enter.space.prevent="collapsible && toggle()"
        >
            <UIcon
                v-if="collapsible"
                :name="isOpen ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
                class="size-4"
            />
            <span :class="{ 'min-w-0 shrink! truncate': $slots.actions }">{{ title }}</span>
            <slot name="title"></slot>
            <HelpIcon v-if="help" :text="help" />
        </div>
        <!-- Outside the title pill so its controls don't toggle collapse. -->
        <div
            v-if="$slots.actions && (!collapsible || isOpen)"
            data-ui-box-actions
            :class="[
                'flex gap-0.5 items-center p-0.5 rounded-full absolute top-0 right-4 translate-y-[-50%]',
                typeClass.pill,
            ]"
        >
            <slot name="actions"></slot>
        </div>
        <div
            v-show="!collapsible || isOpen"
            :class="`flex flex-col ${padding ? 'p-3' : 'rounded-lg overflow-hidden p-0!'} gap-2 ${title ? 'pt-6' : ''}`"
        >
            <slot></slot>
        </div>
    </div>
</template>

<script setup lang="ts">
import { ref, computed } from "vue";
import HelpIcon from "./HelpIcon.vue";

const props = defineProps({
    title: {
        type: String,
        required: false,
    },
    help: {
        type: String,
        default: null,
        required: false,
    },
    type: {
        type: String,
        default: "default",
        required: false,
        validator: (value: unknown) => {
            return typeof value === "string" && ["default", "success", "warning", "error", "neutral"].includes(value);
        },
    },
    highlight: {
        type: Boolean,
        default: false,
        required: false,
    },
    padding: {
        type: Boolean,
        default: true,
        required: false,
    },
    collapsible: {
        type: Boolean,
        default: false,
    },
    defaultOpen: {
        type: Boolean,
        default: true,
    },
});

const isOpen = ref(props.defaultOpen);
function toggle() {
    isOpen.value = !isOpen.value;
}

const collapsed = computed(() => props.collapsible && !isOpen.value);

const typeClass = computed(() => {
    return (
        {
            default: {
                box: "border-primary bg-primary/15",
                pill: "bg-primary text-black",
            },
            success: {
                box: "border-success bg-success/15",
                pill: "bg-success text-black",
            },
            warning: {
                box: "border-warning bg-warning/15",
                pill: "bg-warning text-black",
            },
            error: {
                box: "border-error bg-error/15",
                pill: "bg-error text-white",
            },
            neutral: {
                box: "border-default bg-default/15",
                pill: "bg-elevated text-highlighted",
            },
        }[props.type] || {
            box: "border-primary bg-primary/15",
            pill: "bg-primary text-black",
        }
    );
});
</script>
