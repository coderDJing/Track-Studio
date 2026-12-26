<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import type { ISongHotCue, ISongMemoryCue } from 'src/types/globals'
import type { DeckCuePreview } from '@renderer/composables/horizontalBrowse/useDeckCuePreview'
import type { DeckCuePanelMode } from '@renderer/composables/horizontalBrowse/horizontalBrowseModeShellTypes'
import type { CuePreviewRow } from '@shared/cueGenerator'
import {
  HOT_CUE_SLOT_COUNT,
  formatSongHotCueTime as clock,
  resolveSongHotCueDisplayColor,
  resolveSongHotCueLabel
} from '@shared/hotCues'
import { resolveSongMemoryCueDisplayColor, songMemoryCueKey } from '@shared/memoryCues'
import { t } from '@renderer/utils/translate'
import BubbleBoxTrigger from './bubbleBoxTrigger.vue'

const CueTemplateEditor = defineAsyncComponent(() => import('./cueTemplates/CueTemplateEditor.vue'))
const props = defineProps<{ preview: DeckCuePreview; mode: DeckCuePanelMode }>()
const preview = props.preview
const tab = ref<'hot' | 'memory'>(props.mode === 'memory' ? 'memory' : 'hot')
const candidates = computed(() => preview.result?.rows || [])
const hot = computed(() => candidates.value.filter((row) => row.kind === 'hot'))
const memory = computed(() => candidates.value.filter((row) => row.kind === 'memory'))
const both = computed(() => !!hot.value.length && !!memory.value.length)
const showMemory = computed(() => (both.value ? tab.value === 'memory' : memory.value.length > 0))
const list = ref<HTMLDivElement>()
watch([showMemory, () => preview.template.id], () => {
  if (list.value) list.value.scrollTop = 0
})
const selectedCount = (items: CuePreviewRow[]) =>
  items.filter((row) => row.status === 'ready').length

const buildRow = (
  label: string,
  candidate?: CuePreviewRow,
  saved?: ISongHotCue | ISongMemoryCue
) => {
  const cue = saved ?? candidate?.hotCue ?? candidate?.memoryCue
  const reason = !saved && candidate?.reason ? t('cueEditor.skip.' + candidate.reason) : ''
  const color = !cue
    ? undefined
    : 'slot' in cue
      ? resolveSongHotCueDisplayColor(cue)
      : resolveSongMemoryCueDisplayColor(cue)
  const time = clock(cue?.sec)
  const name = cue?.comment ?? (saved ? t('deckCues.existing') : '')
  const loop = cue?.isLoop ? 'Loop ' + clock(cue.loopEndSec) : ''
  const backup = !saved && candidate?.usedFallback ? t('deckCues.backup') : ''
  const text = [label, cue ? time : '', name, loop, reason, backup, saved && t('deckCues.locked')]
    .filter(Boolean)
    .join(' · ')
  return {
    label,
    key: saved
      ? 'slot' in saved
        ? label
        : 'saved-' + songMemoryCueKey(saved)
      : candidate?.id || label,
    saved: !!saved,
    selectable: !saved && !!cue && !!candidate && candidate.status !== 'skipped',
    checked: candidate?.status === 'ready',
    id: candidate?.id ?? '',
    color,
    sec: cue?.sec,
    time,
    name,
    loop,
    reason,
    backup,
    title: cue ? t('deckCues.listen', { name: text }) : text
  }
}
const rows = computed(() => {
  if (showMemory.value) {
    const generated = memory.value.map((row) => buildRow('M' + (row.ruleIndex + 1), row))
    const existing = (preview.song?.memoryCues || []).map((cue) => buildRow('M', undefined, cue))
    return [...generated, ...existing].sort((a, b) => (a.sec ?? Infinity) - (b.sec ?? Infinity))
  }
  return Array.from({ length: HOT_CUE_SLOT_COUNT }, (_, slot) =>
    buildRow(
      resolveSongHotCueLabel(slot),
      hot.value.find((row) => row.slot === slot),
      preview.song?.hotCues?.find((cue) => cue.slot === slot)
    )
  )
})
const applyTip = computed(() => {
  if (!preview.count) return t('deckCues.nothing')
  return t(preview.single ? 'deckCues.applyEdit' : 'deckCues.applyBatch', { count: preview.count })
})
const chooseTemplate = (event: Event) => {
  const input = event.target as HTMLSelectElement
  if (input.value) preview.choose(input.value)
  else {
    input.value = preview.template.id
    preview.managing = true
  }
}
</script>

