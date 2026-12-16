<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { markerShortcut } from '../../composables/mixtape/mixtapeShortcuts'
import { formatPlayerTime, formatTransitionTime } from '@shared/playerTime'
import { markerColors, type MarkerColor, type StudioMarker } from '@shared/mixtapeStudioMarkers'
import type { useStudioMarkers } from '../../composables/mixtape/useStudioMarkers'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const { markers, duration, project } = defineProps<{
  markers: ReturnType<typeof useStudioMarkers>
  duration: number
  project: string
}>()
const { t } = useI18n()
const name = ref('')
const visible = defineModel<boolean>('visible', { required: true })
const menu = useTemplateRef<HTMLElement>('menu')
const field = useTemplateRef<HTMLInputElement>('field')
const color = ref<MarkerColor>('amber')
const fixedTime = ref<number>()
const editing = ref<StudioMarker>()
const query = ref('')
const colorFilter = ref<MarkerColor | ''>('')
const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | undefined

const sortedMarkers = computed(() =>
  [...markers.items.value].filter((m) => m.sec <= duration).sort((a, b) => a.sec - b.sec)
)
const displayMarkers = computed(() => [...markers.items.value].sort((a, b) => a.sec - b.sec))
const usedColors = computed(() => {
  const counts = new Map<MarkerColor, number>()
  for (const m of displayMarkers.value) {
    const key = m.color ?? 'amber'
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return markerColors
    .filter((c) => (counts.get(c) ?? 0) > 0)
    .map((c) => ({ color: c, count: counts.get(c) ?? 0 }))
})
const filteredMarkers = computed(() => {
  const q = query.value.trim().toLowerCase()
  return displayMarkers.value.filter((m) => {
    if (colorFilter.value && (m.color ?? 'amber') !== colorFilter.value) return false
    if (!q) return true
    return m.name.toLowerCase().includes(q) || formatTransitionTime(m.sec).includes(q)
  })
})
const activeMarkerId = computed(() => {
  const at = markers.atCursor()
  let active = ''
  for (const m of sortedMarkers.value) {
    if (m.sec <= at + 0.15) active = m.id
    else break
  }
  return active
})

function jumpRelative(direction: -1 | 1) {
  const list = sortedMarkers.value
  if (!list.length) return
  const at = markers.atCursor()
  const target =
    direction < 0
      ? ([...list].reverse().find((m) => m.sec < at - 0.15) ?? list[list.length - 1])
      : (list.find((m) => m.sec > at + 0.15) ?? list[0])
  if (target) markers.jump(target)
}

async function copyTimestamps() {
  const base =
    colorFilter.value || query.value.trim()
      ? filteredMarkers.value.filter((m) => m.sec <= duration)
      : sortedMarkers.value
  if (!base.length) return
  const text = base.map((m) => `${formatPlayerTime(m.sec)} ${m.name}`).join('\n')
  try {
    await navigator.clipboard.writeText(text)
    copied.value = true
    if (copiedTimer) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      copied.value = false
    }, 1500)
  } catch {}
}
async function cycleMarkerColor(marker: StudioMarker, event: WheelEvent) {
  if (markers.busy.value || !event.deltaY) return
  const cur = marker.color ?? 'amber'
  const idx = markerColors.indexOf(cur)
  if (idx < 0) return
  const next =
    markerColors[(idx + (event.deltaY > 0 ? 1 : -1) + markerColors.length) % markerColors.length]
  if (next !== cur) await markers.edit(marker, { ...marker, color: next })
}
function wheelNewMarkerColor(event: WheelEvent) {
  if (markers.busy.value || !event.deltaY) return
  const idx = markerColors.indexOf(color.value)
  if (idx < 0) return
  color.value =
    markerColors[(idx + (event.deltaY > 0 ? 1 : -1) + markerColors.length) % markerColors.length]
}
function wheelColorFilter(event: WheelEvent) {
  if (!event.deltaY || usedColors.value.length < 2) return
  const choices: Array<MarkerColor | ''> = ['', ...usedColors.value.map((entry) => entry.color)]
  const idx = choices.indexOf(colorFilter.value)
  const next =
    choices[(Math.max(0, idx) + (event.deltaY > 0 ? 1 : -1) + choices.length) % choices.length]
  colorFilter.value = next ?? ''
}
function onMarkerPopoverKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    menu.value?.hidePopover()
    return
  }
  const inField =
    event.target instanceof HTMLElement &&
    !!event.target.closest('input, select, textarea, [contenteditable="true"]')
  if (
    !inField &&
    ((!event.ctrlKey && !event.metaKey && !event.altKey && event.key === '/') ||
      ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f'))
  ) {
    const searchEl =
      menu.value?.querySelector<HTMLInputElement>('[data-marker-search]') ?? field.value
    if (searchEl) {
      event.preventDefault()
      searchEl.focus({ preventScroll: true })
      searchEl.select()
    }
  }
}
function onPaletteKeydown(event: KeyboardEvent) {
  if (markers.busy.value || event.ctrlKey || event.metaKey || event.altKey) return
  const forward = event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']'
  const backward = event.key === 'ArrowLeft' || event.code === 'BracketLeft' || event.key === '['
  if (!forward && !backward && event.key !== 'Home' && event.key !== 'End') return
  event.preventDefault()
  const idx = Math.max(0, markerColors.indexOf(color.value))
  const nextIdx =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? markerColors.length - 1
        : (idx + (forward ? 1 : -1) + markerColors.length) % markerColors.length
  const picked = markerColors[nextIdx]
  if (!picked) return
  color.value = picked
  const host = event.currentTarget as HTMLElement | null
  host?.querySelector<HTMLButtonElement>(`[data-marker-color="${picked}"]`)?.focus({
    preventScroll: true
  })
}
function onNameFieldKeydown(event: KeyboardEvent) {
  if (!event.altKey || event.ctrlKey || event.metaKey || markers.busy.value) return
  if (event.key >= '1' && event.key <= String(markerColors.length)) {
    const picked = markerColors[Number(event.key) - 1]
    if (picked) {
      event.preventDefault()
      color.value = picked
    }
  } else if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    event.preventDefault()
    const idx = Math.max(0, markerColors.indexOf(color.value))
    const dir = event.code === 'BracketRight' || event.key === ']' ? 1 : -1
    color.value = markerColors[(idx + dir + markerColors.length) % markerColors.length]!
  }
}
function handleMarkerJumpKey(marker: StudioMarker, event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (event.key === ' ') {
    if (marker.sec > duration) return
    event.preventDefault()
    event.stopPropagation()
    markers.play(marker)
    return
  }
  if (!event.repeat && (event.key === 'Delete' || event.key === 'Backspace')) {
    if (markers.busy.value) return
    event.preventDefault()
    event.stopPropagation()
    void markers.edit(marker, null)
    return
  }
  if (!event.repeat && event.code === 'KeyE') {
    if (markers.busy.value) return
    event.preventDefault()
    event.stopPropagation()
    openAt(marker.sec, marker)
    return
  }
  if (!event.repeat && event.code === 'KeyM') {
    if (markers.busy.value) return
    event.preventDefault()
    event.stopPropagation()
    void markers.edit(marker, { ...marker, sec: markers.atCursor() })
    return
  }
  if (
    event.key === 'ArrowUp' ||
    event.key === 'ArrowDown' ||
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']' ||
    event.key === 'Home' ||
    event.key === 'End'
  ) {
    const root = menu.value
    if (!root) return
    const btns = [
      ...root.querySelectorAll<HTMLButtonElement>('.marker-row > span:first-child button:enabled')
    ]
    const idx = btns.indexOf(event.currentTarget as HTMLButtonElement)
    const nextIdx =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? btns.length - 1
          : idx +
            (event.key === 'ArrowDown' || event.code === 'BracketRight' || event.key === ']'
              ? 1
              : -1)
    const nextBtn = btns[nextIdx]
    if (!nextBtn || nextIdx === idx) return
    event.preventDefault()
    event.stopPropagation()
    nextBtn.focus({ preventScroll: true })
    nextBtn.click()
  }
}

