<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref } from 'vue'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import { t } from '@renderer/utils/translate'
import {
  getTrackColorDisplayLabel,
  getTrackColorTooltipLabel
} from '@renderer/utils/trackAttributesEdit'
import {
  TRACK_COLOR_DEFINITIONS,
  getTrackColorCssVar,
  normalizeTrackColorId,
  type TrackColorId
} from '@shared/trackAttributes'

const props = withDefaults(
  defineProps<{
    colorId?: number
    colorName?: string
    editable?: boolean
    compact?: boolean
    showLabel?: boolean
    showEmptyReadonly?: boolean
  }>(),
  {
    colorId: 0,
    colorName: undefined,
    editable: false,
    compact: false,
    showLabel: false,
    showEmptyReadonly: false
  }
)

const emit = defineEmits<{
  change: [colorId: TrackColorId]
  popoverOpenChange: [open: boolean]
}>()

const normalizedColorId = computed<TrackColorId>(() => normalizeTrackColorId(props.colorId))
const activeCssColor = computed(() => getTrackColorCssVar(normalizedColorId.value))
const displayLabel = computed(() =>
  getTrackColorDisplayLabel(normalizedColorId.value, props.colorName)
)

const triggerRef = ref<HTMLElement | null>(null)
const popoverRef = ref<HTMLElement | null>(null)
const isHovered = ref(false)
const popoverOpen = ref(false)
const popoverPos = ref({ top: -9999, left: -9999 })

const tooltipText = computed(() => {
  if (!isHovered.value || popoverOpen.value) return ''
  if (props.editable) {
    if (normalizedColorId.value > 0) {
      return `${getTrackColorTooltipLabel(normalizedColorId.value, props.colorName)} · ${t('trackAttributes.clickToPickColor')}`
    }
    return t('trackAttributes.clickToPickColor')
  }
  if (normalizedColorId.value > 0) {
    return `${getTrackColorTooltipLabel(normalizedColorId.value, props.colorName)} · ${t('trackAttributes.readOnlyHint')}`
  }
  if (props.showEmptyReadonly) {
    return `${t('trackAttributes.colors.none')} · ${t('trackAttributes.readOnlyHint')}`
  }
  return ''
})

async function updatePopoverPosition() {
  if (!popoverOpen.value || !triggerRef.value) return
  await nextTick()
  const anchor = triggerRef.value.getBoundingClientRect()
  const menu = popoverRef.value
  const menuW = menu?.offsetWidth || 168
  const menuH = menu?.offsetHeight || 244
  const pad = 8
  let left = anchor.left
  if (left + menuW > window.innerWidth - pad) {
    left = Math.max(pad, window.innerWidth - menuW - pad)
  }
  let top = anchor.bottom + 4
  if (top + menuH > window.innerHeight - pad) {
    top = Math.max(pad, anchor.top - menuH - 4)
  }
  popoverPos.value = { top, left }
}

function handleGlobalPointerDown(event: PointerEvent) {
  if (!popoverOpen.value) return
  const target = event.target as Node | null
  if (target && (popoverRef.value?.contains(target) || triggerRef.value?.contains(target))) {
    return
  }
  closePopover(false)
}

function handleGlobalDismiss() {
  if (popoverOpen.value) {
    closePopover(false)
  }
}

function attachGlobalListeners() {
  window.addEventListener('pointerdown', handleGlobalPointerDown, true)
  window.addEventListener('resize', handleGlobalDismiss)
  window.addEventListener('blur', handleGlobalDismiss)
  window.addEventListener('scroll', handleGlobalDismiss, true)
}

function detachGlobalListeners() {
  window.removeEventListener('pointerdown', handleGlobalPointerDown, true)
  window.removeEventListener('resize', handleGlobalDismiss)
  window.removeEventListener('blur', handleGlobalDismiss)
  window.removeEventListener('scroll', handleGlobalDismiss, true)
}

