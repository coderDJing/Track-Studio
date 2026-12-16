<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'
import { KEY_FILTER_OPTIONS } from '@shared/keyDisplay'
import { t } from '@renderer/utils/translate'

defineProps<{ styleName: 'Classic' | 'Camelot'; compact?: boolean }>()
const selected = defineModel<string[]>({ required: true })
const selection = computed(() => new Set(selected.value))
const wheelCenter = 250
function point(radius: number, angle: number) {
  const radians = (angle * Math.PI) / 180
  return {
    x: wheelCenter + radius * Math.sin(radians),
    y: wheelCenter - radius * Math.cos(radians)
  }
}
function sectorPath(number: number, inner: number, outer: number) {
  const start = (number % 12) * 30 - 15
  const end = start + 30
  const a = point(outer, start)
  const b = point(outer, end)
  const c = point(inner, end)
  const d = point(inner, start)
  return `M ${a.x} ${a.y} A ${outer} ${outer} 0 0 1 ${b.x} ${b.y} L ${c.x} ${c.y} A ${inner} ${inner} 0 0 0 ${d.x} ${d.y} Z`
}
function optionGeometry(camelot: string) {
  const number = Number.parseInt(camelot)
  const minor = camelot.endsWith('A')
  return {
    path: sectorPath(number, minor ? 103 : 167, minor ? 164 : 228),
    label: point(minor ? 133.5 : 197.5, (number % 12) * 30),
    marker: point(minor ? 153 : 217, (number % 12) * 30)
  }
}
const wheelOptions = KEY_FILTER_OPTIONS.map((option) => ({
  ...option,
  ...optionGeometry(option.camelot),
  hue: (Number.parseInt(option.camelot) * 30 + 210) % 360
}))
const wheel = useTemplateRef<SVGSVGElement>('wheel')
const activeKey = ref(
  wheelOptions.find((option) => selection.value.has(option.camelot))?.camelot ?? '1A'
)
const hoveredKey = ref<string | null>(null)
const focusVisibleKey = ref<string | null>(null)
const optionByCamelot = new Map(wheelOptions.map((option) => [option.camelot, option]))
const hoveredOption = computed(() =>
  hoveredKey.value ? (optionByCamelot.get(hoveredKey.value) ?? null) : null
)
const selectedOptions = computed(() =>
  wheelOptions.filter((option) => selection.value.has(option.camelot))
)
const focusVisibleOption = computed(() =>
  focusVisibleKey.value ? (optionByCamelot.get(focusVisibleKey.value) ?? null) : null
)

function onSectorFocus(event: FocusEvent, key: string) {
  activeKey.value = key
  const target = event.currentTarget as Element | null
  let isFocusVisible: boolean
  try {
    isFocusVisible = Boolean(target?.matches(':focus-visible'))
  } catch {
    isFocusVisible = true
  }
  focusVisibleKey.value = isFocusVisible ? key : null
}

function onSectorBlur(key: string) {
  if (focusVisibleKey.value === key) focusVisibleKey.value = null
}

