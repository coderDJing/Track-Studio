<template>
  <div ref="rootRef" class="color-picker">
    <button
      ref="triggerRef"
      type="button"
      class="color-picker__trigger"
      :class="{ 'color-picker__trigger--active': active }"
      :aria-expanded="isOpen"
      :aria-label="t('theme.accentCustom')"
      :aria-pressed="active"
      @click="togglePanel"
    >
      <span class="color-picker__trigger-fill" :style="{ backgroundColor: normalizedValue }" />
    </button>
    <Teleport :to="rootRef?.closest('dialog') ?? 'body'">
      <transition name="color-picker-fade">
        <div
          v-if="isOpen"
          ref="panelRef"
          class="color-picker__panel"
          :style="panelStyle"
          @click.stop
          @keydown.esc="handlePanelEscape"
          @keydown.tab.prevent="closeAndRefocusTrigger"
        >
          <div
            ref="svRef"
            class="color-picker__sv"
            :style="{ backgroundColor: hueColor }"
            @pointerdown="onSvPointerDown"
          >
            <div class="color-picker__sv-white" />
            <div class="color-picker__sv-black" />
            <div class="color-picker__sv-cursor" :style="svCursorStyle" />
          </div>
          <div ref="hueRef" class="color-picker__hue" @pointerdown="onHuePointerDown">
            <div class="color-picker__hue-cursor" :style="{ left: `${(hsv.h / 360) * 100}%` }" />
          </div>
          <div class="color-picker__row">
            <span class="color-picker__preview" :style="{ backgroundColor: normalizedValue }" />
            <input
              ref="hexInput"
              class="color-picker__hex"
              :class="{ 'is-invalid': hexInvalid }"
              :value="hexDraft"
              :aria-invalid="hexInvalid ? 'true' : undefined"
              spellcheck="false"
              maxlength="7"
              @input="onHexInput"
              @focus="hexFocused = true"
              @blur="onHexBlur"
              @keydown.enter="handleHexEnter"
            />
          </div>
        </div>
      </transition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { t } from '@renderer/utils/translate'
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import { useAnchoredPopover } from '@renderer/composables/useAnchoredPopover'
import { DEFAULT_ACCENT_COLOR, normalizeAccentColor } from '@renderer/utils/accentColor'
import utils from '@renderer/utils/utils'

