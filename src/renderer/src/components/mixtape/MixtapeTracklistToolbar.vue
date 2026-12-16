<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatPlayerTime } from '@shared/playerTime'
import type { HarmonyMode } from '@shared/mixtapeHarmony'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import MixtapeHarmonyMode from './MixtapeHarmonyMode.vue'

export type TracklistMixHealthSummary = {
  bpmRangeText: string
  avgBpmText: string
  harmonicMatches: number
  harmonicTotal: number
  harmonicPct: number | null
  avgEnergyPct: number | null
}

export type TracklistStemProgressSummary = {
  total: number
  missingCount: number
  pendingCount: number
  percent: number
  idlePaths: string[]
}

const props = defineProps<{
  entryCount: number
  filteredCount: number
  selectionSize: number
  visibleSelectionSize: number
  allSelected: boolean
  orderAvailable: boolean
  groupCount: number
  hasEnergy: boolean
  canBulkLock: boolean
  canBulkUnlock: boolean
  harmony: HarmonyMode
  alertCount: number
  onlyClashes: boolean
  unresolvedClashCount: number
  gapCount: number
  unmutedTrimCount: number
  outputRunning: boolean
  stemProgressSummary: TracklistStemProgressSummary | null
  preparingAllStems: boolean
  mixHealthSummary: TracklistMixHealthSummary
  timelineDurationSec: number
  copiedTracklist: boolean
  search: string
}>()

const emit = defineEmits<{
  'update:search': [value: string]
  'update:onlyClashes': [value: boolean]
  menu: [event: MouseEvent]
  selectAll: [select: boolean]
  bulkLock: [locked: boolean]
  previewOrder: [mode: 'order' | 'mix']
  quickSort: [event: Event]
  setHarmony: [mode: HarmonyMode]
  resolveAllClashes: []
  closeGaps: []
  muteAllUnusedAudio: []
  openSuggestNext: []
  openAutoGain: []
  prepareAllMissingStems: []
  copyTracklistTimestamps: []
}>()

const { t } = useI18n()
const searchInput = useTemplateRef<HTMLInputElement>('searchInput')
function handleSearchEsc() {
  if (props.search) emit('update:search', '')
  else searchInput.value?.blur()
}
function onSearchKeydown(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === 'Enter') {
    event.preventDefault()
    searchInput.value?.blur()
  } else if (event.key === 'Escape') {
    event.preventDefault()
    handleSearchEsc()
  } else if (event.key === 'ArrowDown' && !event.altKey && !event.ctrlKey && !event.metaKey) {
    const listEl = document.querySelector<HTMLElement>('.studio-tracklist')
    if (listEl) {
      event.preventDefault()
      listEl.focus({ preventScroll: true })
    }
  }
}
function onToolbarKeydown(event: KeyboardEvent) {
  if (
    event.target instanceof HTMLElement &&
    event.target.closest('input, select, textarea, [contenteditable="true"]')
  )
    return
  if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key === '/') {
    event.preventDefault()
    searchInput.value?.focus({ preventScroll: true })
    searchInput.value?.select()
    return
  }
  const navForward =
    event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']'
  const navBackward = event.key === 'ArrowLeft' || event.code === 'BracketLeft' || event.key === '['
  if (!navForward && !navBackward && event.key !== 'Home' && event.key !== 'End') return
  const host = event.currentTarget as HTMLElement | null
  if (!host) return
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('button:enabled')]
  const idx = buttons.indexOf(document.activeElement as HTMLButtonElement)
  if (idx < 0 || buttons.length < 2) return
  event.preventDefault()
  const nextIdx =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : (idx + (navForward ? 1 : -1) + buttons.length) % buttons.length
  buttons[nextIdx]?.focus({ preventScroll: true })
}

defineExpose({
  focusSearch() {
    searchInput.value?.focus({ preventScroll: true })
    searchInput.value?.select()
  }
})
</script>

