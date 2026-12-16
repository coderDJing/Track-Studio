<script setup lang="ts">
import { computed, nextTick, ref, onMounted, onBeforeUnmount, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { StudioFxSetChange } from '@shared/mixtapeStudioFxSet'
import type { useTransitionAudition } from '../../composables/mixtape/useTransitionAudition'
import { hasStudioStemAssets } from '../../composables/mixtape/mixtapeStudioStem'
import { transitionMusicalClock } from '../../composables/mixtape/timelineBeatNavigation'
import MixtapeFxPresetCurve from './MixtapeFxPresetCurve.vue'
import SingleCheckbox from '../singleCheckbox.vue'
import type { AutomationChange } from '@shared/mixtapeTransitionMove'
import type { MixtapeTrack } from '../../composables/mixtape/types'
import type { TransitionDirectoryRow } from '../../composables/mixtape/transitionDirectory'
import {
  capturePersonalPreset,
  personalThumbnail,
  readPersonalPresets,
  personalPresetPrefix as prefix,
  planPersonalTransition,
  planPersonalPresetForAllTransitions,
  personalPreviewTracks,
  presetSides,
  type PersonalPreset
} from '../../composables/mixtape/studioPersonalPresets'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{
  row: TransitionDirectoryRow
  allRows?: readonly TransitionDirectoryRow[]
  isLocked?: (row: TransitionDirectoryRow) => boolean
  busy: boolean
  locked: boolean
  audition: ReturnType<typeof useTransitionAudition>
  sourceDurationOf: (track: MixtapeTrack) => number
}>()
const emit = defineEmits<{
  apply: [changes: AutomationChange[], fx?: StudioFxSetChange]
  error: [message: string]
  prepare: []
}>()
const { t } = useI18n()
const name = ref('')
const tr = (k: string) => t('mixtape.studio.' + k)
const panel = ref<HTMLElement>()
const importInput = ref<HTMLInputElement>()
const entries = shallowRef<{ key: string; preset: PersonalPreset }[]>([])
const sides = computed(() => presetSides(props.row, props.sourceDurationOf))
const canCapture = computed(
  () => sides.value.length === 2 && sides.value.every((s) => s.windows.length)
)
const canApply = computed(
  () => canCapture.value && sides.value.every((s) => !s.repeated && s.windows.length === 1)
)
const includeKey = ref(true)
const includeFx = ref(true),
  includeStems = ref(true),
  includeBars = ref(true)
const pending = ref(''),
  renamingKey = ref(''),
  renameDraft = ref(''),
  search = ref(''),
  kindFilter = ref<'all' | 'stems' | 'fx'>('all'),
  focusedKey = ref(''),
  message = ref('')
const open = ref(false)
const current = computed(() =>
  open.value && canCapture.value ? capturePersonalPreset('current', sides.value) : undefined
)
const bars = computed(() => {
  const row = props.row
  if (row.items.length !== 2) return 0
  const clock = transitionMusicalClock(row.items[0], props.sourceDurationOf)
  const value = (clock.beatAt(row.end) - clock.beatAt(row.start)) / 4
  const n = Math.round(value)
  return n > 0 && n <= 32 && Math.abs(n - value) < 0.015 ? n : 0
})
const missing = computed(() => sides.value.some(({ track }) => !hasStudioStemAssets(track)))
function details(preset: PersonalPreset, withLength = true) {
  return [
    tr('presetTone'),
    ...(preset.swaps?.map(({ param, gap }) => {
      const lane = t(param === 'volume' ? 'mixtape.mixParamVolume' : 'mixtape.laneNames.' + param)
      const name = t('mixtape.studio.swapGrip', { lane })
      return gap
        ? name + ' · ' + tr('swapSpace') + ' ' + t('mixtape.studio.precision.beats', { n: gap })
        : name
    }) ?? []),
    preset.stems ? tr('presetIncludeStems') : '',
    preset.fx?.keyChange ? tr(preset.fx.keyChange.mode === 'swap' ? 'keySwap' : 'keyManual') : '',
    ...(preset.fx?.effects.map((effect) => tr('transitionEffects.' + effect)) ?? []),
    withLength && preset.bars ? t('mixtape.studio.autoMixCount', { n: preset.bars }) : ''
  ]
    .filter(Boolean)
    .join(' · ')
}
const thumbnails = computed(() =>
  open.value
    ? entries.value.map((entry) => ({ ...entry, thumb: personalThumbnail(entry.preset) }))
    : []
)
const hasStemPresets = computed(() => entries.value.some((e) => !!e.preset.stems))
const hasFxPresets = computed(() =>
  entries.value.some((e) => !!(e.preset.fx?.effects.length || e.preset.fx?.keyChange))
)
const showKindFilter = computed(
  () => entries.value.length > 2 && (hasStemPresets.value || hasFxPresets.value)
)
const visible = computed(() => {
  const query = search.value.trim().toLowerCase()
  return thumbnails.value.filter(({ preset }) => {
    if (kindFilter.value === 'stems' && !preset.stems) return false
    if (kindFilter.value === 'fx' && !(preset.fx?.effects.length || preset.fx?.keyChange))
      return false
    return (preset.name + ' ' + details(preset)).toLowerCase().includes(query)
  })
})
watch([search, kindFilter], () => {
  if (playing.value && !visible.value.some((e) => e.key === playing.value)) stop()
})
watch(visible, (list) => {
  if (!list.length) {
    focusedKey.value = ''
    return
  }
  if (!list.some((item) => item.key === focusedKey.value)) {
    focusedKey.value = list[0].key
  }
})
function focusPreset(key: string) {
  focusedKey.value = key
  void nextTick(() => {
    const idx = visible.value.findIndex((item) => item.key === key)
    if (idx < 0) return
    panel.value
      ?.querySelectorAll<HTMLElement>('.personal-preset-row')
      [idx]?.scrollIntoView({ block: 'nearest' })
  })
}
function handlePanelKeydown(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.key === 'Escape') {
    event.preventDefault()
    panel.value?.hidePopover()
    return
  }
  const target = event.target as HTMLElement | null
  if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
  const list = visible.value
  if (!list.length || event.ctrlKey || event.metaKey || event.altKey) return
  if (
    event.key === 'ArrowDown' ||
    event.key === 'ArrowUp' ||
    event.key === '[' ||
    event.key === ']' ||
    event.key === 'Home' ||
    event.key === 'End'
  ) {
    event.preventDefault()
    if (event.key === 'Home' || event.key === 'End') {
      focusPreset(list[event.key === 'Home' ? 0 : list.length - 1].key)
      return
    }
    const idx = list.findIndex((item) => item.key === focusedKey.value)
    const forward = event.key === 'ArrowDown' || event.key === ']'
    const nextIdx =
      idx < 0
        ? forward
          ? 0
          : list.length - 1
        : Math.max(0, Math.min(list.length - 1, idx + (forward ? 1 : -1)))
    focusPreset(list[nextIdx].key)
    return
  }
  if (!event.shiftKey && !event.repeat && /^[1-9]$/.test(event.key)) {
    const item = list[Number(event.key) - 1]
    if (item) {
      event.preventDefault()
      focusPreset(item.key)
      if (!props.busy && canApply.value && !(item.preset.stems && missing.value)) {
        apply(item, true)
      }
    }
    return
  }
  if (event.key === ' ' && !target?.closest('button')) {
    const item = list.find((entry) => entry.key === focusedKey.value) ?? list[0]
    if (item && !props.busy && canApply.value && !(item.preset.stems && missing.value)) {
      event.preventDefault()
      apply(item, true)
    }
    return
  }
  if (event.key === 'Enter' && !target?.closest('button')) {
    const item = list.find((entry) => entry.key === focusedKey.value)
    if (item && !props.busy && !(item.preset.stems && missing.value)) {
      if (event.shiftKey && canApplyAll.value) {
        event.preventDefault()
        applyAll(item)
      } else if (!event.shiftKey && canApply.value && !props.locked) {
        event.preventDefault()
        apply(item)
      }
    }
    return
  }
  if (event.shiftKey || event.repeat) return
  if (playing.value && props.audition.ready.value) {
    if (event.key === 'a' || event.key === 'A') {
      event.preventDefault()
      props.audition.choose('before')
      return
    }
    if (event.key === 'b' || event.key === 'B') {
      event.preventDefault()
      props.audition.choose('current')
      return
    }
  }
  const focusedItem = list.find((entry) => entry.key === focusedKey.value)
  if (!focusedItem || props.busy) return
  if (event.key === 'r' || event.key === 'R') {
    event.preventDefault()
    startRename(focusedItem)
  } else if (event.key === 'd' || event.key === 'D') {
    event.preventDefault()
    duplicatePreset(focusedItem)
  } else if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    remove(focusedItem.key)
  }
}
function wheelKindFilter(event: WheelEvent) {
  if (!event.deltaY) return
  const modes: Array<'all' | 'stems' | 'fx'> = ['all']
  if (hasStemPresets.value) modes.push('stems')
  if (hasFxPresets.value) modes.push('fx')
  if (modes.length < 2) return
  const idx = Math.max(0, modes.indexOf(kindFilter.value))
  kindFilter.value = modes[(idx + (event.deltaY > 0 ? 1 : -1) + modes.length) % modes.length]
}
function wheelPresetCompare(event: WheelEvent) {
  if (!event.deltaY || !props.audition.ready.value) return
  props.audition.choose(event.deltaY > 0 ? 'current' : 'before')
}
const preview = shallowRef<{ key: string; tracks: Map<string, MixtapeTrack> }>()
const playing = computed(() =>
  props.audition.session.value?.trackOverrides === preview.value?.tracks
    ? preview.value?.key
    : undefined
)
function stop() {
  if (playing.value) props.audition.close()
  preview.value = undefined
}
function apply(entry: (typeof entries.value)[number], listen = false) {
  if (props.busy || !canApply.value || (!listen && props.locked)) return
  const wasPlaying = playing.value === entry.key
  stop()
  if (wasPlaying && listen) return
  const plan = planPersonalTransition(entry.preset, sides.value)
  if (!plan) return
  if (listen) {
    const tracks = personalPreviewTracks(plan, sides.value)
    preview.value = { key: entry.key, tracks }
    props.audition.open(props.row, (props.row.start + props.row.end) / 2, {
      fullLength: true,
      trackOverrides: tracks,
      compareOriginal: true
    })
    return
  }
  if (!plan.changes.length && !plan.fx) {
    message.value = tr('presetSame')
    return
  }
  emit('apply', plan.changes, plan.fx)
  panel.value?.hidePopover()
}
const unlockedCount = computed(() => {
  const rows = props.allRows ?? []
  return rows.filter((r) => r.items.length === 2 && !props.isLocked?.(r)).length
})
const canApplyAll = computed(() => unlockedCount.value > 1)
function applyAll(entry: (typeof entries.value)[number]) {
  if (props.busy || !props.allRows?.length) return
  stop()
  const result = planPersonalPresetForAllTransitions(
    entry.preset,
    props.allRows,
    props.sourceDurationOf,
    (r) => !!props.isLocked?.(r)
  )
  if (!result.changes.length) {
    message.value = tr('presetSame')
    return
  }
  emit('apply', result.changes)
  panel.value?.hidePopover()
}
function exportPresetsJson() {
  if (!entries.value.length) return
  const payload = JSON.stringify(
    { version: 1, presets: entries.value.map((entry) => entry.preset) },
    null,
    2
  )
  const blob = new Blob([payload], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'frkb-transition-presets.json'
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
  message.value = tr('presetExported')
}
async function onImportPresetsFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const raw = JSON.parse(await file.text()) as { presets?: unknown } | unknown[]
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.presets) ? raw.presets : []
    let imported = 0
    const stamp = Date.now()
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i] as Partial<PersonalPreset> | null
      if (!item || typeof item !== 'object' || typeof item.name !== 'string' || !item.name.trim())
        continue
      localStorage.setItem(`${prefix}${stamp}-${i}`, JSON.stringify(item))
      imported += 1
    }
    entries.value = readPersonalPresets().items
    message.value = imported
      ? t('mixtape.studio.presetImportedCount', { count: imported })
      : tr('presetImportInvalid')
  } catch {
    message.value = tr('presetImportInvalid')
  }
}
function startRename(entry: (typeof entries.value)[number]) {
  pending.value = ''
  renamingKey.value = entry.key
  renameDraft.value = entry.preset.name
  void nextTick(() => {
    const input = panel.value?.querySelector<HTMLInputElement>('.preset-rename-input')
    input?.focus({ preventScroll: true })
    input?.select()
  })
}
function commitRename(entry: (typeof entries.value)[number]) {
  const trimmed = renameDraft.value.trim()
  renamingKey.value = ''
  if (!trimmed || trimmed === entry.preset.name) return
  try {
    localStorage.setItem(entry.key, JSON.stringify({ ...entry.preset, name: trimmed }))
    refresh()
  } catch {
    emit('error', t('mixtape.studio.presetSaveFailed'))
  }
}
function duplicatePreset(entry: (typeof entries.value)[number]) {
  try {
    const copy = { ...entry.preset, name: `${entry.preset.name} (2)` }
    localStorage.setItem(prefix + crypto.randomUUID(), JSON.stringify(copy))
    refresh()
  } catch {
    emit('error', t('mixtape.studio.presetSaveFailed'))
  }
}
function requestStems() {
  panel.value?.hidePopover()
  emit('prepare')
}
function toggle() {
  open.value = !!panel.value?.matches(':popover-open')
  if (open.value) refresh()
  else {
    stop()
    search.value = ''
    pending.value = ''
    renamingKey.value = ''
    message.value = ''
  }
}
watch(
  () => props.row.items.map((i) => i.track.id).join('|'),
  () => panel.value?.hidePopover()
)
function refresh() {
  const { items, failed } = readPersonalPresets()
  entries.value = items
  if (failed) emit('error', t('mixtape.studio.presetSaveFailed'))
}
function save() {
  if (!current.value || !name.value.trim() || props.busy) return
  const preset = { ...current.value, name: name.value.trim() }
  if (preset.fx) {
    const { effects, ranges, keyChange } = preset.fx
    const useEffects = includeFx.value && !!effects.length
    if (!useEffects && !(keyChange && includeKey.value)) delete preset.fx
    else
      preset.fx = {
        effects: useEffects ? effects : [],
        ranges: useEffects ? ranges : {},
        ...(keyChange && includeKey.value && { keyChange })
      }
  }
  if (!includeStems.value) delete preset.stems
  if (includeBars.value && bars.value) preset.bars = bars.value
  search.value = ''
  message.value = ''
  try {
    localStorage.setItem(prefix + crypto.randomUUID(), JSON.stringify(preset))
    name.value = ''
    refresh()
  } catch {
    emit('error', t('mixtape.studio.presetSaveFailed'))
  }
}
function remove(key: string) {
  if (pending.value !== key) {
    pending.value = key
    return
  }
  if (playing.value === key) stop()
  pending.value = ''
  try {
    localStorage.removeItem(key)
    refresh()
  } catch {
    emit('error', t('mixtape.studio.presetSaveFailed'))
  }
}
function sync(event: StorageEvent) {
  if (event.key === null || event.key.startsWith(prefix)) refresh()
}
onMounted(() => {
  refresh()
  window.addEventListener('storage', sync)
})
onBeforeUnmount(() => {
  stop()
  window.removeEventListener('storage', sync)
})
</script>
<template>
  <button
    type="button"
    class="personal-presets"
    popovertarget="mixtape-personal-presets"
    aria-haspopup="dialog"
  >
    {{ t('mixtape.studio.personalPresets')
    }}<template v-if="entries.length"> · {{ entries.length }}</template>
  </button>
  <section
    id="mixtape-personal-presets"
    ref="panel"
    popover="auto"
    role="dialog"
    :aria-label="t('mixtape.studio.personalPresets')"
    @toggle="toggle"
    @keydown="handlePanelKeydown"
  >
    <strong>{{ tr('saveHandoff') }}</strong>
    <div v-if="current" class="parts">
      <span>{{ tr('presetTone') }}</span>
      <SingleCheckbox v-if="current.stems" v-model="includeStems" size="compact">{{
        tr('presetIncludeStems')
      }}</SingleCheckbox>
      <SingleCheckbox v-if="current.fx?.keyChange" v-model="includeKey" size="compact">{{
        tr(current.fx.keyChange.mode === 'swap' ? 'keySwap' : 'keyManual')
      }}</SingleCheckbox>
      <SingleCheckbox v-if="current.fx?.effects.length" v-model="includeFx" size="compact">{{
        t('mixtape.studio.presetIncludeFx', { n: current.fx.effects.length })
      }}</SingleCheckbox>
      <SingleCheckbox v-if="bars" v-model="includeBars" size="compact">{{
        t('mixtape.studio.presetBars', { n: bars })
      }}</SingleCheckbox>
    </div>
    <form @submit.prevent="save">
      <input
        v-model="name"
        :placeholder="t('mixtape.studio.presetName')"
        :aria-label="t('mixtape.studio.presetName')"
      />
      <button type="submit" :disabled="!canCapture || busy || !name.trim()">
        {{ t('common.save') }}
      </button>
    </form>
    <div class="library-heading">
      <strong
        >{{ tr('personalPresets')
        }}<template v-if="entries.length"> · {{ entries.length }}</template></strong
      >
      <div class="library-io-actions">
        <BubbleBoxTrigger
          v-if="entries.length"
          tag="button"
          wrapper-tag="span"
          type="button"
          class="preset-io-btn"
          data-preset-export
          :title="tr('presetExportHint')"
          @click="exportPresetsJson"
        >
          {{ tr('presetExport') }}
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="preset-io-btn"
          data-preset-import
          :title="tr('presetImportHint')"
          @click="importInput?.click()"
        >
          {{ tr('presetImport') }}
        </BubbleBoxTrigger>
        <input
          ref="importInput"
          type="file"
          accept=".json,application/json"
          hidden
          @change="onImportPresetsFile"
        />
      </div>
      <div
        v-if="showKindFilter"
        class="preset-kind-filter"
        role="group"
        @wheel.prevent="wheelKindFilter"
      >
        <button
          type="button"
          class="preset-io-btn"
          :aria-pressed="kindFilter === 'all'"
          @click="kindFilter = 'all'"
        >
          {{ t('common.all') }}
        </button>
        <button
          v-if="hasStemPresets"
          type="button"
          class="preset-io-btn"
          :aria-pressed="kindFilter === 'stems'"
          @click="kindFilter = kindFilter === 'stems' ? 'all' : 'stems'"
        >
          {{ tr('presetIncludeStems') }}
        </button>
        <button
          v-if="hasFxPresets"
          type="button"
          class="preset-io-btn"
          :aria-pressed="kindFilter === 'fx'"
          @click="kindFilter = kindFilter === 'fx' ? 'all' : 'fx'"
        >
          {{ tr('autoMixFx') }}
        </button>
      </div>
      <input
        v-if="entries.length > 3"
        v-model="search"
        type="search"
        :placeholder="tr('presetSearch')"
        :aria-label="tr('presetSearch')"
        @keydown.esc.stop.prevent="search ? (search = '') : panel?.hidePopover()"
      />
    </div>
    <p v-if="!canApply">{{ tr('presetRequiresPair') }}</p>
    <p v-else-if="locked">{{ tr('presetLockHint') }}</p>
    <p v-if="missing && visible.some((e) => e.preset.stems)" class="missing">
      {{ tr('presetMissingStems') }}
      <button type="button" :disabled="busy" @click="requestStems">
        {{ tr('stems.needed') }}
      </button>
    </p>
    <p v-if="message" role="status">{{ message }}</p>
    <p v-if="entries.length && !visible.length">{{ tr('presetNoMatches') }}</p>
    <div
      v-for="entry in visible"
      :key="entry.key"
      class="personal-preset-row"
      :class="{
        stem: entry.preset.stems,
        playing: playing === entry.key,
        'is-focused': focusedKey === entry.key
      }"
      @click="focusedKey = entry.key"
    >
      <BubbleBoxTrigger
        tag="button"
        type="button"
        wrapper-tag="span"
        class="preset-listen"
        :disabled="busy || !canApply || (!!entry.preset.stems && missing)"
        :aria-pressed="playing === entry.key"
        :aria-label="
          tr(playing === entry.key ? 'autoMixStop' : 'presetPreview') + ' · ' + entry.preset.name
        "
        :title="tr(playing === entry.key ? 'autoMixStop' : 'presetPreview')"
        @click="apply(entry, true)"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path :d="playing === entry.key ? 'M4 4H12V12H4Z' : 'M4 2L14 8L4 14Z'" />
        </svg>
      </BubbleBoxTrigger>
      <form
        v-if="renamingKey === entry.key"
        class="preset-rename-form"
        @submit.prevent="commitRename(entry)"
      >
        <input
          v-model="renameDraft"
          type="text"
          class="preset-rename-input"
          :aria-label="t('mixtape.studio.presetName')"
          @keydown.esc.stop.prevent="renamingKey = ''"
        />
        <button type="submit" :disabled="!renameDraft.trim()">{{ t('common.save') }}</button>
      </form>
      <BubbleBoxTrigger
        v-else
        tag="button"
        type="button"
        wrapper-tag="span"
        class="preset-apply"
        wrapper-class="preset-body"
        :disabled="busy || !canApply || locked || (!!entry.preset.stems && missing)"
        :title="
          [
            entry.preset.name,
            details(entry.preset),
            tr(entry.preset.fx?.effects.length ? 'presetFullHint' : 'presetKeepHint')
          ].join(' · ')
        "
        @click="apply(entry)"
        ><span
          ><b>{{ entry.preset.name }}</b
          ><small>{{ details(entry.preset, false) }}</small></span
        >
        <span class="mini">
          <MixtapeFxPresetCurve
            v-if="entry.thumb.effect"
            :effect="entry.thumb.effect"
            :range="entry.thumb.range"
            :beats="(entry.preset.bars ?? 1) * 4"
          />
          <svg v-else viewBox="0 -6 100 112" preserveAspectRatio="none" aria-hidden="true">
            <polyline
              v-for="(points, i) in entry.thumb.paths"
              :key="i"
              :points="points"
              vector-effect="non-scaling-stroke"
            />
          </svg>
          <small v-if="entry.preset.bars">{{
            t('mixtape.studio.autoMixCount', { n: entry.preset.bars })
          }}</small>
        </span>
      </BubbleBoxTrigger>
      <div class="preset-row-actions">
        <BubbleBoxTrigger
          v-if="canApplyAll && renamingKey !== entry.key"
          tag="button"
          wrapper-tag="span"
          type="button"
          class="preset-apply-all"
          data-preset-apply-all
          :disabled="busy"
          :title="`${tr('presetApplyAllHint')} (${unlockedCount})`"
          :aria-label="tr('presetApplyAll') + ' · ' + entry.preset.name"
          @click="applyAll(entry)"
          >{{ tr('presetApplyAll') }} · {{ unlockedCount }}</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          v-if="renamingKey !== entry.key"
          tag="button"
          wrapper-tag="span"
          type="button"
          class="preset-rename-btn"
          :data-preset-duplicate="entry.key"
          :disabled="busy"
          :title="tr('presetDuplicate')"
          :aria-label="tr('presetDuplicate') + ' · ' + entry.preset.name"
          @click="duplicatePreset(entry)"
        >
          ⧉
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          v-if="renamingKey !== entry.key"
          tag="button"
          wrapper-tag="span"
          type="button"
          class="preset-rename-btn"
          :disabled="busy"
          :title="tr('presetRename')"
          :aria-label="tr('presetRename') + ' · ' + entry.preset.name"
          @click="startRename(entry)"
          >✎</BubbleBoxTrigger
        >
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          :aria-label="
            (pending === entry.key ? tr('presetRemove') : t('common.delete')) +
            ' · ' +
            entry.preset.name
          "
          class="remove"
          :class="{ pending: pending === entry.key }"
          :title="pending === entry.key ? tr('presetRemove') : t('common.delete')"
          @click="remove(entry.key)"
          >{{ pending === entry.key ? '✓' : '×' }}</BubbleBoxTrigger
        >
      </div>
      <div
        v-if="playing === entry.key"
        class="preset-compare"
        role="group"
        :aria-label="t('mixtape.audition.compare')"
        @wheel.prevent="wheelPresetCompare"
      >
        <span v-if="!audition.ready.value" role="status">{{ tr('presetRendering') }}</span>
        <template v-else>
          <button
            type="button"
            data-preset-compare="before"
            :aria-pressed="audition.version.value === 'before'"
            @click="audition.choose('before')"
          >
            {{ tr('presetOriginal') }}
          </button>
          <button
            type="button"
            data-preset-compare="current"
            :aria-pressed="audition.version.value === 'current'"
            @click="audition.choose('current')"
          >
            {{ tr('presetAfter') }}
          </button>
        </template>
      </div>
    </div>
  </section>