function reset() {
  fixedTime.value = undefined
  editing.value = undefined
  name.value = ''
  query.value = ''
  colorFilter.value = ''
  color.value = 'amber'
}
watch(
  () => project,
  () => {
    menu.value?.hidePopover()
    reset()
  }
)
function openAt(sec: number, marker?: StudioMarker) {
  if (!menu.value || !duration || markers.busy.value) return
  fixedTime.value = sec
  editing.value = marker
  name.value = marker?.name ?? ''
  color.value = marker?.color ?? 'amber'
  menu.value.showPopover()
  menu.value.scrollTop = 0
  void nextTick(() => {
    field.value?.focus()
    field.value?.select()
  })
}
defineExpose({ openAt })
function shortcut(event: KeyboardEvent) {
  if (
    event.key !== markerShortcut ||
    event.repeat ||
    event.defaultPrevented ||
    event.isComposing ||
    event.ctrlKey ||
    event.metaKey ||
    (event.altKey && event.shiftKey) ||
    !duration ||
    !menu.value ||
    document.querySelector('[aria-modal="true"], .dialog-visible, :popover-open') ||
    (event.target instanceof HTMLElement &&
      event.target.closest('input,select,textarea,[contenteditable="true"]'))
  )
    return
  event.preventDefault()
  if (event.altKey) {
    jumpRelative(-1)
    return
  }
  if (event.shiftKey) {
    jumpRelative(1)
    return
  }
  openAt(markers.atCursor())
}
onMounted(() => window.addEventListener('keydown', shortcut))
onUnmounted(() => {
  window.removeEventListener('keydown', shortcut)
  if (copiedTimer) clearTimeout(copiedTimer)
})

