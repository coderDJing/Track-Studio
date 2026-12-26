<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import type { OverlayScrollbars } from 'overlayscrollbars'
import type { ISongInfo } from 'src/types/globals'
import BaseSelect, { type SelectOption } from '@renderer/components/BaseSelect.vue'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useAnchoredPopover } from '@renderer/composables/useAnchoredPopover'
import { resolveOtherHorizontalBrowseDeck } from '@renderer/composables/horizontalBrowse/horizontalBrowseBeatSyncDecks'
import { beginHorizontalBrowseDeckInteraction } from '@renderer/composables/horizontalBrowse/horizontalBrowseInteractionTimeline'
import type { HorizontalBrowseDeckKey } from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'
import {
  collectNextTrackMatches,
  isNextTrackCandidatePlayable,
  nextTrackSongId,
  rankNextTrackMatches,
  withinNextTrackSpeedRange,
  type NextTrackEnergyDirection,
  type NextTrackMatch
} from '@renderer/composables/horizontalBrowse/horizontalBrowseNextTrackRanking'
import { useNextTrackVirtualRows } from '@renderer/composables/horizontalBrowse/useNextTrackVirtualRows'
import {
  resolveNextTrackWaveformSessionMeta,
  useNextTrackWaveformPreview,
  type NextTrackWaveformSessionMeta
} from '@renderer/composables/horizontalBrowse/useNextTrackWaveformPreview'
import WaveformPreviewCell from '@renderer/pages/modules/songsArea/SongListRows/WaveformPreviewCell.vue'
import type { FocusSongPayload } from '@renderer/pages/modules/songsArea/composables/useGlobalSearchFocus'
import { useRuntimeStore, type SongsAreaPaneKey } from '@renderer/stores/runtime'
import { formatBpmDisplay } from '@renderer/utils/bpm'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import { getKeyDisplayText } from '@shared/keyDisplay'
import {
  NEXT_TRACK_SPEED_RANGES,
  NEXT_TRACK_SCOPES,
  type NextTrackSpeedRange,
  type NextTrackScope
} from '@shared/uiSettings'
import { focusSongFromGlobalSearch } from '@renderer/utils/focusSongFromGlobalSearch'
import { reportCaughtError } from '@renderer/utils/reportCaughtError'
import {
  collectCuratedMatches,
  resolveCuratedDeckSource,
  validateCuratedTrack
} from '@renderer/composables/horizontalBrowse/nextTrackCurated'

const props = defineProps<{
  deck: HorizontalBrowseDeckKey
  reference: ISongInfo | null
  otherSong: ISongInfo | null
  playedTrackIds: ReadonlySet<string>
  readPlayback: () => { currentSec: number; playbackRate: number }
}>()

const activeDeck = defineModel<HorizontalBrowseDeckKey | null>('activeDeck', { required: true })
const hidePlayed = defineModel<boolean>('hidePlayed', { required: true })
const runtime = useRuntimeStore()
const rangeSelect = ref<InstanceType<typeof BaseSelect> | null>(null)
const speedRangeOptions: SelectOption[] = NEXT_TRACK_SPEED_RANGES.map((range) => ({
  value: range,
  label: `±${range}%`
}))
const isSpeedRange = (value: unknown): value is NextTrackSpeedRange =>
  typeof value === 'number' && (NEXT_TRACK_SPEED_RANGES as readonly number[]).includes(value)