</template>
<style scoped>
#mixtape-personal-presets {
  inset: auto;
  position-area: top span-right;
  position-anchor: --mixtape-personal-presets;
  position-try-fallbacks: flip-block, flip-inline;
  margin: 3px;
  padding: 10px;
  border: 1px solid var(--border);
  color: var(--text);
  background: var(--bg-elev);
  border-radius: 4px;
  max-height: min(54vh, 440px);
  width: min(380px, calc(100vw - 40px));
  box-sizing: border-box;
  box-shadow: 0 4px 17px color-mix(in srgb, var(--text) 15%, transparent);
  overflow: auto;
  font-size: 12px;
}
.preset-rename-form {
  flex: 1;
  margin-top: 0;
}
.preset-rename-input {
  flex: 1;
}
.preset-apply-all,
.preset-rename-btn {
  flex: none;
  font-size: 11px;
  padding: 2px 5px;
  white-space: nowrap;
}
.personal-presets {
  anchor-name: --mixtape-personal-presets;
}
form,
.personal-preset-row {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 6px;
}
.personal-preset-row {
  justify-content: space-between;
}
input,
button {
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 3px;
  padding: 3px 6px;
  font: inherit;
}
input {
  min-width: 0;
  flex: 1;
}
.parts,
.library-heading,
.missing {
  display: flex;
  gap: 7px;
  align-items: center;
  margin: 8px 0;
  flex-wrap: wrap;
}
.parts,
p,
small {
  font-size: 11px;
  color: var(--text-secondary);
}
.library-heading {
  border-top: 1px solid var(--border);
  padding-top: 8px;
  gap: 8px;
}
.library-io-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}
.preset-io-btn {
  height: 22px;
  padding: 0 7px;
  font-size: 11px;
}
.personal-preset-row {
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr) auto;
  padding: 3px 4px;
  border-inline-start: 2px solid var(--text-weak);
  background: var(--bg);
  border-radius: 3px;
}
.preset-row-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}
.preset-row-actions button {
  width: auto;
  min-width: 22px;
  padding: 0 5px;
}
.personal-preset-row.stem {
  border-color: var(--studio-amber);
}
.personal-preset-row.playing {
  background: color-mix(in srgb, var(--accent) 15%, var(--bg));
}
.personal-preset-row button {
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border-color: transparent;
  height: 25px;
  width: 100%;
  padding: 2px;
}
.personal-preset-row button:enabled:hover,
button:focus-visible,
form button:enabled:hover {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, var(--bg));
}
.personal-preset-row .preset-apply {
  height: 40px;
  text-align: start;
  min-width: 0;
  gap: 6px;
}
.preset-apply > span {
  min-width: 0;
  flex: 1;
}
.preset-apply small,
.preset-apply b {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  line-height: 1.5;
}
.preset-apply .mini {
  flex: none;
  width: 55px;
  text-align: center;
}
.mini svg {
  display: block;
  width: 100%;
  height: 16px;
  fill: none;
  stroke: var(--studio-deck-a);
  stroke-width: 1.4;
}
.mini polyline + polyline {
  stroke: var(--studio-deck-b);
}
.preset-compare {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  color: var(--text-secondary);
  font-size: 11px;
  min-height: 26px;
  margin-bottom: 3px;
}
.preset-compare button {
  border-color: var(--border);
}
.preset-compare button[aria-pressed='true'] {
  color: var(--text);
  background: color-mix(in srgb, var(--accent) 16%, var(--bg));
  border-color: var(--accent);
}
.preset-listen svg {
  width: 16px;
  height: 16px;
  fill: currentColor;
}
.preset-kind-filter {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
}
.preset-kind-filter button[aria-pressed='true'] {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
  background: color-mix(in srgb, var(--accent) 12%, var(--bg));
}
.personal-preset-row.is-focused {
  border-radius: 3px;
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}
.pending {
  color: var(--danger-text);
}
.remove {
  font-size: 16px;
}
form button {
  padding: 4px 10px;
}
button:enabled {
  cursor: pointer;
}
button:disabled {
  opacity: 0.5;
}
</style>