function navigate(event: KeyboardEvent, key: string) {
  const number = Number.parseInt(key)
  const ring = key.slice(-1)
  let next: string
  switch (event.key) {
    case 'ArrowRight':
      next = (number % 12) + 1 + ring
      break
    case 'ArrowLeft':
      next = ((number + 10) % 12) + 1 + ring
      break
    case 'ArrowUp':
      next = number + 'B'
      break
    case 'ArrowDown':
      next = number + 'A'
      break
    default:
      return
  }
  event.preventDefault()
  event.stopPropagation()
  wheel.value?.querySelector<SVGGElement>(`[data-key="${next}"]`)?.focus()
  focusVisibleKey.value = next
}
function toggle(key: string) {
  const next = new Set(selected.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  selected.value = [...next]
}
</script>

<template>
  <div class="key-wheel-fields" :class="{ 'key-wheel-fields--compact': compact }">
    <div class="wheel-hint">{{ t('filters.keyWheelHint') }}</div>
    <div class="wheel-legend">{{ t('filters.keyWheelRings') }}</div>
    <div class="wheel-wrap">
      <svg
        ref="wheel"
        role="group"
        class="key-wheel"
        viewBox="0 0 500 500"
        :aria-label="t('filters.filterByKey')"
      >
        <g
          v-for="option in wheelOptions"
          :key="option.camelot"
          class="key-sector"
          :class="{ selected: selection.has(option.camelot) }"
          :style="{ '--key-hue': option.hue }"
          role="button"
          :data-key="option.camelot"
          :tabindex="activeKey === option.camelot ? 0 : -1"
          :aria-label="`${option.camelot} ${option.classic}`"
          :aria-pressed="selection.has(option.camelot)"
          @focus="onSectorFocus($event, option.camelot)"
          @blur="onSectorBlur(option.camelot)"
          @mouseenter="hoveredKey = option.camelot"
          @mouseleave="hoveredKey === option.camelot && (hoveredKey = null)"
          @keydown="navigate($event, option.camelot)"
          @click="toggle(option.camelot)"
          @keydown.enter.stop.prevent="!$event.repeat && toggle(option.camelot)"
          @keydown.space.stop.prevent="!$event.repeat && toggle(option.camelot)"
        >
          <path :d="option.path" />
          <text :x="option.label.x" :y="option.label.y - 3" class="key-label">
            {{ styleName === 'Camelot' ? option.camelot : option.classic }}
          </text>
          <text :x="option.label.x" :y="option.label.y + 14" class="key-secondary">
            {{ styleName === 'Camelot' ? option.classic : option.camelot }}
          </text>
          <circle
            v-if="selection.has(option.camelot)"
            class="selection-marker"
            :cx="option.marker.x"
            :cy="option.marker.y"
            r="3"
          />
        </g>
        <g class="wheel-outline-layer" aria-hidden="true">
          <path
            v-if="hoveredOption && !selection.has(hoveredOption.camelot)"
            class="sector-outline sector-outline--hover"
            :d="hoveredOption.path"
          />
          <path
            v-for="option in selectedOptions"
            :key="`selected-${option.camelot}`"
            class="sector-outline sector-outline--selected"
            :d="option.path"
          />
          <path
            v-if="focusVisibleOption"
            class="sector-outline sector-outline--focus"
            :d="focusVisibleOption.path"
          />
        </g>
        <circle class="wheel-center" cx="250" cy="250" r="96" />
        <text class="center-label" x="250" y="243">{{ t('filters.selectedKeys') }}</text>
        <text class="center-count" x="250" y="275">{{ selection.size }}</text>
      </svg>
    </div>
  </div>
</template>

<style scoped lang="scss">
.key-wheel-fields {
  --key-sat: 62%;
  --key-lightness: 38%;
  --key-tint: 24%;
  --key-hover-tint: 38%;
  --key-selected-tint: 48%;
}
.key-wheel-fields--compact .wheel-hint {
  padding-top: 4px;
}
.key-wheel-fields--compact .wheel-wrap {
  padding-inline: 0;
}
.key-wheel-fields--compact .key-wheel {
  max-width: 340px;
}
.wheel-legend {
  margin-top: 8px;
  text-align: center;
  color: var(--text-weak);
  font-size: 11px;
  letter-spacing: 0.04em;
}
:global(.theme-light) .key-wheel-fields {
  --key-sat: 68%;
  --key-lightness: 56%;
  --key-tint: 16%;
  --key-hover-tint: 26%;
  --key-selected-tint: 34%;
}
.wheel-hint {
  padding: 16px 20px 0;
  text-align: center;
  font-size: 12px;
  color: var(--text-weak);
}
.wheel-wrap {
  display: flex;
  justify-content: center;
  padding: 4px 16px 12px;
}
.key-wheel {
  display: block;
  width: min(100%, 430px, max(180px, 100vh - 220px));
  height: auto;
  overflow: visible;
}
.key-sector {
  --key-color: hsl(var(--key-hue) var(--key-sat) var(--key-lightness));
  cursor: pointer;
  outline: none;
}
.key-sector path {
  fill: color-mix(in srgb, var(--key-color) var(--key-tint), var(--bg-elev));
  stroke: var(--bg-elev);
  stroke-width: 2;
  stroke-linejoin: round;
  transition: fill 120ms ease;
}
.key-sector:hover path,
.key-sector:focus-visible path {
  fill: color-mix(in srgb, var(--key-color) var(--key-hover-tint), var(--bg-elev));
}
.key-sector.selected path {
  fill: color-mix(in srgb, var(--key-color) var(--key-selected-tint), var(--bg-elev));
}
.wheel-outline-layer {
  pointer-events: none;
}
.sector-outline {
  fill: none;
  stroke-linejoin: round;
  pointer-events: none;
}
.sector-outline--hover {
  stroke: var(--text-weak);
  stroke-width: 2;
}
.sector-outline--selected {
  stroke: var(--text);
  stroke-width: 2.5;
}
.sector-outline--focus {
  stroke: var(--text);
  stroke-width: 4;
  stroke-dasharray: 6 3;
}
.selection-marker {
  fill: var(--text);
  pointer-events: none;
}
.key-sector text,
.wheel-center,
.center-label,
.center-count {
  pointer-events: none;
}
.key-sector text,
.center-label,
.center-count {
  fill: var(--text);
  text-anchor: middle;
}
.key-label {
  font-size: 17px;
  font-weight: 600;
}
.key-secondary {
  font-size: 11px;
  opacity: 0.86;
}
.key-sector.selected .key-secondary {
  opacity: 0.94;
}
.wheel-center {
  fill: var(--bg);
  stroke: var(--border);
  stroke-width: 1;
}
.center-label {
  font-size: 13px;
  opacity: 0.75;
}
.center-count {
  font-size: 28px;
  font-weight: 600;
}
</style>
