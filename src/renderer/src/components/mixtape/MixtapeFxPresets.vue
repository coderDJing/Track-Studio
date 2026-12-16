<script setup lang="ts">
import { fxDragKey, useFxDragSource } from '../../composables/mixtape/studioFxDrag'
import { inject, onMounted, onScopeDispose, computed, ref, watch, shallowRef, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import type { StudioFxRange, StudioTransitionEffect } from '@shared/mixtapeStudioTransitionFx'
import { saveFxPreset } from '../../composables/mixtape/studioFxPresets'
import { useScratchFavorites } from '../../composables/mixtape/useScratchFavorites'
import { useStudioFxFavorites } from '../../composables/mixtape/useStudioFxFavorites'
import {
  readFxLibrary,
  filterFxLibrary,
  fxLibraryItems,
  fxLibraryId,
  type FxPresetTarget,
  type FxLibraryBank,
  type FxLibraryItem
} from '../../composables/mixtape/studioFxLibrary'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import { VST_SLOTS } from '@shared/mixtapeVst'
import {
  vstLibraryItems,
  type VstLibraryItem,
  type VstRack,
  type LibraryScope
} from '../../composables/mixtape/studioVstLibrary'
import MixtapeVstPresetCurve from './MixtapeVstPresetCurve.vue'
import MixtapeFxPresetCurve from './MixtapeFxPresetCurve.vue'
const props = defineProps<{
  effect: StudioTransitionEffect
  bank?: FxLibraryBank
  rack?: VstRack
  filterUid?: string
  target: FxPresetTarget
  canReplace: boolean
  range: StudioFxRange
  beats: number
  trial: boolean
  busy: boolean
}>()
const emit = defineEmits<{ apply: [item: FxLibraryItem, replace: boolean]; close: [] }>()
const { t } = useI18n()
const label = (effect: StudioTransitionEffect) => t('mixtape.studio.transitionEffects.' + effect)
const tr = (key: string) => t('mixtape.studio.' + key)
const beatsText = (n: number) => t('mixtape.studio.fxLibraryBeat', { n: Number(n.toFixed(2)) })
const drag = useFxDragSource(inject(fxDragKey))
onScopeDispose(drag.cancel)
const { favorites, lengths } = useStudioFxFavorites()
const catalog = shallowRef(readFxLibrary())
const scope = defineModel<LibraryScope>('scope', { required: true })
const vstTab = computed(() => scope.value === 'vst')
const plugins = computed(() => {
  const v = props.rack
  return v
    ? vstLibraryItems(
        v.catalog.value.effects,
        v.favorites.value,
        scope.value,
        query.value,
        props.filterUid
      )
    : []
})
const full = computed(() => !!props.rack && props.rack.usedSlots.value >= VST_SLOTS)
const pluginBusy = computed(
  () =>
    props.busy ||
    props.rack?.scanning.value ||
    props.rack?.locked.value ||
    props.rack?.inspecting.value
)
const pluginInfo = (item: VstLibraryItem) => {
  if (!item.plugin) return tr('vstLibraryMissing')
  const text = item.source === 'saved' ? item.plugin.name : item.plugin.vendor
  return [
    'VST3',
    item.width
      ? Number(item.width.toFixed(2)) + ' s'
      : item.preset
        ? Math.round(item.preset.mix * 100) + '%'
        : '',
    text
  ]
    .filter(Boolean)
    .join(' · ')
}
const pluginHint = (item: VstLibraryItem) =>
  [
    item.name,
    pluginInfo(item),
    full.value
      ? tr('vstLibraryFull')
      : item.plugin
        ? props.target === 'sample'
          ? tr('fxLibrarySample')
          : item.width
            ? tr('vstMotionHint')
            : tr('vstAdd')
        : ''
  ]
    .filter(Boolean)
    .join(' · ')
const vstKey = (id: string) => 'vst:' + id
function removeVst(id: string) {
  if (pluginBusy.value || !props.rack) return
  if (pending.value === vstKey(id)) {
    props.rack.saveFavorite(id)
    pending.value = ''
  } else pending.value = vstKey(id)
}
function addVst(item: VstLibraryItem, event: MouseEvent) {
  if (!drag.clicked(event) || !item.plugin || pluginBusy.value || full.value) return
  void props.rack?.addFromLibrary(item)
}
let loaded = false
watch(
  [scope, () => props.rack?.favorites.value.length],
  () => {
    const rack = props.rack
    if (
      loaded ||
      !rack ||
      scope.value === 'bank' ||
      scope.value === 'effect' ||
      (!vstTab.value && !rack.favorites.value.length)
    )
      return
    loaded = true
    void rack.load('list')
  },
  { immediate: true }
)
const query = ref('')
const field = ref<HTMLInputElement>()
const search = ref<HTMLInputElement>()
const library = ref<HTMLElement>()
const name = ref('')
const pending = ref('')
const failed = ref(false)
const saved = ref('')
const bank = computed(() => props.bank ?? { id: '', items: [props.effect] })
const scopes = computed(
  () =>
    [
      ['bank', bank.value.id ? tr('fxBank.' + bank.value.id) : label(props.effect)],
      ['effect', tr('fxLibraryFilter')],
      ['all', tr('fxLibraryAll')],
      ['personal', tr('fxLibraryMine')],
      ['favorites', tr('fxLibraryFavorites')],
      ...(props.rack ? [['vst', tr('vstLibraryScope')]] : [])
    ] as const
)
function onScopeWheel(event: WheelEvent) {
  const list = scopes.value
  if (list.length < 2) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const current = list.findIndex(([id]) => id === scope.value)
  if (current < 0) return
  const next = Math.max(0, Math.min(list.length - 1, current + (delta > 0 ? 1 : -1)))
  if (next !== current) scope.value = list[next][0] as LibraryScope
}
const { pins, togglePin, pinError } = useScratchFavorites()
const all = computed(() =>
  fxLibraryItems(catalog.value.items, favorites.value, lengths.value, tr, pins.value)
)
const items = computed(() =>
  scope.value === 'vst'
    ? []
    : filterFxLibrary(all.value, scope.value, bank.value, props.effect, query.value, label)
)
const existing = computed(() =>
  catalog.value.items.some(
    (item) => item.effect === props.effect && item.name === name.value.trim()
  )
)
const failedRead = computed(() => catalog.value.errors.includes(props.effect))
const action = computed(() =>
  tr(
    props.target === 'track'
      ? 'fxLibraryInsert'
      : props.target === 'sample'
        ? 'fxLibrarySample'
        : 'fxLibraryPair'
  )
)
const summary = (item: FxLibraryItem) => label(item.effect) + ' · ' + beatsText(item.beats)
const sourceLabel = {
  saved: 'fxLibraryMine',
  starter: 'fxLibraryStarter',
  favorite: 'fxLibraryStar'
} as const
const hint = (item: FxLibraryItem) =>
  tr(sourceLabel[item.source]) +
  ' · ' +
  label(item.effect) +
  ' · ' +
  t('mixtape.studio.fxPresetHint', {
    name: item.name,
    beats: Number(item.beats.toFixed(2)),
    mix: Math.round(100 * (item.range.mix ?? 1))
  }) +
  ' · ' +
  action.value
const sourceName = computed(
  () => (props.trial ? tr('fxLibraryPreview') + ' · ' : '') + label(props.effect)
)
const sourceInfo = computed(
  () =>
    beatsText(props.beats) +
    ' · ' +
    tr('fxMix') +
    ' ' +
    Math.round(100 * (props.range.mix ?? 1)) +
    '%'
)
function focusName() {
  field.value?.focus()
  field.value?.select()
}
onMounted(() => search.value?.focus({ preventScroll: true }))
defineExpose({ focusName })
function reload() {
  catalog.value = readFxLibrary()
  pending.value = ''
}
function sync(event: StorageEvent) {
  if (!event.key || event.key.startsWith('mixtape.studio.fxPresets.v1.')) reload()
}
window.addEventListener('storage', sync)
onScopeDispose(() => window.removeEventListener('storage', sync))
watch(
  () => props.effect,
  () => {
    name.value = ''
    saved.value = ''
    pending.value = ''
    failed.value = false
  }
)
watch([scope, query, () => props.filterUid, () => bank.value.id, () => props.effect], () => {
  pending.value = ''
  if (library.value) library.value.scrollTop = 0
})
async function save() {
  const title = name.value.trim()
  if (!title || props.busy || failedRead.value) return
  try {
    saveFxPreset(props.effect, title, { range: props.range, beats: props.beats })
    failed.value = false
    name.value = ''
    saved.value = title
    scope.value = 'bank'
    query.value = ''
    reload()
    await nextTick()
    if (library.value) library.value.scrollTop = 0
  } catch {
    failed.value = true
  }
}
function remove(item: FxLibraryItem) {
  if (props.busy || item.source !== 'saved') return
  const id = fxLibraryId(item)
  if (pending.value !== id) {
    pending.value = id
    return
  }
  try {
    saveFxPreset(item.effect, item.name)
    saved.value = ''
    failed.value = false
    reload()
  } catch {
    failed.value = true
  }
}
function clearSearch() {
  query.value = ''
  search.value?.focus()
}
function escape(e?: KeyboardEvent) {
  if (e?.target === field.value) {
    if (name.value) {
      name.value = ''
      saved.value = ''
    } else {
      search.value?.focus({ preventScroll: true })
    }
    return
  }
  if (pending.value) pending.value = ''
  else if (query.value) query.value = ''
  else emit('close')
}
function stepScope(direction: -1 | 1) {
  const list = scopes.value
  if (list.length < 2) return
  const current = list.findIndex(([id]) => id === scope.value)
  if (current < 0) return
  const next = Math.max(0, Math.min(list.length - 1, current + direction))
  if (next !== current) scope.value = list[next][0] as LibraryScope
}
function navigate(e: KeyboardEvent) {
  const grid = library.value
  if (!grid || props.busy || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
  const fromSearch = e.target === search.value
  if (fromSearch && e.key !== 'ArrowDown') return
  if (
    !fromSearch &&
    !(e.target instanceof HTMLButtonElement && e.target.hasAttribute('data-preset-apply'))
  )
    return
  const buttons = Array.from(
    grid.querySelectorAll<HTMLButtonElement>('[data-preset-apply]:enabled')
  )
  const index = buttons.findIndex((b) => b === e.target)
  // Grid columns change with the width of the dock, not just the window.
  const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length
  let to: number
  switch (e.key) {
    case 'ArrowDown':
      to = fromSearch ? 0 : index + columns
      break
    case 'ArrowUp':
      to = index - columns
      break
    case 'ArrowLeft':
      to = Math.max(0, index - 1)
      break
    case 'ArrowRight':
      to = index + 1
      break
    case 'Home':
      to = 0
      break
    case 'End':
      to = buttons.length - 1
      break
    default:
      return
  }
  e.preventDefault()
  if (to < 0) return search.value?.focus()
  const next = buttons[Math.min(to, buttons.length - 1)]
  next?.focus({ preventScroll: true })
  next?.scrollIntoView({ block: 'nearest' })
}
function key(e: KeyboardEvent) {
  if (e.isComposing) return
  const inTextInput = e.target === search.value || e.target === field.value
  if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
    const digitMatch = /^Digit([1-6])$/.exec(e.code)
    if (digitMatch) {
      const targetScope = scopes.value[Number(digitMatch[1]) - 1]
      if (targetScope) {
        e.preventDefault()
        scope.value = targetScope[0] as LibraryScope
      }
      return
    }
    if (e.code === 'BracketLeft' || e.code === 'BracketRight' || e.key === '[' || e.key === ']') {
      e.preventDefault()
      stepScope(e.code === 'BracketRight' || e.key === ']' ? 1 : -1)
      return
    }
  }
  if (!inTextInput && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === '[' || e.key === ']')) {
    e.preventDefault()
    stepScope(e.key === ']' ? 1 : -1)
    return
  }
  if (
    e.target instanceof HTMLButtonElement &&
    e.target.hasAttribute('data-preset-apply') &&
    !props.busy &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.altKey
  ) {
    const entry = e.target.closest('.entry')
    if ((e.shiftKey && e.key === 'Enter') || (!e.shiftKey && (e.key === 'r' || e.key === 'R'))) {
      const replaceBtn = entry?.querySelector<HTMLButtonElement>('[data-preset-replace]:enabled')
      if (replaceBtn) {
        e.preventDefault()
        if (!e.repeat) replaceBtn.click()
        return
      }
    }
    if (!e.shiftKey && (e.key === 'Delete' || e.key === 'Backspace')) {
      const deleteBtn = entry?.querySelector<HTMLButtonElement>('[data-preset-delete]:enabled')
      if (deleteBtn) {
        e.preventDefault()
        if (!e.repeat) deleteBtn.click()
        return
      }
    }
    if (!e.shiftKey && (e.key === 'p' || e.key === 'P' || e.key === 'f' || e.key === 'F')) {
      const pinBtn = entry?.querySelector<HTMLButtonElement>('[data-preset-pin]:enabled')
      if (pinBtn) {
        e.preventDefault()
        if (!e.repeat) pinBtn.click()
        return
      }
    }
  }
  if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') return navigate(e)
  if (
    e.key === 'Enter' &&
    e.target instanceof HTMLButtonElement &&
    e.target.hasAttribute('data-preset-apply')
  ) {
    e.preventDefault()
    if (!e.repeat && !props.busy) e.target.click()
    return
  }
  if (e.repeat) return
  if (e.key === 'Escape') {
    e.preventDefault()
    escape(e)
  } else if ((e.metaKey || e.ctrlKey) && e.code === 'KeyF') {
    e.preventDefault()
    search.value?.focus()
    search.value?.select()
  } else if (e.key === 'Enter' && e.target === search.value && !props.busy) {
    e.preventDefault()
    library.value?.querySelector<HTMLButtonElement>('[data-preset-apply]')?.click()
  }
}
const deleteLabel = (item: FxLibraryItem) =>
  tr(pending.value === fxLibraryId(item) ? 'fxPresetConfirm' : 'fxPresetDelete') + ' · ' + item.name