function openPopover() {
  if (!props.editable) return
  if (popoverOpen.value) {
    closePopover(true)
    return
  }
  popoverOpen.value = true
  emit('popoverOpenChange', true)
  attachGlobalListeners()
  void updatePopoverPosition().then(() => {
    const selected =
      popoverRef.value?.querySelector<HTMLElement>('.track-color-option.is-active') ??
      popoverRef.value?.querySelector<HTMLElement>('.track-color-option')
    selected?.focus({ preventScroll: true })
  })
}

function closePopover(restoreFocus = false) {
  if (!popoverOpen.value) return
  popoverOpen.value = false
  emit('popoverOpenChange', false)
  detachGlobalListeners()
  if (restoreFocus) {
    triggerRef.value?.focus({ preventScroll: true })
  }
}

function selectColor(id: TrackColorId) {
  if (!props.editable) return
  const next: TrackColorId = normalizedColorId.value === id ? 0 : id
  emit('change', next)
  closePopover(true)
}

function handlePopoverKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closePopover(true)
    return
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const items = Array.from(
    popoverRef.value?.querySelectorAll<HTMLButtonElement>('.track-color-option') ?? []
  )
  if (!items.length) return
  event.preventDefault()
  event.stopPropagation()
  const idx = items.findIndex((el) => el === document.activeElement)
  const delta = event.key === 'ArrowDown' ? 1 : -1
  const nextIdx = idx < 0 ? 0 : (idx + delta + items.length) % items.length
  items[nextIdx]?.focus({ preventScroll: true })
}

onUnmounted(() => {
  detachGlobalListeners()
})
</script>

<template>
  <button
    v-if="editable"
    ref="triggerRef"
    type="button"
    class="track-color-trigger is-editable"
    :class="{
      'is-compact': compact,
      'is-empty': normalizedColorId === 0,
      'is-open': popoverOpen,
      'has-label': showLabel && normalizedColorId > 0
    }"
    :aria-label="t('trackAttributes.setColor')"
    :aria-expanded="popoverOpen"
    aria-haspopup="listbox"
    @mousedown.stop
    @dblclick.stop
    @click.stop="openPopover"
    @mouseenter="isHovered = true"
    @mouseleave="isHovered = false"
    @focus="isHovered = true"
    @blur="isHovered = false"
  >
    <span
      class="track-color-dot"
      :class="{ 'is-empty': normalizedColorId === 0 }"
      :style="activeCssColor ? { backgroundColor: activeCssColor } : undefined"
      aria-hidden="true"
    />
    <span v-if="showLabel && displayLabel" class="track-color-label">{{ displayLabel }}</span>
  </button>
  <span
    v-else-if="normalizedColorId > 0 || showEmptyReadonly"
    ref="triggerRef"
    class="track-color-trigger is-readonly"
    :class="{
      'is-compact': compact,
      'is-empty': normalizedColorId === 0,
      'has-label': showLabel && normalizedColorId > 0
    }"
    @mouseenter="isHovered = true"
    @mouseleave="isHovered = false"
  >
    <span
      class="track-color-dot"
      :class="{ 'is-empty': normalizedColorId === 0 }"
      :style="activeCssColor ? { backgroundColor: activeCssColor } : undefined"
      aria-hidden="true"
    />
    <span v-if="showLabel && displayLabel" class="track-color-label">{{ displayLabel }}</span>
  </span>
  <span v-else class="track-color-empty-dash" aria-hidden="true">-</span>

  <bubbleBox v-if="triggerRef && tooltipText" :dom="triggerRef" :title="tooltipText" />

  <Teleport to="body">
    <div
      v-if="popoverOpen"
      ref="popoverRef"
      data-track-color-popover="true"
      class="track-color-popover unselectable"
      role="listbox"
      :aria-label="t('trackAttributes.setColor')"
      :style="{ top: `${popoverPos.top}px`, left: `${popoverPos.left}px` }"
      @mousedown.stop
      @click.stop
      @keydown="handlePopoverKeydown"
    >
      <button
        v-for="def in TRACK_COLOR_DEFINITIONS"
        :key="def.id"
        type="button"
        class="track-color-option"
        :class="{ 'is-active': normalizedColorId === def.id }"
        role="option"
        :aria-selected="normalizedColorId === def.id"
        @click="selectColor(def.id)"
      >
        <span
          class="track-color-dot"
          :style="{ backgroundColor: `var(${def.cssVar})` }"
          aria-hidden="true"
        />
        <span class="track-color-option-text">
          {{
            normalizedColorId === def.id && colorName
              ? getTrackColorDisplayLabel(def.id, colorName)
              : t(def.i18nKey)
          }}
        </span>
        <span
          v-if="normalizedColorId === def.id"
          class="track-color-option-check"
          aria-hidden="true"
          >✓</span
        >
      </button>
      <div class="track-color-divider" role="separator" />
      <button
        type="button"
        class="track-color-option"
        :class="{ 'is-active': normalizedColorId === 0 }"
        role="option"
        :aria-selected="normalizedColorId === 0"
        @click="selectColor(0)"
      >
        <span class="track-color-dot is-empty" aria-hidden="true" />
        <span class="track-color-option-text">{{
          normalizedColorId > 0 ? t('trackAttributes.clearColor') : t('trackAttributes.colors.none')
        }}</span>
        <span v-if="normalizedColorId === 0" class="track-color-option-check" aria-hidden="true"
          >✓</span
        >
      </button>
    </div>
  </Teleport>