const handleSpeedRangeChange = (value: string | number | boolean | null | undefined) => {
  if (isSpeedRange(value)) speedRange.value = value
}
const speedRange = computed<NextTrackSpeedRange>({
  get: () => runtime.setting.nextTrackSpeedRange ?? 6,
  set: (value) => {
    resetResultsScroll()
    runtime.setting.nextTrackSpeedRange = value
    rangeSelect.value?.focus({ preventScroll: true })
  }
})
const anchor = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const panel = ref<HTMLElement | null>(null)
const panelId = useId()
const modes = ['steady', 'raise', 'lower'] as const
const direction = ref<NextTrackEnergyDirection>('steady')
const scope = computed<NextTrackScope>(() =>
  runtime.setting.nextTrackScope === 'curated' ? 'curated' : 'current'
)
type MatchSession = NextTrackWaveformSessionMeta & {
  scope: NextTrackScope
  pane: SongsAreaPaneKey
  sourceList: string
  matches: NextTrackMatch[]
  hasSongs: boolean
  loading: boolean
  failed: number
}
const session = shallowRef<MatchSession | null>(null)
const notice = ref('')
const pendingAction = shallowRef<{ id: string; action: 'locate' | 'load' } | null>(null)
const isOpen = computed({
  get: () => activeDeck.value === props.deck,
  set: (open) => {
    if (open) activeDeck.value = props.deck
    else if (activeDeck.value === props.deck) activeDeck.value = null
  }
})
const targetDeck = computed(() => resolveOtherHorizontalBrowseDeck(props.deck))
const targetLabel = computed(() => t(`horizontalBrowse.nextTrack.load.${targetDeck.value}`))
const loadedLabel = computed(() => t('horizontalBrowse.nextTrack.loaded'))
const otherSongId = computed(() => (props.otherSong ? nextTrackSongId(props.otherSong) : ''))
const ranked = computed(() =>
  rankNextTrackMatches(
    (session.value?.matches ?? []).filter((match) =>
      withinNextTrackSpeedRange(match.speedChange, speedRange.value)
    ),
    direction.value
  )
)
const results = computed(() =>
  hidePlayed.value
    ? ranked.value.filter((match) => !props.playedTrackIds.has(match.id))
    : ranked.value
)
const {
  viewport: resultsViewport,
  list: resultsList,
  visible: visibleResults,
  viewportClientWidth,
  syncScroll: syncResultsScroll,
  resetScroll: resetResultsScroll
} = useNextTrackVirtualRows(results)
const showCheckFailed = () => {
  notice.value = 'search.globalSongTargetCheckFailed'
}
const pruneMissingMatch = (matchId: string) => {
  const current = session.value
  if (!current) return
  notice.value = 'search.globalSongTargetMissing'
  session.value = {
    ...current,
    matches: current.matches.filter((item) => item.id !== matchId)
  }
}
const {
  setWaveformCanvasRef,
  handleWaveformClick,
  handleWaveformHotCueClick,
  handleWaveformStopClick,
  isWaveformPreviewActive,
  getWaveformPreviewPlayheadStyle,
  getWaveformPlaceholderText,
  getWaveformPlaceholderTitle,
  releaseOwnedPreviewForSwitch,
  stopOwnedPreview
} = useNextTrackWaveformPreview({
  isOpen,
  session,
  visibleEntries: computed(() => visibleResults.value.entries),
  actualVisibleStartIndex: computed(() => visibleResults.value.actualStart),
  actualVisibleEndIndex: computed(() => visibleResults.value.actualEnd),
  renderWidth: viewportClientWidth,
  onPruneMissingMatch: pruneMissingMatch,
  onAudition: () => {
    pendingAction.value = null
    notice.value = ''
  },
  onCheckFailed: showCheckFailed
})
const widerSuggestion = computed(() => {
  if (!session.value || ranked.value.length) return null
  for (const range of NEXT_TRACK_SPEED_RANGES) {
    if (range <= speedRange.value) continue
    const count = session.value.matches.filter(
      (match) =>
        withinNextTrackSpeedRange(match.speedChange, range) &&
        !(hidePlayed.value && props.playedTrackIds.has(match.id))
    ).length
    if (count > 0) return { range, count }
  }
  return null
})
const attachResultsViewport = (instance: OverlayScrollbars) => {
  resultsViewport.value = instance.elements().viewport
}
const referenceName = computed(() => (props.reference ? trackName(props.reference) : ''))
const panelStyle = useAnchoredPopover(isOpen, anchor, panel, {
  width: 720,
  maxHeight: () => 520,
  alignBefore: true,
  contentHeight: () => {
    const viewport = resultsViewport.value
    return (
      (panel.value?.scrollHeight ?? 0) +
      (viewport ? viewport.scrollHeight - viewport.clientHeight : 0) +
      2
    )
  }
})