<template>
  <div
    class="tracklist-actions"
    @keydown="onToolbarKeydown"
    @contextmenu.prevent.stop="emit('menu', $event)"
  >
    <BubbleBoxTrigger
      tag="button"
      type="button"
      class="auto-order select-rows"
      data-track-all
      :aria-pressed="allSelected"
      :disabled="!filteredCount && !selectionSize"
      :title="t(allSelected ? 'mixtape.studio.trackClear' : 'mixtape.studio.trackAll')"
      @click="emit('selectAll', !allSelected)"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <rect x="2" y="2" width="12" height="12" rx="2" />
        <path v-if="allSelected" d="m4 8 3 3 5-6" />
        <path v-else-if="selectionSize" d="M4 8h8" /></svg
      >{{ visibleSelectionSize || filteredCount }} / {{ entryCount }}
    </BubbleBoxTrigger>
    <template v-if="visibleSelectionSize > 1">
      <button
        class="auto-order"
        type="button"
        data-bulk-lock="true"
        :disabled="!orderAvailable || !canBulkLock"
        @click="emit('bulkLock', true)"
      >
        {{ t('mixtape.studio.lockSelected') }}
      </button>
      <button
        class="auto-order"
        type="button"
        data-bulk-lock="false"
        :disabled="!orderAvailable || !canBulkUnlock"
        @click="emit('bulkLock', false)"
      >
        {{ t('mixtape.studio.unlockSelected') }}
      </button>
    </template>
    <button
      type="button"
      class="auto-order"
      :disabled="!orderAvailable"
      @click="emit('previewOrder', 'order')"
    >
      {{ t('playlist.setAutoOrder') }}
    </button>
    <button
      type="button"
      class="auto-order"
      data-harmonize
      :disabled="!orderAvailable"
      @click="emit('previewOrder', 'mix')"
    >
      {{ t('mixtape.studio.harmonize') }}
    </button>
    <select
      class="auto-order"
      data-quick-sort
      :disabled="!orderAvailable || groupCount < 2"
      :aria-label="t('mixtape.studio.quickSort.label')"
      @change="emit('quickSort', $event)"
    >
      <option value="">{{ t('mixtape.studio.quickSort.label') }}</option>
      <option value="bpmAsc">{{ t('mixtape.studio.quickSort.bpmAsc') }}</option>
      <option value="bpmDesc">{{ t('mixtape.studio.quickSort.bpmDesc') }}</option>
      <option value="keyAsc">{{ t('mixtape.studio.quickSort.keyAsc') }}</option>
      <option value="keyDesc">{{ t('mixtape.studio.quickSort.keyDesc') }}</option>
      <option value="energyAsc" :disabled="!hasEnergy">
        {{ t('mixtape.studio.quickSort.energyAsc') }}
      </option>
      <option value="energyDesc" :disabled="!hasEnergy">
        {{ t('mixtape.studio.quickSort.energyDesc') }}
      </option>
      <option value="energyArc" :disabled="!hasEnergy">
        {{ t('mixtape.studio.quickSort.energyArc') }}
      </option>
      <option value="reverse">{{ t('mixtape.studio.quickSort.reverse') }}</option>
    </select>
    <MixtapeHarmonyMode :model-value="harmony" @update:model-value="emit('setHarmony', $event)" />
    <BubbleBoxTrigger
      v-if="alertCount > 0"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="auto-order clash-filter"
      data-tracklist-alerts
      :aria-pressed="onlyClashes"
      :title="t('mixtape.studio.clashFilterHint')"
      @click="emit('update:onlyClashes', !onlyClashes)"
      @wheel.prevent="$event.deltaY && emit('update:onlyClashes', $event.deltaY < 0)"
    >
      {{ t('mixtape.studio.clashFilter') }} · {{ alertCount }}
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      v-if="unresolvedClashCount > 0"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="auto-order clash-filter"
      data-tracklist-resolve-clashes
      :disabled="outputRunning"
      :title="t('mixtape.studio.resolveAllClashesHint', { count: unresolvedClashCount })"
      @click="emit('resolveAllClashes')"
    >
      {{ t('mixtape.studio.resolveAllClashes') }} · {{ unresolvedClashCount }}
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      v-if="gapCount > 0"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="auto-order clash-filter"
      data-tracklist-close-gaps
      :disabled="outputRunning"
      :title="t('mixtape.studio.closeGapsHint', { count: gapCount })"
      @click="emit('closeGaps')"
    >
      {{ t('mixtape.studio.closeGaps') }} · {{ gapCount }}
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      v-if="unmutedTrimCount > 0"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="auto-order"
      data-tracklist-mute-unused
      :disabled="outputRunning"
      :title="t('mixtape.studio.muteAllUnusedAudioHint', { count: unmutedTrimCount })"
      @click="emit('muteAllUnusedAudio')"
    >
      {{ t('mixtape.studio.muteAllUnusedAudio') }} · {{ unmutedTrimCount }}
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      v-if="entryCount > 0"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="auto-order"
      data-tracklist-suggest-next
      :disabled="outputRunning"
      :title="t('mixtape.studio.suggestNextHint')"
      @click="emit('openSuggestNext')"
    >
      {{ t('mixtape.studio.suggestNextBtn') }}
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      v-if="entryCount > 1"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="auto-order"
      data-tracklist-auto-gain
      :disabled="outputRunning"
      :title="t('mixtape.studio.tracklistAutoGainHint')"
      @click="emit('openAutoGain')"
    >
      {{ t('mixtape.studio.tracklistAutoGain') }}
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      v-if="stemProgressSummary && stemProgressSummary.missingCount > 0"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="auto-order"
      data-tracklist-prepare-stems
      :disabled="outputRunning || preparingAllStems || !stemProgressSummary.idlePaths.length"
      :title="
        t('mixtape.studio.prepareAllStemsHint', {
          missing: stemProgressSummary.missingCount,
          total: stemProgressSummary.total
        })
      "
      @click="emit('prepareAllMissingStems')"
    >
      {{
        stemProgressSummary.pendingCount > 0 || preparingAllStems
          ? t('mixtape.studio.preparingAllStems', { percent: stemProgressSummary.percent })
          : `${t('mixtape.studio.prepareAllStems')} · ${stemProgressSummary.missingCount}`
      }}
    </BubbleBoxTrigger>
    <span class="multi-hint">{{ t('mixtape.studio.multiHint') }}</span>
    <BubbleBoxTrigger
      tag="span"
      class="tracklist-summary"
      data-tracklist-summary
      :title="
        [
          mixHealthSummary.bpmRangeText
            ? t('mixtape.studio.tracklistBpmStats', {
                range: mixHealthSummary.bpmRangeText,
                avg: mixHealthSummary.avgBpmText
              })
            : '',
          mixHealthSummary.harmonicTotal > 0
            ? t('mixtape.studio.tracklistHarmonicStats', {
                matched: mixHealthSummary.harmonicMatches,
                total: mixHealthSummary.harmonicTotal,
                pct: mixHealthSummary.harmonicPct
              })
            : '',
          mixHealthSummary.avgEnergyPct !== null
            ? `${t('mixtape.studio.setJourneyEnergy')} ${mixHealthSummary.avgEnergyPct}%`
            : ''
        ]
          .filter(Boolean)
          .join(' · ')
      "
    >
      {{
        search.trim() || onlyClashes
          ? `${filteredCount}/${entryCount}`
          : [
              entryCount,
              formatPlayerTime(timelineDurationSec),
              mixHealthSummary.bpmRangeText,
              mixHealthSummary.harmonicPct !== null ? `${mixHealthSummary.harmonicPct}%` : ''
            ]
              .filter(Boolean)
              .join(' · ')
      }}
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      type="button"
      class="auto-order"
      data-copy-tracklist
      :title="t('mixtape.studio.copyTracklistHint')"
      @click="emit('copyTracklistTimestamps')"
    >
      {{
        t(copiedTracklist ? 'mixtape.studio.copyTracklistCopied' : 'mixtape.studio.copyTracklist')
      }}
    </BubbleBoxTrigger>
    <input
      ref="searchInput"
      :value="search"
      type="search"
      class="track-search"
      data-track-search
      :aria-label="t('mixtape.studio.trackSearch')"
      :placeholder="t('mixtape.studio.trackSearch')"
      @input="emit('update:search', ($event.target as HTMLInputElement).value)"
      @keydown.stop="onSearchKeydown"
    />
  </div>
</template>

<style scoped lang="scss" src="./MixtapeStudioTracklist.scss"></style>