<template>
  <div
    class="cue-preview"
    :class="{ 'is-single': preview.single }"
    :aria-label="t('deckCues.open')"
    @pointerdown="preview.focus"
    @focusin="preview.focus"
  >
    <div v-if="preview.single" class="drop-list" :aria-label="t('deckCues.dropList')">
      <span v-if="!preview.drops.length" class="empty">{{ t('deckCues.noDrop') }}</span>
      <div v-for="(sec, i) in preview.drops" :key="sec" class="drop">
        <BubbleBoxTrigger
          tag="button"
          type="button"
          class="jump"
          :title="t('deckCues.jump', { name: 'Drop ' + (i + 1) })"
          @click="preview.seek(sec)"
        >
          <span>Drop {{ i + 1 }}</span>
          <span>{{ clock(sec) }}</span>
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="span"
          class="remove"
          :title="t('deckCues.removeAt', { name: 'Drop ' + (i + 1) })"
        >
          <button
            type="button"
            :aria-label="t('deckCues.removeAt', { name: 'Drop ' + (i + 1) })"
            :disabled="preview.busy"
            @click="preview.toggleDrop(sec)"
          >
            ×
          </button>
        </BubbleBoxTrigger>
      </div>
    </div>
    <div v-if="both" class="tabs">
      <button type="button" :aria-pressed="!showMemory" @click="tab = 'hot'">
        HOT CUE · {{ selectedCount(hot) }}
      </button>
      <button type="button" :aria-pressed="showMemory" @click="tab = 'memory'">
        MEMORY · {{ selectedCount(memory) }}
      </button>
    </div>
    <div ref="list" class="cue-list">
      <div
        v-for="row in rows"
        :key="row.key"
        class="candidate"
        :class="{ 'is-checked': row.checked, 'is-saved': row.saved, 'is-skipped': row.reason }"
      >
        <BubbleBoxTrigger tag="span" class="row-anchor" :title="row.title">
          <button
            type="button"
            class="listen"
            :aria-label="row.title"
            :disabled="row.sec === undefined"
            @click="row.sec !== undefined && preview.audition(row.sec)"
          >
            <span class="badge" :style="{ '--marker': row.color }">{{ row.label }}</span>
            <span v-if="row.reason" class="reason">{{ row.reason }}</span>
            <template v-else>
              <span class="time">{{ row.time }}</span>
              <span v-if="row.loop" class="loop">↻</span>
              <span v-if="row.backup" class="backup">{{ row.backup }}</span>
              <span class="name">{{ row.name }}</span>
            </template>
          </button>
        </BubbleBoxTrigger>
        <BubbleBoxTrigger v-if="row.saved" tag="span" class="end" :title="t('deckCues.locked')">
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
            <rect x="3" y="7" width="10" height="7" rx="1" />
            <path d="M5 7V5a3 3 0 0 1 6 0v2" />
          </svg>
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          v-else-if="row.selectable"
          tag="label"
          class="end"
          :title="t('deckCues.select', { name: row.label + ' · ' + row.time })"
        >
          <input
            type="checkbox"
            :checked="row.checked"
            :disabled="preview.busy"
            :aria-label="t('deckCues.select', { name: row.label + ' · ' + row.time })"
            @change="preview.toggleCue(row.id)"
          />
        </BubbleBoxTrigger>
      </div>
    </div>
    <BubbleBoxTrigger v-if="preview.error" role="alert" class="error" :title="preview.error">
      {{ preview.error }}
    </BubbleBoxTrigger>
    <div class="actions">
      <BubbleBoxTrigger tag="span" class="select" :title="preview.template.name">
        <select
          :value="preview.template.id"
          :aria-label="t('deckCues.template')"
          :disabled="preview.busy"
          @change="chooseTemplate"
        >
          <option v-for="entry in preview.templates" :key="entry.id" :value="entry.id">
            {{ entry.name }}
          </option>
          <option value="">{{ t('deckCues.manage') }}</option>
        </select>
      </BubbleBoxTrigger>
      <BubbleBoxTrigger tag="span" :title="t('deckCues.add')">
        <button type="button" class="add" :disabled="preview.busy" @click="preview.addAtPlayhead">
          +Drop
        </button>
      </BubbleBoxTrigger>
      <BubbleBoxTrigger tag="span" :title="applyTip">
        <button
          type="button"
          class="apply"
          :disabled="!preview.canApply"
          :aria-label="applyTip"
          @click="preview.apply"
        >
          {{ t('deckCues.apply') }}
        </button>
      </BubbleBoxTrigger>
      <BubbleBoxTrigger tag="span" :title="t('deckCues.cancel')" shortcut="Esc">
        <button
          type="button"
          class="close"
          :disabled="preview.busy"
          :aria-label="t('deckCues.cancel')"
          @click="preview.close"
        >
          ×
        </button>
      </BubbleBoxTrigger>
    </div>
    <CueTemplateEditor
      v-if="preview.managing && preview.result"
      :songs="preview.trialSongs"
      :template-id="preview.template.id"
      :drops="preview.drops"
      :duration-sec="preview.result.durationSec"
      :sections="preview.result.sections"
      :clips="preview.clips"
      @close="preview.managing = false"
      @saved="preview.choose"
    />
  </div>
</template>

<style lang="scss" scoped src="./HorizontalBrowseCuePreview.scss"></style>
