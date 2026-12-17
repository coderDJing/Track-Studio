<script setup lang="ts">
import type { MixtapeMixFormat } from '@shared/mixtapeStudioExport'
import type { useMixtapeStudioSourceMenu } from '@renderer/composables/mixtape/useMixtapeStudioSourceMenu'
import type { SampleKind } from '@shared/mixtapeSampleClips'
import MixtapeScratchInsert from './mixtape/MixtapeScratchInsert.vue'
import ContextMenuIcon from './ContextMenuIcon.vue'
import { computed, nextTick, ref, toRef, inject, watch } from 'vue'
import { useMixtapeShortcutLabels } from '@renderer/composables/mixtape/useMixtapeShortcutLabels'
import { studioPointMenuKey, studioPointOptions } from '../composables/mixtape/studioPointMenu'
import { studioExportDurationKey } from '../composables/mixtape/useMixtapePageUi'
import { formatTransitionTime } from '@shared/playerTime'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import type { MixtapeExportSettings } from '@renderer/composables/mixtape/mixtapeExportPreferences'
import type {
  MixtapeExportPreflight,
  MixtapeFlightCheckIssue,
  MixtapeVideoPreviewMeta
} from '@renderer/composables/mixtape/useMixtapeDialogsLayerBindings'
import MixtapeOutputDialog from '@renderer/components/mixtapeOutputDialog.vue'
import MixtapeChapterDialog from '@renderer/components/mixtapeChapterDialog.vue'
import MixtapeOutputProgressDialog from '@renderer/components/mixtape/MixtapeOutputProgressDialog.vue'
import MixtapeBeatAlignDialog from '@renderer/components/MixtapeBeatAlignDialog.vue'
import ColumnHeaderContextMenu from '@renderer/pages/modules/songsArea/ColumnHeaderContextMenu.vue'
import SongListHeader from '@renderer/pages/modules/songsArea/SongListHeader.vue'
import SongListRows from '@renderer/pages/modules/songsArea/SongListRows.vue'
import { useColumnDragPreview } from '@renderer/pages/modules/songsArea/composables/useColumnDragPreview'
import { STEM_PARAM_LABEL_KEY } from '@renderer/composables/mixtape/gainEnvelope'
import type { MixtapeWaveformStemId, MixtapeTrack } from '@renderer/composables/mixtape/types'
import { normalizeSongBeatGridMapV2 } from '@shared/songBeatGridMapV2'
import type { ISongInfo, ISongsAreaColumn } from 'src/types/globals'

type OverlayScrollbarsComponentRef = InstanceType<typeof OverlayScrollbarsComponent> | null

const emit = defineEmits<{
  (event: 'toggle-vocal-only'): void
  (event: 'review-transition'): void
  (event: 'audition-transition'): void
  (event: 'edit-transition'): void
  (event: 'check-transition'): void
  (event: 'update:autoGainColumnMenuVisible', value: boolean): void
}>()

const autoGainSongListScrollRef = ref<OverlayScrollbarsComponentRef>(null)
const resolveMixtapeTrackBeatGridMapV2 = (track: MixtapeTrack) =>
  normalizeSongBeatGridMapV2(track.beatGridMap, { allowSingleClip: true })
type BeatAlignGridPayload = {
  beatGridMap: MixtapeTrack['beatGridMap']
}