</script>
<template>
  <section class="presets" data-fx-library @keydown.stop="key">
    <div class="browser">
      <header>
        <BubbleBoxTrigger
          tag="button"
          type="button"
          data-preset-close
          :title="tr('fxPresetClose')"
          shortcut="Esc"
          :aria-label="tr('fxPresetClose')"
          @click="emit('close')"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M7 3 2 8l5 5M2 8h12" stroke="currentColor" fill="none" stroke-width="1.3" />
          </svg>
        </BubbleBoxTrigger>
        <select
          v-model="scope"
          data-preset-scope
          :aria-label="tr('fxLibraryScope')"
          @wheel.prevent="onScopeWheel"
        >
          <option v-for="[id, text] in scopes" :key="id" :value="id">{{ text }}</option>
        </select>
        <label class="search">
          <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
            <circle
              cx="6.5"
              cy="6.5"
              r="4.6"
              fill="none"
              stroke="currentColor"
              stroke-width="1.4"
            />
            <path d="m10 10 4 4" stroke="currentColor" stroke-width="1.4" />
          </svg>
          <input
            ref="search"
            v-model="query"
            data-preset-search
            :placeholder="
              tr(
                vstTab
                  ? 'vstSearch'
                  : rack && scope !== 'bank' && scope !== 'effect'
                    ? 'vstLibrarySearch'
                    : 'fxLibrarySearch'
              )
            "
            :aria-label="tr(vstTab ? 'vstSearch' : 'fxLibrarySearch')"
          />
          <BubbleBoxTrigger
            v-if="query"
            tag="button"
            type="button"
            :title="tr('fxLibraryClear')"
            :aria-label="tr('fxLibraryClear')"
            @click="clearSearch"
            >×</BubbleBoxTrigger
          >
        </label>
        <output aria-live="polite">{{ items.length + plugins.length }}</output>
      </header>
      <div v-if="items.length || plugins.length" ref="library" class="library">
        <div
          v-for="item of items"
          :key="fxLibraryId(item)"
          class="entry"
          :data-preset-effect="item.effect"
          :data-preset-source="item.source"
          :class="{
            saved: item.source === 'saved' && item.name === saved && item.effect === effect
          }"
        >
          <BubbleBoxTrigger
            tag="button"
            type="button"
            wrapper-tag="span"
            :title="hint(item)"
            :aria-label="hint(item)"
            data-preset-apply
            :disabled="busy"
            @pointerdown="drag.down($event, item.effect, item)"
            @pointermove="drag.move"
            @pointerup="drag.end"
            @pointercancel="drag.end"
            @lostpointercapture="drag.end"
            @click="drag.clicked($event) && emit('apply', item, false)"
          >
            <MixtapeFxPresetCurve
              class="thumb"
              :effect="item.effect"
              :beats="item.beats"
              :range="item.range"
            />
            <span class="meta">
              <strong><i v-if="item.source === 'favorite'">★ </i>{{ item.name }}</strong>
              <small>{{ summary(item) }}</small>
            </span>
          </BubbleBoxTrigger>
          <BubbleBoxTrigger
            v-if="canReplace && item.effect === effect"
            tag="button"
            type="button"
            wrapper-tag="span"
            data-preset-replace
            :disabled="busy"
            :title="tr('fxLibraryReplace')"
            :aria-label="tr('fxLibraryReplace') + ' · ' + item.name"
            @click="emit('apply', item, true)"
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path
                d="M2 5h11L10 2m4 9H3l3 3"
                fill="none"
                stroke="currentColor"
                stroke-width="1.4"
              />
            </svg>
          </BubbleBoxTrigger>
          <BubbleBoxTrigger
            v-if="item.source === 'starter' && item.range.scratch"
            tag="button"
            type="button"
            wrapper-tag="span"
            :title="tr(item.pinned ? 'scratchUnpin' : 'scratchPin')"
            :aria-label="tr(item.pinned ? 'scratchUnpin' : 'scratchPin') + ' · ' + item.name"
            data-preset-pin
            :aria-pressed="!!item.pinned"
            @click="togglePin(item.range.scratch.pattern)"
          >
            {{ item.pinned ? '♥' : '♡' }}
          </BubbleBoxTrigger>
          <BubbleBoxTrigger
            v-if="item.source === 'saved'"
            tag="button"
            wrapper-tag="span"
            type="button"
            data-preset-delete
            :disabled="busy"
            :class="{ confirm: pending === fxLibraryId(item) }"
            :aria-label="deleteLabel(item)"
            :title="deleteLabel(item)"
            @click="remove(item)"
            @blur="pending = ''"
            >{{ pending === fxLibraryId(item) ? '✓' : '×' }}</BubbleBoxTrigger
          >
        </div>
        <template v-if="rack">
          <div
            v-for="item of plugins"
            :key="item.preset ? 'p:' + item.preset.id : 'v:' + item.uid"
            class="entry vst"
            :data-plugin-source="item.source"
            :data-library-plugin="item.uid"
          >
            <BubbleBoxTrigger
              tag="button"
              wrapper-tag="span"
              type="button"
              data-preset-apply
              :title="pluginHint(item)"
              :aria-label="pluginHint(item)"
              :disabled="pluginBusy || full || !item.plugin"
              @pointerdown="drag.downVst($event, rack, item)"
              @pointermove="drag.move"
              @pointerup="drag.end"
              @pointercancel="drag.end"
              @lostpointercapture="drag.end"
              @click="addVst(item, $event)"
            >
              <MixtapeVstPresetCurve v-if="item.preset" class="thumb" :preset="item.preset" />
              <span v-else class="plug-add" aria-hidden="true">＋</span>
              <span class="meta"
                ><strong><i v-if="item.source === 'favorite'">★ </i>{{ item.name }}</strong
                ><small>{{ pluginInfo(item) }}</small></span
              >
            </BubbleBoxTrigger>
            <BubbleBoxTrigger
              v-if="item.preset"
              tag="button"
              wrapper-tag="span"
              type="button"
              data-preset-delete
              :disabled="pluginBusy"
              :class="{ confirm: pending === vstKey(item.preset.id) }"
              :title="
                tr(pending === vstKey(item.preset.id) ? 'fxPresetConfirm' : 'fxPresetDelete') +
                ' · ' +
                item.name
              "
              :aria-label="
                tr(pending === vstKey(item.preset.id) ? 'fxPresetConfirm' : 'fxPresetDelete') +
                ' · ' +
                item.name
              "
              @blur="pending = ''"
              @click="removeVst(item.preset.id)"
              >{{ pending === vstKey(item.preset.id) ? '✓' : '×' }}</BubbleBoxTrigger
            >
          </div>
        </template>
      </div>
      <div v-else class="empty">
        {{
          tr(
            vstTab && rack?.scanning.value
              ? 'vstWaiting'
              : vstTab && !query
                ? 'vstLibraryEmpty'
                : query || scope !== 'bank'
                  ? 'fxLibraryEmpty'
                  : 'fxPresetEmpty'
          )
        }}
        <button
          v-if="vstTab && rack && !query"
          type="button"
          :disabled="pluginBusy"
          @click="rack.openSlot()"
        >
          {{ tr('vstBrowse') }}
        </button>
        <button v-else-if="scope !== 'all' && !vstTab" type="button" @click="scope = 'all'">
          {{ tr('fxLibraryAll') }}
        </button>
        <button v-else-if="query" type="button" @click="clearSearch">
          {{ tr('fxLibraryClear') }}
        </button>
      </div>
    </div>
    <aside v-if="vstTab && rack">
      <strong>{{ tr('vstRack') }}</strong>
      <small>{{
        t('mixtape.studio.vstLibrarySlot', { n: rack.usedSlots.value, max: VST_SLOTS })
      }}</small>
      <div class="slots" :aria-label="tr('vstChain')" role="group">
        <BubbleBoxTrigger
          v-for="(slot, i) of rack.chain.value"
          :key="slot.id"
          tag="button"
          type="button"
          wrapper-tag="span"
          :data-plugin-slot="i"
          :disabled="pluginBusy"
          :aria-label="i + 1 + ' · ' + slot.name"
          :title="i + 1 + ' · ' + slot.name + (slot.bypass ? ' · ' + tr('vstBypass') : '')"
          :class="{ bypass: slot.bypass }"
          @click="rack.openSlot(slot.id)"
          >{{ i + 1 }}</BubbleBoxTrigger
        >
        <i
          v-for="i of VST_SLOTS - rack.chain.value.length"
          :key="i"
          :class="{ trimmed: i <= rack.trimmedSlots.value.length }"
        />
      </div>
      <span v-if="full || rack.error.value" role="alert">{{
        full ? tr('vstLibraryFull') : rack.error.value
      }}</span>
      <button
        type="button"
        data-plugin-rack
        :disabled="pluginBusy"
        @click="rack.openSlot(rack.slot.value?.id)"
      >
        {{ tr('vstLibraryOpen') }}
      </button>
    </aside>
    <form v-else @submit.prevent="save">
      <BubbleBoxTrigger
        tag="strong"
        :title="tr('fxLibrarySave') + ' · ' + sourceName + ' · ' + sourceInfo"
        data-preset-source-label
        >{{ sourceName }}</BubbleBoxTrigger
      >
      <small>{{ sourceInfo }}</small>
      <MixtapeFxPresetCurve class="source" :effect="effect" :range="range" :beats="beats" />
      <input
        ref="field"
        v-model="name"
        data-preset-name
        maxlength="48"
        :aria-label="tr('fxPresetName')"
        :placeholder="tr('fxPresetName')"
        @input="saved = ''"
      />
      <button type="submit" data-preset-save :disabled="!name.trim() || busy || failedRead">
        {{ tr(saved ? 'fxLibraryDone' : existing ? 'fxPresetUpdate' : 'fxPresetSave') }}
      </button>
      <span v-if="failed || pinError || catalog.errors.length" role="alert"
        >{{ tr('fxPresetError') }} {{ catalog.errors.map(label).join(' / ') }}</span
      >
    </form>
  </section>