const trackName = (song: ISongInfo) => song.title?.trim() || song.fileName || song.filePath

const setDirection = (mode: NextTrackEnergyDirection) => {
  if (direction.value === mode) return
  resetResultsScroll()
  direction.value = mode
}

const toggleHidePlayed = () => {
  resetResultsScroll()
  hidePlayed.value = !hidePlayed.value
}

const clear = (restoreFocus = false) => {
  stopOwnedPreview()
  session.value = null
  pendingAction.value = null
  const wasOpen = isOpen.value
  isOpen.value = false
  if (restoreFocus && wasOpen) {
    trigger.value?.focus({ preventScroll: true })
  } else if (typeof document !== 'undefined' && document.activeElement === trigger.value) {
    trigger.value?.blur()
  }
}

const toggle = () => {
  if (isOpen.value) clear()
  else if (props.reference) isOpen.value = true
}

const setScope = (value: NextTrackScope) => {
  if (scope.value !== value) runtime.setting.nextTrackScope = value
}

const loadMatches = async () => {
  stopOwnedPreview()
  resetResultsScroll()
  notice.value = ''
  pendingAction.value = null
  const reference = props.reference
  if (!isOpen.value || !reference) {
    session.value = null
    return
  }
  const pane = runtime.songsAreaPanels.activePane
  const source = runtime.songsAreaPanels.panes[pane]
  const input = {
    reference,
    ...props.readPlayback(),
    speedRange: NEXT_TRACK_SPEED_RANGES[NEXT_TRACK_SPEED_RANGES.length - 1]
  }
  const base = { pane, sourceList: source.songListUUID, failed: 0 }
  if (scope.value === 'current') {
    const songs = source.songListUUID ? source.songInfoArr : []
    session.value = {
      ...base,
      scope: 'current',
      ...resolveNextTrackWaveformSessionMeta(runtime, source),
      matches: collectNextTrackMatches({ ...input, songs }),
      hasSongs: songs.length > 0,
      loading: false
    }
    return
  }

  const request: MatchSession = {
    ...base,
    scope: 'curated',
    sourceLibraryName: 'CuratedLibrary',
    songListRootDir: '',
    externalWaveformRootPath: undefined,
    isDjPlaylist: false,
    matches: [],
    hasSongs: false,
    loading: true
  }
  session.value = request
  const isCurrent = () => isOpen.value && session.value === request
  const result = await collectCuratedMatches(runtime.libraryTree, input, isCurrent)
  if (isCurrent()) session.value = { ...request, ...result, loading: false }
}