type OutputDialogPayload = MixtapeExportSettings & {
  outputPath: string
  outputFilename: string
}
const pointMenu = inject(studioPointMenuKey)
const exportDurationSec = inject(studioExportDurationKey, ref(0))
const choosingPoint = ref(false)
const props = defineProps<{
  t: (key: string, payload?: Record<string, unknown>) => string
  transportPreloading: boolean
  transportPreloadDone: number
  transportPreloadTotal: number
  transportPreloadPercent: number
  stemSeparationProgressVisible: boolean
  stemSeparationProgressPercent: number
  stemSeparationProgressText: string
  stemSeparationRunningProgressLines: string[]
  bpmAnalysisActive: boolean
  bpmAnalysisFailed: boolean
  bpmAnalysisFailedCount: number
  bpmAnalysisFailedReason: string
  retryBpmAnalysis: () => void
  dismissBpmAnalysisFailure: () => void
  autoGainBusy: boolean
  autoGainDialogVisible: boolean
  autoGainProgressText: string
  outputRunning: boolean
  outputProgressText: string
  outputProgressPercent: number
  autoGainReferenceFeedback: string
  autoGainDialogColumns: ISongsAreaColumn[]
  autoGainSongColumns: ISongsAreaColumn[]
  autoGainSongTotalWidth: number
  autoGainDialogSongs: ISongInfo[]
  autoGainSelectedRowKeys: string[]
  autoGainColumnMenuVisible: boolean
  autoGainColumnMenuEvent: MouseEvent | null
  autoGainHeaderTranslate: (key: string) => string
  ascendingOrder: string
  descendingOrder: string
  mixtapePlaylistId: string
  handleAutoGainColumnsUpdate: (columns: ISongsAreaColumn[]) => void
  handleAutoGainColumnClick: (...args: unknown[]) => void
  handleAutoGainHeaderContextMenu: (...args: unknown[]) => void
  handleAutoGainToggleColumnVisibility: (...args: unknown[]) => void
  handleAutoGainSongClick: (...args: unknown[]) => void
  handleAutoGainSongDragStart: (...args: unknown[]) => void
  handleAutoGainSelectLoudestReferenceClick: () => void
  handleAutoGainSelectQuietestReferenceClick: () => void
  handleAutoGainDialogCancelClick: () => void
  handleAutoGainDialogConfirmClick: () => void
  autoGainReferenceTrackId: string
  selectionOutput?: boolean
  sampleSourceKind?: SampleKind
  sampleOutputName?: string
  outputDialogVisible: boolean
  exportLoop?: { start: number; end: number } | null
  exportTransition?: { start: number; end: number } | null
  exportPreflight?: MixtapeExportPreflight | null
  exportVideoPreview?: MixtapeVideoPreviewMeta | null
  exportPreflightBusy?: boolean
  handleExportResolveClashes?: () => void
  handleExportCloseGaps?: () => void
  handleExportPrepareStems?: () => void
  handleExportLocateIssue?: (issue: MixtapeFlightCheckIssue, play: boolean) => void
  handleExportMasterChange?: () => void
  chapterDialogVisible: boolean
  chapterText: string
  handleChapterDialogClose: () => void
  handleChapterTextUpdate: (value: string) => void
  outputPath: string
  outputFormat: MixtapeMixFormat
  outputFilename: string
  handleOutputDialogConfirm: (payload: OutputDialogPayload) => void
  handleOutputDialogCancel: () => void
  handleOutputCancelRunning: () => void
  vocalOnlyLabel?: string
  canCheckTransition: boolean
  reviewMarked: boolean
  reviewAvailable: boolean
  swapStems: MixtapeWaveformStemId[]
  applyStemSwap: (stem: MixtapeWaveformStemId) => void
  sourceMenu: ReturnType<typeof useMixtapeStudioSourceMenu>
  trackContextMenuVisible: boolean
  trackContextMenuStyle: Record<string, string>
  handleTrackMenuAdjustGrid: () => void
  handleTrackMenuToggleMasterTempo: () => void
  handleTrackMenuRemoveFromMixtape: () => void
  trackMenuMasterTempoChecked: boolean
  beatAlignDialogVisible: boolean
  beatAlignTrack: MixtapeTrack | null
  beatAlignWindowVolume: number
  resolveTrackTitle: (track: MixtapeTrack) => string
  handleBeatAlignGridDefinitionSave: (payload: BeatAlignGridPayload) => void
  handleBeatAlignDialogCancel: () => void
}>()

const { rowsVisibleColumns: autoGainRowsVisibleColumns, handleColumnDragPreview } =
  useColumnDragPreview(toRef(props, 'autoGainSongColumns'))

