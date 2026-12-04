<script setup lang="ts">
import MixtapeTrackPitchMenu from './mixtape/MixtapeTrackPitchMenu.vue'
import type { useMixtapeTrackPitch } from '@renderer/composables/mixtape/useMixtapeTrackPitch'
import type { SampleKind } from '@shared/mixtapeSampleClips'
import ContextMenuIcon from './ContextMenuIcon.vue'
import bubbleBoxTrigger from './bubbleBoxTrigger.vue'
import { isBlendParam } from '@renderer/composables/mixtape/curveHandoff'
import type { TransitionFade } from '@renderer/composables/mixtape/transitionPresets'
import type { TransitionFadeMenuItem } from '@renderer/composables/mixtape/useTransitionFadeMenu'
import { computed, ref, toRef } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import type { MixtapeExportSettings } from '@renderer/composables/mixtape/mixtapeExportPreferences'
import MixtapeOutputDialog from '@renderer/components/mixtapeOutputDialog.vue'
import MixtapeChapterDialog from '@renderer/components/mixtapeChapterDialog.vue'
import MixtapeOutputProgressDialog from '@renderer/components/mixtape/MixtapeOutputProgressDialog.vue'
import MixtapeBeatAlignDialog from '@renderer/components/MixtapeBeatAlignDialog.vue'
import ColumnHeaderContextMenu from '@renderer/pages/modules/songsArea/ColumnHeaderContextMenu.vue'
import SongListHeader from '@renderer/pages/modules/songsArea/SongListHeader.vue'
import SongListRows from '@renderer/pages/modules/songsArea/SongListRows.vue'
import { useColumnDragPreview } from '@renderer/pages/modules/songsArea/composables/useColumnDragPreview'
import { useMixtapeShortcutLabels } from '@renderer/composables/mixtape/useMixtapeShortcutLabels'
import { mashupChord, transportKeys } from '@renderer/composables/mixtape/mixtapeShortcuts'
import { STEM_PARAM_LABEL_KEY } from '@renderer/composables/mixtape/gainEnvelope'
import type { MixtapeWaveformStemId, MixtapeTrack } from '@renderer/composables/mixtape/types'
import { normalizeSongBeatGridMapV2 } from '@shared/songBeatGridMapV2'
import type { ISongInfo, ISongsAreaColumn } from 'src/types/globals'

type OverlayScrollbarsComponentRef = InstanceType<typeof OverlayScrollbarsComponent> | null