const props = defineProps({
  modelValue: {
    type: String,
    default: DEFAULT_ACCENT_COLOR
  },
  active: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits<{
  (event: 'update:modelValue', value: string): void
  (event: 'change', value: string): void
}>()

type Hsv = { h: number; s: number; v: number }

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

const hexToHsv = (hex: string): Hsv => {
  const r = parseInt(hex.slice(1, 3), 16) / 255
  const g = parseInt(hex.slice(3, 5), 16) / 255
  const b = parseInt(hex.slice(5, 7), 16) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const delta = max - min
  let h = 0
  if (delta !== 0) {
    if (max === r) h = ((g - b) / delta) % 6
    else if (max === g) h = (b - r) / delta + 2
    else h = (r - g) / delta + 4
    h *= 60
    if (h < 0) h += 360
  }
  return { h, s: max === 0 ? 0 : delta / max, v: max }
}

const hsvToHex = ({ h, s, v }: Hsv): string => {
  const c = v * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = v - c
  let r = 0
  let g = 0
  let b = 0
  if (h < 60) [r, g, b] = [c, x, 0]
  else if (h < 120) [r, g, b] = [x, c, 0]
  else if (h < 180) [r, g, b] = [0, c, x]
  else if (h < 240) [r, g, b] = [0, x, c]
  else if (h < 300) [r, g, b] = [x, 0, c]
  else [r, g, b] = [c, 0, x]
  const toHex = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

const rootRef = ref<HTMLElement | null>(null)
const triggerRef = ref<HTMLButtonElement | null>(null)
const hexInput = ref<HTMLInputElement | null>(null)
const svRef = ref<HTMLElement | null>(null)
const hueRef = ref<HTMLElement | null>(null)
const isOpen = ref(false)
const hexFocused = ref(false)
const svDragging = ref(false)
const hueDragging = ref(false)

const normalizedValue = computed(
  () => normalizeAccentColor(props.modelValue) || DEFAULT_ACCENT_COLOR
)

const hsv = reactive<Hsv>(hexToHsv(normalizedValue.value))
const hexDraft = ref(normalizedValue.value)

watch(normalizedValue, (color) => {
  if (svDragging.value || hueDragging.value) return
  const next = hexToHsv(color)
  hsv.h = next.h
  hsv.s = next.s
  hsv.v = next.v
  if (!hexFocused.value) {
    hexDraft.value = color
  }
})

const panelRef = ref<HTMLElement | null>(null)
const panelStyle = useAnchoredPopover(isOpen, rootRef, panelRef, {
  width: 242,
  maxHeight: () => window.innerHeight - 51,
  center: true
})

const hueColor = computed(() => hsvToHex({ h: hsv.h, s: 1, v: 1 }))

const svCursorStyle = computed(() => ({
  left: `${hsv.s * 100}%`,
  top: `${(1 - hsv.v) * 100}%`
}))

const emitColor = (commit: boolean) => {
  const hex = hsvToHex(hsv)
  hexDraft.value = hex
  emit('update:modelValue', hex)
  if (commit) {
    emittedChangeDuringOpen = true
    emit('change', hex)
  }
}

const hotkeyScope = `color-picker-${uuidV4()}`
let finishDrag: ((mode: 'commit' | 'cancel' | 'abort') => void) | null = null

const bindDrag = (
  targetRef: typeof svRef,
  draggingRef: typeof svDragging,
  update: (event: PointerEvent) => void,
  event: PointerEvent
) => {
  const target = targetRef.value
  if (!target || event.button !== 0 || finishDrag) return
  event.preventDefault()
  const pointerId = event.pointerId
  target.setPointerCapture(pointerId)
  const initial = { ...hsv }
  const listeners = new AbortController()
  const { signal } = listeners
  draggingRef.value = true
  finishDrag = (mode) => {
    finishDrag = null
    listeners.abort()
    draggingRef.value = false
    if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId)
    if (mode === 'abort') return
    if (mode === 'cancel') Object.assign(hsv, initial)
    emitColor(mode === 'commit')
  }
  const finishPointer = (pointer: PointerEvent) => {
    if (pointer.pointerId === pointerId)
      finishDrag?.(pointer.type === 'pointerup' ? 'commit' : 'cancel')
  }
  target.addEventListener(
    'pointermove',
    (move) => {
      if (move.pointerId === pointerId) update(move)
    },
    { signal }
  )
  target.addEventListener('pointerup', finishPointer, { signal })
  target.addEventListener('pointercancel', finishPointer, { signal })
  target.addEventListener('lostpointercapture', finishPointer, { signal })
  window.addEventListener('blur', () => finishDrag?.('cancel'), { signal })
  update(event)
}

const onSvPointerDown = (event: PointerEvent) => {
  bindDrag(
    svRef,
    svDragging,
    (moveEvent) => {
      const rect = svRef.value?.getBoundingClientRect()
      if (!rect || rect.width === 0 || rect.height === 0) return
      hsv.s = clamp01((moveEvent.clientX - rect.left) / rect.width)
      hsv.v = 1 - clamp01((moveEvent.clientY - rect.top) / rect.height)
      emitColor(false)
    },
    event
  )
}

const onHuePointerDown = (event: PointerEvent) => {
  bindDrag(
    hueRef,
    hueDragging,
    (moveEvent) => {
      const rect = hueRef.value?.getBoundingClientRect()
      if (!rect || rect.width === 0) return
      hsv.h = clamp01((moveEvent.clientX - rect.left) / rect.width) * 360
      emitColor(false)
    },
    event
  )
}

let hexEdited = false
let emittedChangeDuringOpen = false
let initialColor = DEFAULT_ACCENT_COLOR
const hexInvalid = ref(false)

const onHexInput = (event: Event) => {
  const raw = (event.target as HTMLInputElement).value.trim()
  hexEdited = true
  hexDraft.value = raw
  const color = normalizeAccentColor(raw.startsWith('#') ? raw : `#${raw}`)
  if (!color) {
    hexInvalid.value = raw.length > 0
    return
  }
  hexInvalid.value = false
  const next = hexToHsv(color)
  hsv.h = next.h
  hsv.s = next.s
  hsv.v = next.v
  emit('update:modelValue', color)
}

const commitHex = (keepInvalidOnEnter = false) => {
  if (!hexEdited) return
  const raw = hexDraft.value.trim()
  const color = normalizeAccentColor(raw.startsWith('#') ? raw : `#${raw}`)
  if (color) {
    hexEdited = false
    hexInvalid.value = false
    const next = hexToHsv(color)
    hsv.h = next.h
    hsv.s = next.s
    hsv.v = next.v
    hexDraft.value = color
    emit('update:modelValue', color)
    emittedChangeDuringOpen = true
    emit('change', color)
  } else if (keepInvalidOnEnter) {
    hexInvalid.value = true
  } else {
    hexEdited = false
    hexInvalid.value = false
    hexDraft.value = normalizedValue.value
  }
}

const onHexBlur = () => {
  hexFocused.value = false
  commitHex(false)
}

const openPanel = () => {
  initialColor = normalizedValue.value
  hexEdited = false
  emittedChangeDuringOpen = false
  hexInvalid.value = false
  const next = hexToHsv(initialColor)
  hsv.h = next.h
  hsv.s = next.s
  hsv.v = next.v
  hexDraft.value = initialColor
  isOpen.value = true
}

watch(
  () => panelStyle.value.visibility,
  (visibility) => {
    if (visibility === 'visible' && isOpen.value) {
      hexInput.value?.focus({ preventScroll: true })
      hexInput.value?.select()
    }
  },
  { flush: 'post' }
)

const closePanel = (commitPending = true) => {
  if (!isOpen.value) return
  if (commitPending) commitHex(false)
  hexInvalid.value = false
  isOpen.value = false
}
const closeAndRefocusTrigger = () => {
  closePanel(true)
  triggerRef.value?.focus({ preventScroll: true })
}
watch(
  isOpen,
  (open) => {
    if (open) {
      utils.setHotkeysScpoe(hotkeyScope)
    } else {
      utils.delHotkeysScope(hotkeyScope)
      finishDrag?.('cancel')
    }
  },
  { flush: 'sync' }
)

const dismissPanel = () => {
  finishDrag?.('abort')
  const shouldEmitRevert = emittedChangeDuringOpen
  hexEdited = false
  emittedChangeDuringOpen = false
  hexInvalid.value = false
  const revert = hexToHsv(initialColor)
  hsv.h = revert.h
  hsv.s = revert.s
  hsv.v = revert.v
  hexDraft.value = initialColor
  emit('update:modelValue', initialColor)
  if (shouldEmitRevert) emit('change', initialColor)
  closePanel(false)
  triggerRef.value?.focus({ preventScroll: true })
}

const handlePanelEscape = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  event.preventDefault()
  event.stopPropagation()
  dismissPanel()
}

const handleHexEnter = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  event.preventDefault()
  commitHex(true)
}