const autoGainColumnMenuVisibleModel = computed({
  get: () => props.autoGainColumnMenuVisible,
  set: (value: boolean) => emit('update:autoGainColumnMenuVisible', value)
})
watch(
  () => props.trackContextMenuVisible,
  () => {
    choosingPoint.value = false
  }
)
const { formatChord } = useMixtapeShortcutLabels()
const trackMenu = ref<HTMLElement>()
watch(
  () => props.autoGainDialogVisible,
  (open, _, cleanup) => {
    if (!open) return
    function onAutoGainKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || props.autoGainBusy) return
      if (e.key === 'Escape' && !props.autoGainColumnMenuVisible) {
        e.preventDefault()
        e.stopPropagation()
        props.handleAutoGainDialogCancelClick()
        return
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key === 'Enter') {
        if (!props.autoGainReferenceTrackId) return
        e.preventDefault()
        e.stopPropagation()
        props.handleAutoGainDialogConfirmClick()
        return
      }
      if (
        e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey &&
        props.autoGainDialogSongs.length >= 2
      ) {
        if (e.code === 'KeyL') {
          e.preventDefault()
          e.stopPropagation()
          props.handleAutoGainSelectLoudestReferenceClick()
        } else if (e.code === 'KeyQ') {
          e.preventDefault()
          e.stopPropagation()
          props.handleAutoGainSelectQuietestReferenceClick()
        }
        return
      }
      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        props.autoGainDialogSongs.length > 0 &&
        !(e.target instanceof Element && e.target.closest('button, input, select, textarea')) &&
        (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'Home' || e.key === 'End')
      ) {
        const list = props.autoGainDialogSongs
        const curKey = props.autoGainSelectedRowKeys[0] ?? ''
        const curIdx = list.findIndex((song) =>
          [song.mixtapeItemId, song.filePath].includes(curKey)
        )
        const nextIdx =
          e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? list.length - 1
              : curIdx < 0
                ? e.key === 'ArrowDown'
                  ? 0
                  : list.length - 1
                : Math.max(0, Math.min(list.length - 1, curIdx + (e.key === 'ArrowDown' ? 1 : -1)))
        const nextSong = list[nextIdx]
        if (nextSong) {
          e.preventDefault()
          e.stopPropagation()
          props.handleAutoGainSongClick(new MouseEvent('click'), nextSong)
        }
      }
    }
    window.addEventListener('keydown', onAutoGainKey, true)
    cleanup(() => window.removeEventListener('keydown', onAutoGainKey, true))
  }
)
watch(
  () => props.bpmAnalysisFailed && !props.bpmAnalysisActive,
  (failed, _, cleanup) => {
    if (!failed) return
    function onBpmFailedKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        props.dismissBpmAnalysisFailure()
      } else if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'KeyR') {
        e.preventDefault()
        e.stopPropagation()
        props.retryBpmAnalysis()
      }
    }
    window.addEventListener('keydown', onBpmFailedKey, true)
    cleanup(() => window.removeEventListener('keydown', onBpmFailedKey, true))
  }
)
watch(
  () => [props.trackContextMenuVisible, choosingPoint.value] as const,
  ([visible, open], _, cleanup) => {
    if (!visible) return
    const target = trackMenu.value
    if (!target) return
    const options = () =>
      Array.from(
        target.querySelectorAll<HTMLButtonElement>('button.mixtape-track-menu__item:enabled')
      )
    void nextTick(() => {
      const btns = options()
      ;(open ? (btns[1] ?? btns[0]) : btns[0])?.focus({ preventScroll: true })
    })
    function shortcut(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey)
        return
      if (document.querySelector('[data-scratch-menu]:popover-open')) return
      if (open && e.key === 'Escape') {
        e.stopImmediatePropagation()
        e.preventDefault()
        choosingPoint.value = false
        return
      }
      const choice = open
        ? studioPointOptions.find((item) => e.code === 'Key' + item.key)
        : undefined
      if (!open && !e.repeat) {
        if (
          e.code === 'KeyA' &&
          pointMenu &&
          pointMenu.time.value !== undefined &&
          !pointMenu.disabled.value
        ) {
          e.stopImmediatePropagation()
          e.preventDefault()
          choosingPoint.value = true
          return
        }
        if (e.code === 'KeyE' && props.canCheckTransition) {
          e.stopImmediatePropagation()
          e.preventDefault()
          emit('edit-transition')
          return
        }
        if (e.code === 'KeyG') {
          e.stopImmediatePropagation()
          e.preventDefault()
          props.handleTrackMenuAdjustGrid()
          return
        }
        if (e.code === 'KeyM') {
          e.stopImmediatePropagation()
          e.preventDefault()
          props.handleTrackMenuToggleMasterTempo()
          return
        }
      }
      const isBracketUp = e.code === 'BracketLeft' || e.key === '['
      const isBracketDown = e.code === 'BracketRight' || e.key === ']'
      if (
        !choice &&
        !isBracketUp &&
        !isBracketDown &&
        !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)
      )
        return
      const buttons = options()
      if (choice) {
        e.stopImmediatePropagation()
        e.preventDefault()
        if (!e.repeat) buttons.find((b) => b.dataset.pointAdd === choice.param)?.click()
        return
      }
      if (open && e.key === 'ArrowLeft') {
        e.stopImmediatePropagation()
        e.preventDefault()
        choosingPoint.value = false
        return
      }
      if (!open && e.key === 'ArrowRight') {
        if (
          document.activeElement instanceof HTMLElement &&
          document.activeElement.hasAttribute('data-track-automation')
        ) {
          e.stopImmediatePropagation()
          e.preventDefault()
          choosingPoint.value = true
        }
        return
      }
      if (
        !isBracketUp &&
        !isBracketDown &&
        !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)
      )
        return
      e.stopImmediatePropagation()
      e.preventDefault()
      const up = e.key === 'ArrowUp' || isBracketUp
      const i = buttons.findIndex((b) => b === document.activeElement)
      const n = buttons.length
      if (n)
        buttons[
          e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? n - 1
              : i < 0
                ? up
                  ? n - 1
                  : 0
                : (i + n + (up ? -1 : 1)) % n
        ]?.focus({ preventScroll: true })
    }
    window.addEventListener('keydown', shortcut, true)
    cleanup(() => window.removeEventListener('keydown', shortcut, true))
  },
  { flush: 'post' }
)
const menuStyle = computed(() =>
  choosingPoint.value
    ? {
        ...props.trackContextMenuStyle,
        top:
          'min(' +
          props.trackContextMenuStyle.top +
          ',max(8px,100vh - ' +
          (252 + (pointMenu?.resets.value.length ?? 0) * 28) +
          'px))',
        maxHeight: 'calc(100vh - 16px)'
      }
    : props.trackContextMenuStyle
)
</script>