const useCandidate = async (match: NextTrackMatch, action: 'load' | 'locate') => {
  const current = session.value
  if (!isOpen.value || !current || (action === 'load' && otherSongId.value === match.id)) return
  const source = runtime.songsAreaPanels.panes[current.pane]
  if (
    runtime.songsAreaPanels.activePane !== current.pane ||
    source.songListUUID !== current.sourceList
  ) {
    clear()
    return
  }

  const load = (song: ISongInfo, sourceSongListUUID: string, sourceSongListData: ISongInfo[]) => {
    if (otherSongId.value === match.id) return
    const deck = targetDeck.value
    releaseOwnedPreviewForSwitch()
    clear()
    emitter.emit('waveform-preview:stop', { reason: 'switch' })
    beginHorizontalBrowseDeckInteraction(deck, song.filePath)
    emitter.emit('horizontalBrowse/load-song', {
      deck,
      song,
      sourceSongListUUID,
      sourceSongListData
    })
  }

  if (current.scope === 'curated') {
    if (pendingAction.value?.id === match.id && pendingAction.value.action === action) return
    stopOwnedPreview()
    const request = { id: match.id, action }
    pendingAction.value = request
    notice.value = ''
    const isCurrent = () =>
      isOpen.value && session.value === current && pendingAction.value === request
    try {
      if (action === 'load') {
        const candidate = await resolveCuratedDeckSource(match, isCurrent)
        if (!isCurrent()) return
        if (!candidate) return pruneMissingMatch(match.id)
        load(candidate.song, candidate.sourceSongListUUID, candidate.sourceSongListData)
      } else {
        const uuid = match.song.savedFilterSourceUuid
        const valid = await validateCuratedTrack(match.song)
        if (!isCurrent()) return
        if (!valid || !uuid) return pruneMissingMatch(match.id)
        clear()
        await focusSongFromGlobalSearch(
          runtime,
          current.pane,
          {
            libraryName: 'CuratedLibrary',
            songListUUID: uuid,
            filePath: match.song.filePath
          },
          false
        )
      }
    } catch (error) {
      if (isCurrent()) showCheckFailed()
      reportCaughtError('next-track:source', error)
    } finally {
      if (pendingAction.value === request) pendingAction.value = null
    }
    return
  }

  const song = source.songInfoArr.find(
    (item) =>
      nextTrackSongId(item) === match.id &&
      item.setItemId === match.song.setItemId &&
      item.mixtapeItemId === match.song.mixtapeItemId &&
      isNextTrackCandidatePlayable(item)
  )
  if (!song) return pruneMissingMatch(match.id)
  if (action === 'load') return load(song, current.sourceList, source.songInfoArr)
  const listType = libraryUtils.getLibraryTreeByUUID(current.sourceList)?.type
  const rowKey =
    source.djPlaylist || listType === 'mixtapeList'
      ? song.mixtapeItemId
      : listType === 'setList'
        ? song.setItemId
        : undefined
  clear()
  emitter.emit('songsArea/focus-song', {
    pane: current.pane,
    songListUUID: current.sourceList,
    filePath: song.filePath,
    rowKey,
    flash: true,
    waitForListStabilize: false
  } satisfies FocusSongPayload)
}