</template>
<style scoped>
.presets {
  grid-column: 2/-1;
  display: grid;
  grid-template-columns: subgrid;
  align-self: stretch;
  min-width: 0;
  min-height: 0;
  color: var(--text-secondary);
}
.browser,
aside,
form {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
header,
.search,
.entry,
.empty {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
input,
select,
button,
.search {
  box-sizing: border-box;
  min-width: 0;
  height: 21px;
  font: inherit;
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 2px;
  background: var(--bg-elev);
  padding: 0 5px;
}
button,
select {
  cursor: pointer;
}
button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
button:disabled {
  cursor: default;
  opacity: 0.5;
}
button:enabled:hover,
.entry:focus-within,
.entry:hover,
.entry.saved {
  border-color: var(--studio-amber);
  color: var(--studio-amber);
}
button:focus-visible,
input:focus-visible,
select:focus-visible,
.search:focus-within {
  outline: 1px solid var(--studio-transition);
  outline-offset: -1px;
}
header select {
  max-width: 40%;
}
header output {
  min-width: 2ch;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.search {
  flex: 1;
  color: var(--text-weak);
  padding-right: 2px;
}
.search svg {
  flex: none;
}
.search input,
.search button,
.search input:focus-visible {
  border: none;
  background: transparent;
  padding: 0;
  outline: none;
}
.search input {
  width: 100%;
}
.search button {
  width: 18px;
}
.library {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 182px), 1fr));
  align-content: start;
  gap: 4px;
  overflow: auto;
  max-height: 117px;
  scrollbar-width: thin;
}
.entry {
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 3px;
  padding: 1px 2px;
  gap: 1px;
}
.entry > span:first-child {
  min-width: 0;
  flex: 1;
}
.entry button {
  border: none;
  background: transparent;
  padding: 0 3px;
  height: 31px;
}
.entry button:not([data-preset-apply]) {
  width: 19px;
  font-size: 14px;
  color: var(--text-secondary);
}
.entry button:not([data-preset-apply]).confirm,
.entry button[aria-pressed='true'],
.entry button:enabled:hover,
.meta i {
  color: var(--studio-amber);
}
[data-preset-apply] {
  width: 100%;
  justify-content: flex-start;
  gap: 6px;
  cursor: grab;
  touch-action: none;
  user-select: none;
  text-align: left;
}
.plug-add {
  font-size: 16px;
  display: grid;
  place-items: center;
  width: 23px;
  height: 23px;
  color: var(--studio-sample);
  background: var(--waveform-bg);
  border-radius: 2px;
}
.slots {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 2px;
  margin: 3px 0;
}
.slots {
  align-items: center;
}
.slots i {
  height: 5px;
  background: var(--border);
}
.slots i.trimmed {
  background: var(--text-weak);
}
.slots button {
  width: 100%;
  height: 17px;
  font-size: 10px;
  padding: 0;
  border: 0;
  border-bottom: 2px solid var(--studio-sample);
}
.slots button.bypass {
  border-color: var(--text-weak);
  color: var(--text-weak);
}
.slots button:hover:enabled {
  border-color: var(--studio-amber);
}
aside [role='alert'] {
  overflow: auto;
  scrollbar-width: thin;
}