<template>
  <div v-if="transportPreloading" class="mixtape-decode-mask">
    <div class="bpm-loading-card">
      <div class="bpm-loading-title">{{ t('mixtape.transportPreloading') }}</div>
      <div class="bpm-loading-sub">{{ t('mixtape.transportPreloadingHint') }}</div>
      <div class="bpm-loading-sub">
        {{
          t('mixtape.transportPreloadingProgress', {
            done: transportPreloadDone,
            total: transportPreloadTotal,
            percent: transportPreloadPercent
          })
        }}
      </div>
    </div>
  </div>
  <div v-if="bpmAnalysisActive" class="mixtape-bpm-mask">
    <div class="bpm-loading-card">
      <div class="bpm-loading-title">{{ t('mixtape.bpmAnalyzing') }}</div>
      <div class="bpm-loading-sub">{{ t('mixtape.bpmAnalyzingHint') }}</div>
    </div>
  </div>
  <div v-else-if="bpmAnalysisFailed" class="mixtape-bpm-failed">
    <div class="bpm-loading-card is-error">
      <div class="bpm-loading-title">{{ t('mixtape.bpmAnalyzeFailed') }}</div>
      <div class="bpm-loading-sub">
        {{ t('mixtape.bpmAnalyzeFailedHint', { count: bpmAnalysisFailedCount }) }}
      </div>
      <div v-if="bpmAnalysisFailedReason" class="bpm-loading-sub">
        {{ t('mixtape.bpmAnalyzeFailedReasonHint', { reason: bpmAnalysisFailedReason }) }}
      </div>
      <div class="bpm-loading-actions">
        <button type="button" class="button bpm-loading-action-btn" @click="retryBpmAnalysis">
          {{ t('common.retry') }}
        </button>
        <button
          type="button"
          class="button bpm-loading-action-btn"
          @click="dismissBpmAnalysisFailure"
        >
          {{ t('common.close') }}
        </button>
      </div>
    </div>
  </div>
  <div v-if="autoGainBusy && !autoGainDialogVisible" class="mixtape-auto-gain-mask">
    <div class="bpm-loading-card">
      <div class="bpm-loading-title" role="status" aria-live="polite">
        <span class="auto-gain-spinner" aria-hidden="true"></span>{{ t('mixtape.autoGainRunning') }}
      </div>
      <div class="bpm-loading-sub">{{ autoGainProgressText }}</div>
    </div>
  </div>
  <MixtapeOutputProgressDialog
    v-if="outputRunning"
    :title="t(sampleOutputName ? 'mixtape.sampleExport' : 'mixtape.outputDialogTitle')"
    :stage-text="outputProgressText"
    :percent="outputProgressPercent"
    @cancel="handleOutputCancelRunning"
  />
  <div
    v-if="autoGainDialogVisible"
    class="mixtape-auto-gain-dialog"
    role="dialog"
    aria-modal="true"
    :aria-label="t('mixtape.autoGainDialogTitle')"
  >
    <div class="mixtape-auto-gain-dialog__card">
      <div class="mixtape-auto-gain-dialog__title">{{ t('mixtape.autoGainDialogTitle') }}</div>
      <div class="mixtape-auto-gain-dialog__hint">{{ t('mixtape.autoGainDialogHint') }}</div>
      <div v-if="autoGainReferenceFeedback" class="mixtape-auto-gain-dialog__feedback">
        {{ autoGainReferenceFeedback }}
      </div>
      <div class="mixtape-auto-gain-dialog__song-list-host">
        <OverlayScrollbarsComponent
          ref="autoGainSongListScrollRef"
          class="mixtape-auto-gain-dialog__songs-scroll"
          :options="{
            scrollbars: {
              autoHide: 'leave' as const,
              autoHideDelay: 50,
              clickScroll: true
            } as const,
            overflow: {
              x: 'scroll',
              y: 'scroll'
            } as const
          }"
          element="div"
          defer
        >
          <SongListHeader
            :columns="autoGainDialogColumns"
            :t="autoGainHeaderTranslate"
            :ascending-order="ascendingOrder"
            :descending-order="descendingOrder"
            :total-width="autoGainSongTotalWidth"
            @update:columns="handleAutoGainColumnsUpdate"
            @columns-preview="handleColumnDragPreview"
            @column-click="handleAutoGainColumnClick"
            @header-contextmenu="handleAutoGainHeaderContextMenu"
          />
          <div class="mixtape-auto-gain-dialog__song-list">
            <SongListRows
              :songs="autoGainDialogSongs"
              :visible-columns="autoGainRowsVisibleColumns"
              :selected-song-file-paths="autoGainSelectedRowKeys"
              :total-width="autoGainSongTotalWidth"
              source-library-name="mixtape-auto-gain"
              :source-song-list-u-u-i-d="mixtapePlaylistId"
              :scroll-host-element="autoGainSongListScrollRef?.osInstance()?.elements().viewport"
              song-list-root-dir=""
              @song-click="handleAutoGainSongClick"
              @song-dragstart="handleAutoGainSongDragStart"
            />
          </div>
        </OverlayScrollbarsComponent>
        <ColumnHeaderContextMenu
          v-model="autoGainColumnMenuVisibleModel"
          :target-event="autoGainColumnMenuEvent"
          :columns="autoGainDialogColumns"
          :scroll-host-element="autoGainSongListScrollRef?.osInstance()?.elements().host"
          @toggle-column-visibility="handleAutoGainToggleColumnVisibility"
        />
      </div>
      <div class="mixtape-auto-gain-dialog__actions">
        <button
          type="button"
          :disabled="autoGainBusy || autoGainDialogSongs.length < 2"
          @click="handleAutoGainSelectLoudestReferenceClick"
        >
          {{ t('mixtape.autoGainSelectLoudestAction') }}
        </button>
        <button
          type="button"
          :disabled="autoGainBusy || autoGainDialogSongs.length < 2"
          @click="handleAutoGainSelectQuietestReferenceClick"
        >
          {{ t('mixtape.autoGainSelectQuietestAction') }}
        </button>
        <button type="button" :disabled="autoGainBusy" @click="handleAutoGainDialogCancelClick">
          {{ t('common.cancel') }} <kbd aria-hidden="true">Esc</kbd>
        </button>
        <button
          type="button"
          class="button button--primary"
          :disabled="autoGainBusy || !autoGainReferenceTrackId"
          @click="handleAutoGainDialogConfirmClick"
        >
          {{ t('mixtape.applyGain') }}
          <kbd aria-hidden="true">{{ formatChord('Mod+Enter') }}</kbd>
        </button>
      </div>
      <div v-if="autoGainBusy" class="mixtape-auto-gain-dialog__busy-mask">
        <div class="bpm-loading-card">
          <div class="bpm-loading-title" role="status" aria-live="polite">
            <span class="auto-gain-spinner" aria-hidden="true"></span
            >{{ t('mixtape.autoGainRunning') }}
          </div>
          <div class="bpm-loading-sub">{{ autoGainProgressText }}</div>
        </div>
      </div>
    </div>
  </div>
  <MixtapeChapterDialog
    v-if="chapterDialogVisible"
    :text="chapterText"
    @update:text="handleChapterTextUpdate"
    @close="handleChapterDialogClose"
  />
  <MixtapeOutputDialog
    v-if="outputDialogVisible"
    :playlist-id="mixtapePlaylistId"
    :output-path="outputPath"
    :sample="!!sampleOutputName"
    :selection="selectionOutput"
    :loop="exportLoop"
    :transition="exportTransition"
    :preflight="exportPreflight"
    :video-preview="exportVideoPreview"
    :preflight-busy="exportPreflightBusy"
    :duration-sec="exportDurationSec"
    :sample-source-kind="sampleSourceKind"
    :output-format="sampleOutputName ? 'wav' : outputFormat"
    :output-filename="sampleOutputName || outputFilename"
    @resolve-clashes="handleExportResolveClashes?.()"
    @close-gaps="handleExportCloseGaps?.()"
    @prepare-stems="handleExportPrepareStems?.()"
    @locate="(issue, play) => handleExportLocateIssue?.(issue, play)"
    @master-change="handleExportMasterChange?.()"
    @confirm="handleOutputDialogConfirm"
    @cancel="handleOutputDialogCancel"
  />
  <div
    v-if="trackContextMenuVisible"
    ref="trackMenu"
    data-frkb-context-menu="true"
    class="mixtape-track-menu"
    :style="menuStyle"
    @contextmenu.stop.prevent
  >
    <template v-if="choosingPoint && pointMenu">
      <button
        type="button"
        class="mixtape-track-menu__item"
        data-point-back
        @click="choosingPoint = false"
      >
        ‹ {{ t('mixtape.studio.pointMenu') }} ·
        {{ formatTransitionTime(pointMenu.time.value ?? 0) }}
      </button>
      <hr class="mixtape-track-menu__divider" />
      <button
        v-for="option in studioPointOptions"
        :key="option.key"
        type="button"
        :data-point-add="option.param"
        :disabled="
          pointMenu.disabled.value ||
          (pointMenu.stem.value && ['low', 'mid', 'high'].includes(option.param))
        "
        class="mixtape-track-menu__item"
        @click="pointMenu.insert(option.param)"
      >
        {{ t(option.label) }}
        <span class="mixtape-track-menu__check">{{ option.key }}</span>
      </button>
      <hr v-if="pointMenu.resets.value.length" class="mixtape-track-menu__divider" />
      <button
        v-for="group of pointMenu.resets.value"
        :key="group"
        :data-automation-reset="group"
        class="mixtape-track-menu__item"
        type="button"
        :disabled="pointMenu.disabled.value"
        @click="pointMenu.reset(group)"
      >
        <ContextMenuIcon action="mixtape.studio.fxClearTrack" />
        {{ t(group === 'effects' ? 'mixtape.studio.resetBlocks' : 'mixtape.studio.clearSong') }}
      </button>
    </template>
    <template v-else>
      <button
        v-if="pointMenu && pointMenu.time.value !== undefined"
        data-track-automation
        type="button"
        class="mixtape-track-menu__item"
        :disabled="pointMenu.disabled.value"
        @click="choosingPoint = true"
      >
        <ContextMenuIcon action="mixtape.studio.pointMenu" />
        {{ t('mixtape.studio.trackAutomation') }}
        <span class="mixtape-track-menu__check">›</span>
      </button>
      <MixtapeScratchInsert
        v-if="pointMenu && pointMenu.time.value !== undefined"
        v-slot="{ enter, expanded }"
        :disabled="pointMenu.disabled.value"
        @insert="(range, beats) => pointMenu?.insert('scratch', range, beats)"
      >
        <button
          class="mixtape-track-menu__item"
          data-insert-scratch
          type="button"
          :disabled="pointMenu.disabled.value"
          :aria-expanded="expanded"
          aria-haspopup="true"
          @click="enter"
          @keydown.right.prevent.stop="enter"
        >
          <ContextMenuIcon action="mixtape.studio.scratchAddMenu" />
          {{ t('mixtape.studio.scratchAddMenu') }}
          <span class="mixtape-track-menu__check">›</span>
        </button>
      </MixtapeScratchInsert>
      <button
        v-if="canCheckTransition"
        type="button"
        class="mixtape-track-menu__item mixtape-track-menu__edit"
        @click="emit('edit-transition')"
      >
        <ContextMenuIcon action="mixtape.studio.editTransition" />
        {{ t('mixtape.studio.editTransition') }}
      </button>
      <button
        v-if="canCheckTransition"
        type="button"
        class="mixtape-track-menu__item"
        @click="emit('audition-transition')"
      >
        <ContextMenuIcon action="mixtape.audition.menu" />
        {{ t('mixtape.audition.menu') }}
      </button>
      <button
        v-if="canCheckTransition"
        type="button"
        class="mixtape-track-menu__item review-menu-action"
        :disabled="!reviewAvailable"
        @click="emit('review-transition')"
      >
        <ContextMenuIcon action="mixtape.review.mark" />
        {{ t(reviewMarked ? 'mixtape.review.clear' : 'mixtape.review.mark') }}
      </button>
      <button
        v-if="canCheckTransition"
        type="button"
        class="mixtape-track-menu__item"
        @click="emit('check-transition')"
      >
        <ContextMenuIcon action="mixtape.levelCheck.menu" />
        {{ t('mixtape.levelCheck.menu') }}
      </button>
      <button
        v-if="vocalOnlyLabel"
        type="button"
        class="mixtape-track-menu__item"
        @click="emit('toggle-vocal-only')"
      >
        <ContextMenuIcon action="mixtape.keepVocalsHere" />
        {{ vocalOnlyLabel }}
      </button>
      <button
        v-for="stem in swapStems"
        :key="stem"
        class="mixtape-track-menu__item"
        type="button"
        @click="applyStemSwap(stem)"
      >
        <ContextMenuIcon action="mixtape.swapStemHere" />
        {{ t('mixtape.swapStemHere', { stem: t(STEM_PARAM_LABEL_KEY[stem]) }) }}
      </button>
      <hr v-if="canCheckTransition" class="mixtape-track-menu__divider" />
      <button
        v-if="sourceMenu.visible.value"
        class="mixtape-track-menu__item"
        type="button"
        :disabled="sourceMenu.busy.value"
        @click="sourceMenu.run"
      >
        <ContextMenuIcon :action="sourceMenu.action.value" />
        {{ t(sourceMenu.action.value) }}
      </button>
      <button class="mixtape-track-menu__item" type="button" @click="handleTrackMenuAdjustGrid">
        <ContextMenuIcon action="mixtape.adjustGridMenu" />
        {{ t('mixtape.adjustGridMenu') }}
      </button>
      <button
        class="mixtape-track-menu__item"
        type="button"
        @click="handleTrackMenuToggleMasterTempo"
      >
        <ContextMenuIcon action="mixtape.masterTempoMenu" />
        <span>{{ t('mixtape.masterTempoMenu') }}</span>
        <span class="mixtape-track-menu__check">{{ trackMenuMasterTempoChecked ? '✓' : '' }}</span>
      </button>
      <button
        class="mixtape-track-menu__item"
        type="button"
        @click="handleTrackMenuRemoveFromMixtape"
      >
        <ContextMenuIcon action="mixtape.removeFromPlaylistMenu" />
        {{ t('mixtape.removeFromPlaylistMenu') }}
      </button>
    </template>
  </div>
  <MixtapeBeatAlignDialog
    v-if="beatAlignDialogVisible && beatAlignTrack"
    :track-title="resolveTrackTitle(beatAlignTrack)"
    :track-key="beatAlignTrack.key"
    :file-path="beatAlignTrack.filePath"
    :bpm="
      Number(beatAlignTrack.gridBaseBpm) ||
      Number(beatAlignTrack.originalBpm) ||
      Number(beatAlignTrack.bpm) ||
      128
    "
    :first-beat-ms="Number(beatAlignTrack.firstBeatMs) || 0"
    :time-basis-offset-ms="Number(beatAlignTrack.timeBasisOffsetMs) || 0"
    :downbeat-beat-offset="Number(beatAlignTrack.downbeatBeatOffset) || 0"
    :beat-grid-map="resolveMixtapeTrackBeatGridMapV2(beatAlignTrack)"
    :window-volume="beatAlignWindowVolume"
    @save-grid-definition="handleBeatAlignGridDefinitionSave"
    @cancel="handleBeatAlignDialogCancel"
  />
</template>

<style scoped lang="scss" src="./MixtapeDialogsLayer.scss"></style>