async function save() {
  const previous = editing.value
  const label = name.value.trim()
  const currentProject = project
  const quick = fixedTime.value !== undefined
  if (previous && !label) return
  if (previous && previous.name === label && (previous.color ?? 'amber') === color.value) {
    menu.value?.hidePopover()
    return
  }
  const saved = previous
    ? await markers.edit(previous, { ...previous, name: label, color: color.value })
    : await markers.add(label, color.value, fixedTime.value)
  if (!saved || project !== currentProject) return
  visible.value = true
  if (quick) menu.value?.hidePopover()
  reset()
}
async function rename(marker: StudioMarker, event: Event) {
  const input = event.target as HTMLInputElement
  const value = input.value.trim()
  if (value && value !== marker.name) await markers.edit(marker, { ...marker, name: value })
  input.value = markers.items.value.find((m) => m.id === marker.id)?.name ?? marker.name
}
</script>
<template>
  <BubbleBoxTrigger
    tag="button"
    type="button"
    class="marker-menu"
    popovertarget="studio-marker-list"
    :aria-label="t('mixtape.studio.markers')"
    :title="t('mixtape.studio.markerHint')"
    :shortcut="markerShortcut"
    aria-haspopup="dialog"
    @wheel.prevent="
      sortedMarkers.length && $event.deltaY && jumpRelative($event.deltaY > 0 ? 1 : -1)
    "
  >
    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2v12m1-11h8l-2 3 2 3H4" /></svg>
    <b v-if="markers.items.value.length" class="marker-count">{{ markers.items.value.length }}</b>
  </BubbleBoxTrigger>
  <section
    id="studio-marker-list"
    ref="menu"
    popover="auto"
    role="dialog"
    :aria-label="t('mixtape.studio.markers')"
    @beforetoggle="
      ($event: ToggleEvent) => {
        if ($event.newState === 'closed') reset()
      }
    "
    @keydown.stop="onMarkerPopoverKeydown"
  >
    <header>
      <strong>{{ t('mixtape.studio.markers') }}</strong>
      <div v-if="fixedTime === undefined" class="marker-head-actions">
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="marker-copy-btn"
          data-marker-gen-tracks
          :disabled="markers.busy.value || !duration"
          :title="t('mixtape.studio.markerGenerateTracksHint')"
          @click="markers.generateFromTracks(color)"
          >{{ t('mixtape.studio.markerGenerateTracks') }}</BubbleBoxTrigger
        >
        <template v-if="sortedMarkers.length">
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="marker-nav-btn"
            data-marker-prev
            :shortcut="'Alt+' + markerShortcut"
            :title="t('mixtape.studio.markerPrev')"
            :aria-label="t('mixtape.studio.markerPrev')"
            @click="jumpRelative(-1)"
            >‹</BubbleBoxTrigger
          >
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="marker-nav-btn"
            data-marker-next
            :shortcut="'Shift+' + markerShortcut"
            :title="t('mixtape.studio.markerNext')"
            :aria-label="t('mixtape.studio.markerNext')"
            @click="jumpRelative(1)"
            >›</BubbleBoxTrigger
          >
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="marker-copy-btn"
            data-marker-copy
            :title="t('mixtape.studio.markerCopyTimestamps')"
            :aria-label="t('mixtape.studio.markerCopyTimestamps')"
            @click="copyTimestamps"
            >{{ copied ? '✓' : t('mixtape.studio.markerCopy') }}</BubbleBoxTrigger
          >
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="marker-copy-btn"
            data-marker-clear
            :disabled="markers.busy.value"
            :title="t('mixtape.studio.markerClearAllHint')"
            :aria-label="t('mixtape.studio.markerClearAllHint')"
            @click="markers.clearAll()"
            >{{ t('mixtape.studio.markerClearAll') }}</BubbleBoxTrigger
          >
        </template>
      </div>
      <span v-if="fixedTime !== undefined">{{ formatTransitionTime(fixedTime) }}</span>
      <kbd v-else>{{ markerShortcut }}</kbd>
    </header>
    <form @submit.prevent="save">
      <input
        ref="field"
        v-model="name"
        :disabled="markers.busy.value"
        :aria-label="t('mixtape.studio.markerName')"
        :placeholder="t('mixtape.studio.markerName')"
        @keydown="onNameFieldKeydown"
      />
      <div class="palette" @wheel.prevent="wheelNewMarkerColor" @keydown="onPaletteKeydown">
        <button
          v-for="choice in markerColors"
          :key="choice"
          type="button"
          :style="{ '--swatch': 'var(--marker-' + choice + ')' }"
          :aria-label="t('mixtape.studio.markerColors.' + choice)"
          :aria-pressed="color === choice"
          :data-marker-color="choice"
          :disabled="markers.busy.value"
          @click="color = choice"
        >
          <span v-if="color === choice">✓</span>
        </button>
      </div>
      <button
        type="submit"
        :disabled="
          !duration || markers.busy.value || !markers.ready.value || (!!editing && !name.trim())
        "
      >
        {{
          t(
            editing
              ? 'common.save'
              : fixedTime !== undefined
                ? 'mixtape.studio.addMarker'
                : 'mixtape.studio.markHere'
          )
        }}
      </button>
    </form>
    <button v-if="!markers.ready.value && project" type="button" @click="markers.reload()">
      {{ t('common.retry') }}
    </button>
    <template v-if="fixedTime === undefined">
      <div
        v-if="usedColors.length > 1"
        class="marker-color-filter"
        role="group"
        @wheel.prevent="wheelColorFilter"
      >
        <button
          v-for="entry in usedColors"
          :key="entry.color"
          type="button"
          class="marker-color-chip"
          :class="{ 'is-active': colorFilter === entry.color }"
          :style="{ '--swatch': 'var(--marker-' + entry.color + ')' }"
          :aria-pressed="colorFilter === entry.color"
          @click="colorFilter = colorFilter === entry.color ? '' : entry.color"
        >
          <i aria-hidden="true" />
          <span>{{ entry.count }}</span>
        </button>
      </div>
      <input
        v-if="displayMarkers.length > 4"
        v-model="query"
        type="search"
        class="marker-search"
        data-marker-search
        :placeholder="t('mixtape.studio.markerSearch')"
        :aria-label="t('mixtape.studio.markerSearch')"
        @keydown.esc.stop.prevent="query ? (query = '') : menu?.hidePopover()"
      />
      <div
        v-for="marker in filteredMarkers"
        :key="marker.id"
        class="marker-row"
        :class="{ 'is-active': marker.id === activeMarkerId }"
      >
        <BubbleBoxTrigger
          tag="button"
          type="button"
          wrapper-tag="span"
          :disabled="marker.sec > duration"
          :title="t('mixtape.studio.jumpMarkerHint')"
          @click="markers.jump(marker)"
          @dblclick="markers.play(marker)"
          @keydown="handleMarkerJumpKey(marker, $event)"
          >{{ formatTransitionTime(marker.sec) }}</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          tag="button"
          type="button"
          wrapper-tag="span"
          class="color-edit"
          :style="{ '--swatch': 'var(--marker-' + (marker.color ?? 'amber') + ')' }"
          :title="t('mixtape.studio.editMarker')"
          :aria-label="t('mixtape.studio.editMarker') + ' · ' + marker.name"
          :disabled="markers.busy.value"
          @click="openAt(marker.sec, marker)"
          @wheel.prevent="cycleMarkerColor(marker, $event)"
        />
        <input
          :value="marker.name"
          :disabled="markers.busy.value"
          :aria-label="t('mixtape.studio.markerName')"
          @change="rename(marker, $event)"
          @keydown.enter="($event.target as HTMLInputElement).blur()"
        />
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          :title="t('mixtape.studio.moveMarker')"
          :aria-label="t('mixtape.studio.moveMarker')"
          :disabled="markers.busy.value"
          @click="markers.edit(marker, { ...marker, sec: markers.atCursor() })"
          >↦</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          :title="t('common.delete')"
          :aria-label="t('common.delete') + ' · ' + marker.name"
          :disabled="markers.busy.value"
          @click="markers.edit(marker, null)"
          >×</BubbleBoxTrigger
        >
      </div>
    </template>
  </section>