</template>

<style lang="scss" scoped>
.track-color-trigger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  min-width: 0;
  height: 20px;
  padding: 0 4px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 12px;
  line-height: 1;
  vertical-align: middle;

  &.is-compact {
    height: 18px;
    padding: 0 3px;
  }

  &.is-editable {
    cursor: pointer;

    &.is-empty:not(:hover):not(.is-open) {
      opacity: 0.5;
    }

    &:hover,
    &.is-open {
      background: color-mix(in srgb, var(--text) 10%, transparent);
      border-color: var(--border);
    }

    &:focus-visible {
      outline: 1.5px solid var(--accent);
      outline-offset: 0;
    }
  }
}

.track-color-dot {
  width: 11px;
  height: 11px;
  border-radius: 50%;
  flex: 0 0 11px;
  box-sizing: border-box;
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.22);

  &.is-empty {
    background: transparent;
    box-shadow: inset 0 0 0 1.5px var(--text-weak);
  }
}

.track-color-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.track-color-empty-dash {
  color: var(--text-weak);
  font-family: var(--font-mono);
  font-size: 12px;
}

.track-color-popover {
  position: fixed;
  z-index: var(--z-popover);
  min-width: 152px;
  max-width: 220px;
  padding: 4px;
  border-radius: 6px;
  border: 1px solid var(--border-strong, var(--border));
  background: var(--bg-elev);
  color: var(--text);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.36);
  display: flex;
  flex-direction: column;
  gap: 1px;
}

:global(.theme-light) .track-color-popover {
  box-shadow:
    0 10px 26px rgba(15, 23, 42, 0.14),
    0 2px 8px rgba(15, 23, 42, 0.08);
}

.track-color-option {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;

  &:hover {
    background: var(--accent);
    color: #ffffff;

    .track-color-dot.is-empty {
      box-shadow: inset 0 0 0 1.5px rgba(255, 255, 255, 0.85);
    }
  }

  &:focus-visible {
    outline: 1.5px solid var(--accent);
    outline-offset: -1.5px;
  }

  &.is-active:not(:hover) {
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    font-weight: 600;
  }
}

.track-color-option-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.track-color-option-check {
  flex: 0 0 auto;
  font-size: 11px;
}

.track-color-divider {
  height: 1px;
  margin: 3px 4px;
  background: var(--border);
}
</style>