.thumb {
  width: 38px;
  height: 23px;
  flex: none;
}
.meta {
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  display: grid;
  gap: 1px;
}
strong,
small {
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--text);
  font-size: 11px;
  line-height: 13px;
}
strong {
  font-weight: 500;
}
small {
  color: var(--text-secondary);
  font-size: 10px;
}
.empty {
  margin: auto;
  flex-wrap: wrap;
}
aside,
form {
  gap: 4px;
  align-self: stretch;
  justify-content: center;
}
form .source {
  height: 32px;
  width: 100%;
}
form button {
  color: var(--studio-amber);
}
[role='alert'] {
  color: var(--studio-amber);
}
@container fx (max-height:185px) {
  .library {
    max-height: 94px;
  }
  form .source {
    height: 22px;
  }
}
@container fx (max-height:155px) {
  .browser,
  aside,
  form {
    gap: 3px;
  }
  .library {
    max-height: 73px;
    gap: 3px;
  }
  form .source {
    height: 16px;
  }
  form input,
  form button {
    height: 18px;
  }
}
@media (max-width: 525px) {
  .presets {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .library {
    max-height: 115px;
  }
  aside,
  form {
    display: grid;
    align-items: center;
    grid-template-columns: minmax(0, 1fr) auto;
  }
  form .source {
    display: none;
  }
}
@media (max-width: 475px) {
  .presets {
    grid-column: 1/-1;
  }
}
</style>