const { formatChord, isMac } = useMixtapeShortcutLabels()
const emit = defineEmits<{
  (event: 'toggle-vocal-only'): void
  (event: 'transition-directory'): void
  (event: 'review-transition'): void
  (event: 'audition-transition'): void
  (event: 'transition-fade', fade: TransitionFade, action: 'apply' | 'reset'): void
  (event: 'find-track-mashup'): void
  (event: 'check-transition'): void
  (event: 'jump-transition', direction: 'previous' | 'next'): void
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
  chapterDialogVisible: boolean
  chapterText: string
  handleChapterDialogClose: () => void
  handleChapterTextUpdate: (value: string) => void
  outputPath: string
  outputFormat: 'wav' | 'mp3'
  outputFilename: string
  handleOutputDialogConfirm: (payload: OutputDialogPayload) => void
  handleOutputDialogCancel: () => void
  handleOutputCancelRunning: () => void
  vocalOnlyLabel?: string
  vocalMenuAction?: () => void
  canCheckTransition: boolean
  transitionFades: TransitionFadeMenuItem[]
  transitionFadesDisabled: boolean
  reviewMarked: boolean
  reviewAvailable: boolean
  canPreviousTransition: boolean
  canNextTransition: boolean
  swapStems: MixtapeWaveformStemId[]
  applyStemSwap: (stem: MixtapeWaveformStemId) => void
  trackPitch: ReturnType<typeof useMixtapeTrackPitch>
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

const transitionFadeLabel = (fade: TransitionFade) =>
  fade === 'crossfade' || isBlendParam(fade)
    ? props.t('mixtape.audition.' + fade)
    : props.t('mixtape.audition.stemCrossfade', { stem: props.t('mixtape.laneNames.' + fade) })

const autoGainColumnMenuVisibleModel = computed({
  get: () => props.autoGainColumnMenuVisible,
  set: (value: boolean) => emit('update:autoGainColumnMenuVisible', value)
})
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
        <div
          class="button bpm-loading-action-btn"
          role="button"
          tabindex="0"
          @click="retryBpmAnalysis"
        >
          {{ t('common.retry') }}
        </div>
        <div
          class="button bpm-loading-action-btn"
          role="button"
          tabindex="0"
          @click="dismissBpmAnalysisFailure"
        >
          {{ t('common.close') }}
        </div>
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
  <div v-if="autoGainDialogVisible" class="mixtape-auto-gain-dialog">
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
          {{ t('common.cancel') }}
        </button>
        <button
          type="button"
          class="button button--primary"
          :disabled="autoGainBusy || !autoGainReferenceTrackId"
          @click="handleAutoGainDialogConfirmClick"
        >
          {{ t('mixtape.applyGain') }}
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
    :sample-source-kind="sampleSourceKind"
    :output-format="sampleOutputName ? 'wav' : outputFormat"
    :output-filename="sampleOutputName || outputFilename"
    @confirm="handleOutputDialogConfirm"
    @cancel="handleOutputDialogCancel"
  />
  <div
    v-if="trackContextMenuVisible"
    data-frkb-context-menu="true"
    class="mixtape-track-menu"
    :style="trackContextMenuStyle"
    @contextmenu.stop.prevent
  >
    <div v-for="{ fade, canReset } in transitionFades" :key="fade" class="mixtape-track-menu__fade">
      <button
        type="button"
        class="mixtape-track-menu__item"
        :disabled="transitionFadesDisabled"
        @click="emit('transition-fade', fade, 'apply')"
      >
        {{ transitionFadeLabel(fade) }}
      </button>
      <bubbleBoxTrigger
        v-if="canReset"
        tag="button"
        wrapper-tag="span"
        type="button"
        class="mixtape-track-menu__item mixtape-track-menu__fade-reset"
        :aria-label="t('mixtape.audition.resetFadeLabel', { fade: transitionFadeLabel(fade) })"
        :title="t('mixtape.audition.resetFadeHint')"
        :disabled="transitionFadesDisabled"
        @click="emit('transition-fade', fade, 'reset')"
      >
        {{ t('mixtape.audition.resetFade') }}
      </bubbleBoxTrigger>
    </div>
    <hr v-if="transitionFades.length" class="mixtape-track-menu__divider" />
    <button
      v-if="canCheckTransition"
      type="button"
      class="mixtape-track-menu__item"
      @click="emit('audition-transition')"
    >
      {{ t('mixtape.audition.menu') }}
    </button>
    <button
      v-if="canCheckTransition"
      type="button"
      class="mixtape-track-menu__item review-menu-action"
      :disabled="!reviewAvailable"
      @click="emit('review-transition')"
    >
      {{ t(reviewMarked ? 'mixtape.review.clear' : 'mixtape.review.mark') }}
    </button>
    <button
      type="button"
      class="mixtape-track-menu__item"
      :aria-keyshortcuts="isMac ? 'Meta+Shift+M' : 'Control+Shift+M'"
      @click="emit('find-track-mashup')"
    >
      {{ t('mixtape.libraryFit.menu') }}
      <kbd aria-hidden="true">{{ formatChord(mashupChord) }}</kbd>
    </button>
    <button
      v-if="vocalMenuAction"
      type="button"
      class="mixtape-track-menu__item"
      @click="vocalMenuAction()"
    >
      {{ t('mixtape.vocalFit.menu') }}
    </button>
    <button type="button" class="mixtape-track-menu__item" @click="emit('transition-directory')">
      {{ t('mixtape.directory.title') }}
    </button>
    <button
      v-if="canCheckTransition"
      type="button"
      class="mixtape-track-menu__item"
      @click="emit('check-transition')"
    >
      {{ t('mixtape.levelCheck.menu') }}
    </button>
    <button
      v-if="vocalOnlyLabel"
      type="button"
      class="mixtape-track-menu__item"
      @click="emit('toggle-vocal-only')"
    >
      {{ vocalOnlyLabel }}
    </button>
    <button
      v-for="stem in swapStems"
      :key="stem"
      class="mixtape-track-menu__item"
      type="button"
      @click="applyStemSwap(stem)"
    >
      {{ t('mixtape.swapStemHere', { stem: t(STEM_PARAM_LABEL_KEY[stem]) }) }}
    </button>
    <MixtapeTrackPitchMenu :tool="trackPitch" />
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
    <hr class="mixtape-track-menu__divider" />
    <button
      class="mixtape-track-menu__item"
      type="button"
      :disabled="!canPreviousTransition"
      :aria-keyshortcuts="transportKeys.previous"
      @click="emit('jump-transition', 'previous')"
    >
      {{ t('mixtape.previousTransition') }}
      <kbd aria-hidden="true">{{ transportKeys.previous }}</kbd>
    </button>
    <button
      class="mixtape-track-menu__item"
      type="button"
      :disabled="!canNextTransition"
      :aria-keyshortcuts="transportKeys.next"
      @click="emit('jump-transition', 'next')"
    >
      {{ t('mixtape.nextTransition') }} <kbd aria-hidden="true">{{ transportKeys.next }}</kbd>
    </button>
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