</template>
<style scoped>
.marker-menu {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-width: 24px;
  padding: 0 4px;
  height: 24px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--text-secondary);
  cursor: pointer;
  anchor-name: --studio-markers;
}
.marker-count {
  font-size: 10px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--studio-amber);
}
.marker-head-actions {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 3px;
  margin-left: auto;
  margin-right: 4px;
}
.marker-nav-btn,
.marker-copy-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 20px;
  padding: 0 5px;
  font: inherit;
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  color: var(--text);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 3px;
}
.marker-menu svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
}
#studio-marker-list {
  position: fixed;
  inset: auto;
  position-anchor: --studio-markers;
  position-area: bottom span-left;
  position-try-fallbacks: flip-inline;
  justify-self: end;
  box-sizing: border-box;
  max-height: min(350px, calc(100vh - 110px));
  overflow: auto;
  width: 318px;
  max-width: 90vw;
  padding: 10px;
  margin: 4px 0;
  background: var(--bg-elev);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 4px;
  font: inherit;
  font-size: 12px;
  box-shadow: 0 6px 18px var(--mixtape-menu-shadow);
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 6px;
  font-variant-numeric: tabular-nums;
}
header span,
kbd {
  color: var(--text-secondary);
  font: inherit;
}
form,
.marker-row {
  display: flex;
  gap: 5px;
  align-items: center;
  margin-top: 6px;
}
form {
  display: grid;
  grid-template-columns: 1fr auto;
}
form input {
  grid-column: 1 / -1;
}
.palette {
  display: flex;
  gap: 7px;
  padding-inline: 2px;
}
.palette button,
.marker-row .color-edit {
  color: var(--bg-elev);
  background: var(--swatch);
  padding: 0;
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border: 0;
  border-radius: 50%;
}
.marker-row .color-edit {
  width: 13px;
  height: 13px;
}
.palette button[aria-pressed='true'] {
  outline: 1px solid var(--text);
  outline-offset: 1px;
}
button:enabled {
  cursor: pointer;
}
form button[type='submit']:enabled {
  background: color-mix(in srgb, var(--accent) 14%, var(--bg));
  color: var(--accent-text);
  border-color: var(--accent);
}
button:enabled:hover,
input:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}
input {
  min-width: 0;
  flex: 1;
}
input,
form button,
.marker-row button {
  font: inherit;
  color: var(--text);
  background: var(--bg);
  border: 1px solid var(--border);
  padding: 3px 6px;
  border-radius: 3px;
}
.marker-row > span:first-child button {
  min-width: 62px;
}
.marker-row button {
  font-variant-numeric: tabular-nums;
}
button:disabled {
  opacity: 0.5;
}
.marker-color-filter {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin-top: 8px;
}
.marker-color-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text-secondary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.marker-color-chip i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--swatch);
}
.marker-color-chip.is-active {
  border-color: var(--swatch);
  background: color-mix(in srgb, var(--swatch) 18%, var(--bg));
  color: var(--text);
}
.marker-search {
  width: 100%;
  box-sizing: border-box;
  margin-top: 8px;
  margin-bottom: 6px;
}
.marker-row.is-active {
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  border-radius: 4px;
}
</style>