const togglePanel = () => {
  if (isOpen.value) {
    closePanel()
  } else {
    openPanel()
  }
}

const handleGlobalKeydown = (event: KeyboardEvent) => {
  if (!isOpen.value || event.isComposing || event.keyCode === 229 || event.repeat) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    dismissPanel()
  }
}

const handleInteractionOutside = (event: Event) => {
  if (!isOpen.value || !rootRef.value) return
  const target = event.target as Node | null
  if (target && (rootRef.value.contains(target) || panelRef.value?.contains(target))) return
  closePanel()
}

onMounted(() => {
  document.addEventListener('pointerdown', handleInteractionOutside, true)
  window.addEventListener('keydown', handleGlobalKeydown, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handleInteractionOutside, true)
  window.removeEventListener('keydown', handleGlobalKeydown, true)
  if (isOpen.value) utils.delHotkeysScope(hotkeyScope)
  finishDrag?.('abort')
})
</script>

<style scoped lang="scss">
.color-picker {
  position: relative;
  display: inline-flex;
}

.color-picker__trigger {
  position: relative;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 2px solid transparent;
  padding: 0;
  background: conic-gradient(
    #dc2626,
    #ea580c,
    #ca8a04,
    #16a34a,
    #0d9488,
    #0078d4,
    #7c3aed,
    #c026d3,
    #dc2626
  );
  cursor: pointer;
}

.color-picker__trigger--active {
  border-color: var(--text);
}

.color-picker__trigger:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.color-picker__trigger-fill {
  position: absolute;
  inset: 3px;
  border-radius: 50%;
}

.color-picker__panel {
  position: fixed;
  z-index: 79;
  box-sizing: border-box;
  overflow-y: auto;
  padding: 12px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background-color: var(--bg-elev);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.2);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.color-picker__sv {
  position: relative;
  height: 128px;
  flex-shrink: 0;
  border-radius: 6px;
  overflow: hidden;
  cursor: crosshair;
  touch-action: none;
}

.color-picker__sv-white,
.color-picker__sv-black {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.color-picker__sv-white {
  background: linear-gradient(to right, #ffffff, transparent);
}

.color-picker__sv-black {
  background: linear-gradient(to top, #000000, transparent);
}

.color-picker__sv-cursor {
  position: absolute;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid #ffffff;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45);
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.color-picker__hue {
  position: relative;
  height: 10px;
  border-radius: 5px;
  background: linear-gradient(
    to right,
    #ff0000,
    #ffff00,
    #00ff00,
    #00ffff,
    #0000ff,
    #ff00ff,
    #ff0000
  );
  cursor: pointer;
  touch-action: none;
}

.color-picker__hue-cursor {
  position: absolute;
  top: 50%;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid #ffffff;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45);
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.color-picker__row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.color-picker__preview {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: 1px solid var(--border);
  flex: none;
}

.color-picker__hex {
  flex: 1;
  min-width: 0;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background-color: var(--bg, #1b1b1b);
  color: var(--text);
  font-size: 13px;
  font-family: Consolas, 'Courier New', monospace;
  outline: none;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;

  &:hover {
    border-color: var(--accent);
  }

  &:focus {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 25%, transparent);
  }

  &.is-invalid {
    border-color: var(--danger-text, #f48771);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--danger-text, #f48771) 25%, transparent);
  }
}

.color-picker-fade-enter-active,
.color-picker-fade-leave-active {
  transition:
    opacity 0.12s ease,
    transform 0.12s ease;
}

.color-picker-fade-enter-from,
.color-picker-fade-leave-to {
  opacity: 0;
}

.color-picker-fade-enter-from .color-picker__panel,
.color-picker-fade-leave-to .color-picker__panel {
  transform: translateX(-50%) translateY(-4px);
}
</style>