const showKey = (song: ISongInfo) => {
  const key = song.key?.trim()
  if (!key || key.toLowerCase() === 'o') return t('horizontalBrowse.nextTrack.unknownKey')

  const style = runtime.setting.keyDisplayStyle === 'Camelot' ? 'Camelot' : 'Classic'
  const displayKey = getKeyDisplayText(key, style)
  if (style === 'Camelot') return displayKey

  const classic = /^([a-g][#b♯♭]?)(m)?$/i.exec(displayKey)
  if (!classic) return displayKey
  const note = classic[1][0].toUpperCase() + classic[1].slice(1)
  return t(`horizontalBrowse.nextTrack.${classic[2] ? 'minorKey' : 'majorKey'}`, { note })
}

const describe = (match: NextTrackMatch) => {
  const energy = match.energyDifference
  const speed = Math.abs(match.speedChange)
  const speedKey = speed < 0.05 ? 'sameSpeed' : match.speedChange > 0 ? 'speedUp' : 'speedDown'
  const reasons = [
    t(`horizontalBrowse.nextTrack.keys.${match.keyMatch}`),
    t(`horizontalBrowse.nextTrack.${speedKey}`, { percent: speed.toFixed(1) })
  ]
  if (match.tempoMultiplier !== 1) {
    reasons.push(
      t(`horizontalBrowse.nextTrack.${match.tempoMultiplier === 2 ? 'doubleTime' : 'halfTime'}`)
    )
  }
  if (match.gridNeedsReview || match.tempoVaries) {
    reasons.push(
      t(`horizontalBrowse.nextTrack.${match.gridNeedsReview ? 'gridReview' : 'tempoVaries'}`)
    )
  } else if (energy !== null) {
    const energyKey =
      Math.abs(energy) < 5 ? 'energyClose' : energy > 0 ? 'energyHigher' : 'energyLower'
    reasons.push(t(`horizontalBrowse.nextTrack.${energyKey}`))
  }
  if (match.overlapBars >= 8 && !match.gridNeedsReview && !match.tempoVaries) {
    reasons.push(
      t('horizontalBrowse.nextTrack.overlap', { bars: match.overlapBars >= 16 ? 16 : 8 })
    )
  }
  return reasons.join(' · ')
}

const handleOutsidePointer = (event: PointerEvent) => {
  if (!isOpen.value || !(event.target instanceof Node)) return
  if (event.target instanceof Element && event.target.closest('.base-select__floating')) return
  if (!anchor.value?.contains(event.target) && !panel.value?.contains(event.target)) clear()
}

watch(
  [
    () => (props.reference ? nextTrackSongId(props.reference) : ''),
    () => runtime.libraryTree.uuid,
    () => runtime.songsAreaPanels.activePane,
    () => runtime.songsAreaPanels.panes[runtime.songsAreaPanels.activePane].songListUUID
  ],
  () => clear()
)
watch([isOpen, scope], () => void loadMatches())
watch(
  () => panelStyle.value.visibility,
  (visibility) => {
    if (visibility === 'visible') panel.value?.focus({ preventScroll: true })
  },
  { flush: 'post' }
)
const handleDocumentKeydown = (event: KeyboardEvent) => {
  if (
    !isOpen.value ||
    event.key !== 'Escape' ||
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.repeat
  ) {
    return
  }
  if (typeof document !== 'undefined' && document.querySelector('.base-select__floating')) return
  event.preventDefault()
  event.stopPropagation()
  clear(true)
}

onMounted(() => {
  document.addEventListener('pointerdown', handleOutsidePointer, true)
  document.addEventListener('keydown', handleDocumentKeydown, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handleOutsidePointer, true)
  document.removeEventListener('keydown', handleDocumentKeydown, true)
  clear()
})
</script>

<template>
  <span ref="anchor" class="next-track-anchor">
    <button
      ref="trigger"
      type="button"
      class="next-track-trigger"
      :disabled="!reference"
      :aria-label="t(`horizontalBrowse.nextTrack.open.${deck}`)"
      :aria-expanded="isOpen"
      :aria-controls="isOpen ? panelId : undefined"
      @mousedown.prevent
      @click.stop="toggle"
    >
      {{ t('horizontalBrowse.nextTrack.action') }}
    </button>
    <bubbleBox
      v-if="!reference && anchor"
      :dom="anchor"
      :title="t('horizontalBrowse.nextTrack.needsReference')"
    />
  </span>
  <Teleport to="body">
    <section
      v-if="isOpen && session"
      :id="panelId"
      ref="panel"
      class="next-track-panel"
      data-horizontal-browse-next-track
      :style="panelStyle"
      :aria-labelledby="`${panelId}-label`"
      tabindex="-1"
      @keydown.esc.stop.prevent="clear(true)"
    >
      <header class="next-track-head">
        <div class="next-track-heading">
          <h2 :id="`${panelId}-label`">{{ t('horizontalBrowse.nextTrack.action') }}</h2>
          <span class="next-track-reference">
            {{ t('horizontalBrowse.nextTrack.reference', { track: referenceName }) }}
          </span>
        </div>
        <div
          class="next-track-modes next-track-scope"
          role="group"
          :aria-label="t('horizontalBrowse.nextTrack.scope')"
        >
          <span class="next-track-modes-label">{{ t('horizontalBrowse.nextTrack.scope') }}</span>
          <button
            v-for="value in NEXT_TRACK_SCOPES"
            :key="value"
            type="button"
            :aria-pressed="scope === value"
            @click="setScope(value)"
          >
            {{ t(`horizontalBrowse.nextTrack.scopes.${value}`) }}
          </button>
        </div>
        <bubbleBoxTrigger
          tag="button"
          type="button"
          class="next-track-close"
          :title="t('common.close')"
          :aria-label="t('common.close')"
          @click="clear(true)"
        >
          <span aria-hidden="true">×</span>
        </bubbleBoxTrigger>
      </header>
      <div v-if="session.hasSongs || session.loading" class="next-track-modes">
        <div class="next-track-energy" role="group" :aria-labelledby="`${panelId}-energy`">
          <span :id="`${panelId}-energy`" class="next-track-modes-label">
            {{ t('horizontalBrowse.nextTrack.energy') }}
          </span>
          <button
            v-for="mode in modes"
            :key="mode"
            type="button"
            :aria-pressed="direction === mode"
            @click="setDirection(mode)"
          >
            {{ t(`horizontalBrowse.nextTrack.modes.${mode}`) }}
          </button>
        </div>
        <bubbleBoxTrigger
          tag="div"
          class="next-track-range"
          :show-on-focus="false"
          :title="t('horizontalBrowse.nextTrack.speedRangeHint')"
        >
          <span>{{ t('horizontalBrowse.nextTrack.speedRange') }}</span>
          <BaseSelect
            ref="rangeSelect"
            size="compact"
            width="74px"
            :dropdown-min-width="84"
            :show-bubble="false"
            :model-value="speedRange"
            :options="speedRangeOptions"
            :aria-label="t('horizontalBrowse.nextTrack.speedRange')"
            @update:model-value="handleSpeedRangeChange"
          />
        </bubbleBoxTrigger>
        <button
          type="button"
          class="next-track-hide-played"
          :aria-pressed="hidePlayed"
          @click="toggleHidePlayed"
        >
          {{ t('horizontalBrowse.nextTrack.hidePlayed') }}
        </button>
      </div>
      <div v-if="session.failed" class="next-track-empty next-track-widen" role="status">
        {{ t('horizontalBrowse.nextTrack.unavailable', { count: session.failed }) }}
        <button type="button" @click="loadMatches">{{ t('common.retry') }}</button>
      </div>
      <p v-if="notice" class="next-track-empty" role="status">{{ t(notice) }}</p>
      <p v-if="session.loading" class="next-track-empty" role="status">
        {{ t('horizontalBrowse.nextTrack.loading') }}
      </p>
      <OverlayScrollbarsComponent
        v-else-if="results.length"
        class="next-track-results"
        tabindex="0"
        :options="{
          scrollbars: { autoHide: 'leave', autoHideDelay: 50, clickScroll: true },
          overflow: { x: 'hidden', y: 'scroll' }
        }"
        @os-initialized="attachResultsViewport"
        @os-destroyed="resultsViewport = null"
        @os-scroll="syncResultsScroll"
      >
        <ol
          ref="resultsList"
          class="next-track-result-rows"
          :style="{
            paddingBlockStart: `${visibleResults.top}px`,
            paddingBlockEnd: `${visibleResults.bottom}px`
          }"
        >
          <li
            v-for="{ match, index } in visibleResults.entries"
            :key="match.id"
            :data-match-id="match.id"
            :aria-setsize="results.length"
            :aria-posinset="index + 1"
            class="next-track-row"
            :class="{ 'is-auditioning': isWaveformPreviewActive(match.song.filePath) }"
          >
            <div class="next-track-row-main">
              <div class="next-track-row-copy">
                <div class="next-track-row-title">
                  <strong class="next-track-name">{{ trackName(match.song) }}</strong>
                  <span v-if="match.song.artist" class="next-track-artist">
                    {{ match.song.artist }}
                  </span>
                  <span v-if="playedTrackIds.has(match.id)" class="next-track-played">
                    {{ t('horizontalBrowse.nextTrack.played') }}
                  </span>
                </div>
                <bubbleBoxTrigger
                  v-if="session.scope === 'curated' && match.song.originalPlaylistPath"
                  tag="span"
                  class="next-track-source"
                  :title="match.song.originalPlaylistPath"
                  only-when-overflow
                >
                  <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M1.5 3h5l1.5 2h6.5v8h-13z" fill="none" stroke="currentColor" />
                  </svg>
                  {{ match.song.originalPlaylistPath }}
                </bubbleBoxTrigger>
                <p class="next-track-reason">{{ describe(match) }}</p>
              </div>
              <dl class="next-track-values">
                <div>
                  <dt>{{ t('columns.bpm') }}</dt>
                  <dd>{{ formatBpmDisplay(match.bpm) }}</dd>
                </div>
                <div>
                  <dt>{{ t('columns.key') }}</dt>
                  <dd>{{ showKey(match.song) }}</dd>
                </div>
              </dl>
              <div class="next-track-row-actions">
                <button
                  type="button"
                  :aria-label="
                    t('horizontalBrowse.nextTrack.locateNamed', { track: trackName(match.song) })
                  "
                  :aria-busy="pendingAction?.id === match.id && pendingAction.action === 'locate'"
                  @click="useCandidate(match, 'locate')"
                >
                  {{ t('horizontalBrowse.nextTrack.locate') }}
                </button>
                <button
                  class="next-track-load"
                  type="button"
                  :aria-disabled="otherSongId === match.id"
                  :aria-label="
                    t('horizontalBrowse.nextTrack.loadNamed', {
                      track: trackName(match.song),
                      action: otherSongId === match.id ? loadedLabel : targetLabel
                    })
                  "
                  :aria-busy="pendingAction?.id === match.id && pendingAction.action === 'load'"
                  @click="useCandidate(match, 'load')"
                >
                  <span>{{ otherSongId === match.id ? loadedLabel : targetLabel }}</span>
                  <span class="next-track-load-sizer" aria-hidden="true">
                    {{ otherSongId === match.id ? targetLabel : loadedLabel }}
                  </span>
                </button>
              </div>
            </div>
            <WaveformPreviewCell
              class="next-track-waveform"
              :song="match.song"
              :row-key="`${panelId}:${match.id}`"
              :width-px="viewportClientWidth"
              :can-preview-waveform="true"
              :is-waveform-preview-active="isWaveformPreviewActive"
              :handle-waveform-click="handleWaveformClick"
              :handle-waveform-stop-click="handleWaveformStopClick"
              :handle-hot-cue-click="handleWaveformHotCueClick"
              :set-waveform-canvas-ref="setWaveformCanvasRef"
              :get-waveform-placeholder-text="getWaveformPlaceholderText"
              :get-waveform-placeholder-title="getWaveformPlaceholderTitle"
              :get-waveform-preview-playhead-style="getWaveformPreviewPlayheadStyle"
            />
          </li>
        </ol>
      </OverlayScrollbarsComponent>
      <div
        v-else-if="session.hasSongs || !session.failed"
        class="next-track-empty next-track-widen"
        role="status"
      >
        <span v-if="ranked.length">{{ t('horizontalBrowse.nextTrack.allPlayed') }}</span>
        <template v-else-if="widerSuggestion">
          {{ t('horizontalBrowse.nextTrack.noMatchInRange', { range: speedRange }) }}
          <button type="button" @click="speedRange = widerSuggestion.range">
            {{ t('horizontalBrowse.nextTrack.widen', widerSuggestion) }}
          </button>
        </template>
        <span v-else-if="session.scope === 'curated'">
          {{
            t(
              session.hasSongs
                ? 'horizontalBrowse.nextTrack.noCuratedMatch'
                : 'horizontalBrowse.nextTrack.emptyCurated'
            )
          }}
        </span>
        <span v-else>
          {{
            t(
              session.hasSongs
                ? 'horizontalBrowse.nextTrack.noMatch'
                : 'horizontalBrowse.nextTrack.needsPlaylist'
            )
          }}
        </span>
        <button v-if="session.scope === 'current'" type="button" @click="setScope('curated')">
          {{ t('horizontalBrowse.nextTrack.searchCurated') }}
        </button>
      </div>
      <footer v-if="results.length" class="next-track-foot">
        {{ t('horizontalBrowse.nextTrack.resultCount', { total: results.length }) }}
      </footer>
    </section>
  </Teleport>
</template>

<style scoped lang="scss" src="./HorizontalBrowseNextTrack.scss"></style>
