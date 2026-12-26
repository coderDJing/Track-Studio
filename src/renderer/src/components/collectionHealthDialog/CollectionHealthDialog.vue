<script setup lang="ts">
import { computed, reactive, useTemplateRef, watch } from 'vue'
import { t } from '@renderer/utils/translate'
import emitter from '@renderer/utils/mitt'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import CollectionHealthTrackList from './CollectionHealthTrackList.vue'
import CollectionHealthQualityPanel from './CollectionHealthQualityPanel.vue'
import CollectionHealthGenrePanel from './CollectionHealthGenrePanel.vue'
import CollectionHealthAlbumPanel from './CollectionHealthAlbumPanel.vue'
import CollectionHealthIncompleteAlbumPanel from './CollectionHealthIncompleteAlbumPanel.vue'
import DuplicateCueReview from './DuplicateCueReview.vue'
import CollectionHealthDuplicatePanel from './CollectionHealthDuplicatePanel.vue'
import CollectionHealthCoverPreview from './CollectionHealthCoverPreview.vue'
import { useCollectionHealthDialog } from './useCollectionHealthDialog'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import type {
  CollectionHealthAlbumGroup,
  CollectionHealthAlbumVariant,
  CollectionHealthIncompleteAlbum,
  CollectionHealthCheck,
  CollectionHealthDuplicateGroup,
  CollectionHealthDuplicateTrack,
  CollectionHealthTrackHit
} from '@shared/collectionHealth'

const props = defineProps<{ libraryName: string }>()
const emits = defineEmits<{ (e: 'close'): void }>()

const shell = useTemplateRef<HTMLElement>('shell')
const coverPreviewRef =
  useTemplateRef<InstanceType<typeof CollectionHealthCoverPreview>>('coverPreviewRef')
const { dialogVisible, closeWithAnimation } = useDialogTransition()
useConfirmDialogPresence()

const {
  snapshot,
  loading,
  actionBusy,
  loadError,
  threshold,
  thresholdOptions,
  libraryDisplayName,
  enabledChecks,
  activeCheck,
  checkResult,
  checkCount,
  probeTotal,
  probeDone,
  probePercent,
  probing,
  qualityPending,
  qualityRunning,
  controlQuality,
  scanQualityTracks,
  startScan,
  recheckCorrupt,
  toggleIgnore,
  ignoreTracks,
  locateTrack,
  editTrack,
  coverPreview,
  coverUndo,
  acoustIdStatus,
  previewCovers,
  closeCoverPreview,
  applyCoverProposals,
  undoCoverWrite,
  ignoreCoverProposal,
  markGroupNotDuplicate,
  cueMerge,
  removeTrack,
  unifyGenre,
  unifyAlbum
} = useCollectionHealthDialog(props)

const checkLabels: Record<CollectionHealthCheck, string> = {
  lowBitrate: t('collectionHealth.checks.lowBitrate'),
  quality: t('collectionHealth.checks.quality'),
  corrupt: t('collectionHealth.checks.corrupt'),
  noCover: t('collectionHealth.checks.noCover'),
  genreTags: t('collectionHealth.checks.genreTags'),
  albumTags: t('collectionHealth.checks.albumTags'),
  incompleteAlbums: t('collectionHealth.checks.incompleteAlbums'),
  duplicates: t('collectionHealth.checks.duplicates')
}

const coverReview = computed(() => activeCheck.value === 'noCover' && !!coverPreview.value)
const closeBlocked = computed(() => actionBusy.value || Boolean(cueMerge.progress.value))
watch(
  coverReview,
  (reviewing) => {
    if (!reviewing && document.activeElement === document.body) {
      const target =
        shell.value?.querySelector<HTMLButtonElement>(
          '.panel-toolbar button:not(:disabled), .check-item.active:not(:disabled)'
        ) ?? shell.value
      target?.focus({ preventScroll: true })
    }
  },
  { flush: 'post' }
)
watch(
  () => Boolean(cueMerge.review.value),
  (reviewing) => {
    if (typeof document === 'undefined') return
    if (reviewing) {
      const target =
        shell.value?.querySelector<HTMLElement>(
          '.health-panel button:not(:disabled), .health-panel input:not(:disabled)'
        ) ?? shell.value
      target?.focus({ preventScroll: true })
    } else if (document.activeElement === document.body) {
      const target =
        shell.value?.querySelector<HTMLButtonElement>(
          '.panel-toolbar button:not(:disabled), .check-item.active:not(:disabled)'
        ) ?? shell.value
      target?.focus({ preventScroll: true })
    }
  },
  { flush: 'post' }
)
const sectionTitle = computed(() =>
  t('collectionHealth.headings.' + activeCheck.value, { count: checkCount(activeCheck.value) })
)
const activeResult = computed(() => checkResult(activeCheck.value))
const qualityResult = computed(() => checkResult('quality'))
const qualityProgress = computed(() => qualityResult.value?.qualityProgress)
const qualityBusy = computed(() => qualityRunning.value || qualityPending.value)
const writeBlocked = computed(() => actionBusy.value || qualityBusy.value)
const duplicateKeepers = reactive(new Map<string, string>())

const headerSubtitle = computed(() => {
  if (!snapshot.value) return ''
  return t('collectionHealth.subtitle', {
    total: snapshot.value.checks.duplicates.total,
    done: probeDone.value,
    checks: probeTotal.value
  })
})

const scanStatusText = computed(() => {
  if (loading.value) return t('collectionHealth.loading')
  const duplicateStatus = snapshot.value?.checks.duplicates.status
  const corruptStatus = snapshot.value?.checks.corrupt.status
  if (duplicateStatus === 'waiting-idle' || corruptStatus === 'waiting-idle') {
    return t('collectionHealth.waitingIdle')
  }
  if (duplicateStatus === 'working' || corruptStatus === 'working') {
    return t('collectionHealth.scanning')
  }
  return ''
})

const lowBitrateRows = computed(() => activeResult.value?.trackHits ?? [])
const corruptRows = computed(() => activeResult.value?.trackHits ?? [])
const noCoverRows = computed(() => activeResult.value?.trackHits ?? [])
const albumGroups = computed<CollectionHealthAlbumGroup[]>(
  () => activeResult.value?.albumGroups ?? []
)
const incompleteAlbums = computed<CollectionHealthIncompleteAlbum[]>(
  () => activeResult.value?.incompleteAlbums ?? []
)
const duplicateGroups = computed<CollectionHealthDuplicateGroup[]>(
  () => activeResult.value?.duplicateGroups ?? []
)
const ignoredTracks = computed<CollectionHealthTrackHit[]>(
  () => activeResult.value?.ignoredTracks ?? []
)

const noCoverAutoFillLabel = computed(() =>
  t('collectionHealth.noCover.autoFill', { count: noCoverRows.value.length })
)

const onLowBitrateIgnore = (hit: CollectionHealthTrackHit) =>
  void toggleIgnore('lowBitrate', hit, true)
const onCorruptIgnore = (hit: CollectionHealthTrackHit) => void toggleIgnore('corrupt', hit, true)
const onNoCoverIgnore = (hit: CollectionHealthTrackHit) => void toggleIgnore('noCover', hit, true)
const onDuplicateIgnore = (hit: CollectionHealthDuplicateTrack) =>
  void toggleIgnore('duplicates', toTrackHit(hit), true)

const onRestore = (check: CollectionHealthCheck, hit: CollectionHealthTrackHit) =>
  void toggleIgnore(check, hit, false)

const toTrackHit = (track: CollectionHealthDuplicateTrack): CollectionHealthTrackHit => ({
  kind: 'track',
  listRoot: track.listRoot,
  filePath: track.filePath,
  fileName: track.fileName,
  title: track.title,
  artist: track.artist,
  album: track.album,
  duration: track.duration,
  bitrate: track.bitrate,
  songListName: track.songListName,
  songListPath: track.songListPath,
  songListUuid: track.songListUuid
})

const onAlbumIgnoreVariant = (
  _group: CollectionHealthAlbumGroup,
  variant: CollectionHealthAlbumVariant
) => {
  void ignoreTracks('albumTags', variant.tracks)
}

const onIncompleteAlbumIgnore = (group: CollectionHealthIncompleteAlbum) => {
  void ignoreTracks('incompleteAlbums', group.tracks)
}

const onRemoveDuplicates = (group: CollectionHealthDuplicateGroup, keepFilePath: string) => {
  void cueMerge.removeDuplicates(group, keepFilePath)
}

const onRemoveTrack = (hit: CollectionHealthTrackHit) => {
  void removeTrack(hit)
}

const closeDialog = () => {
  if (closeBlocked.value) return
  if (cueMerge.review.value) {
    cueMerge.cancel()
    return
  }
  if (coverReview.value) {
    if (coverPreviewRef.value?.exitCardIfOpen()) return
    closeCoverPreview()
    return
  }
  closeWithAnimation(() => emits('close'))
}
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, closeDialog)

const acoustIdNotice = computed(() => {
  if (acoustIdStatus.value === 'missing') return t('collectionHealth.noCover.missingKey')
  if (acoustIdStatus.value === 'invalid') return t('collectionHealth.noCover.invalidKey')
  if (acoustIdStatus.value === 'unavailable') return t('collectionHealth.noCover.unavailableKey')
  return ''
})

const canConfigureAcoustId = computed(
  () => acoustIdStatus.value === 'missing' || acoustIdStatus.value === 'invalid'
)

const openAcoustIdSettings = () => {
  if (closeBlocked.value) return
  emitter.emit('settings/open', { page: 'integrations', settingId: 'acoustIdUserKey' })
  closeWithAnimation(() => emits('close'))
}

const onLocate = (hit: CollectionHealthTrackHit) => {
  void locateTrack(hit).then((located) => {
    if (located) closeDialog()
  })
}
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner health-window"
      :class="{ reviewing: !!cueMerge.review.value || coverReview }"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div class="dialog-title dialog-header collection-health-header">
        <span :id="titleId" class="header-title">
          {{
            cueMerge.review.value
              ? t(
                  cueMerge.review.value.batch
                    ? 'collectionHealth.cues.batchTitle'
                    : 'collectionHealth.cues.title'
                )
              : t('collectionHealth.title', { library: libraryDisplayName })
          }}
        </span>
        <span v-if="cueMerge.review.value" class="header-subtitle">{{ libraryDisplayName }}</span>
        <span v-else-if="headerSubtitle" class="header-subtitle">{{ headerSubtitle }}</span>
      </div>

      <div class="health-body">
        <nav
          v-if="!cueMerge.review.value && !coverReview"
          class="check-nav"
          :aria-label="t('collectionHealth.entry')"
        >
          <button
            v-for="check in enabledChecks"
            :key="check"
            type="button"
            class="check-item"
            :class="{ active: activeCheck === check }"
            :aria-current="activeCheck === check ? 'page' : undefined"
            :disabled="
              loading || actionBusy || !!cueMerge.review.value || !!cueMerge.progress.value
            "
            @click="activeCheck = check"
          >
            <span class="check-label">{{ checkLabels[check] }}</span>
            <span v-if="check === 'quality' && qualityProgress" class="check-status">
              {{ qualityProgress.done }}/{{ qualityProgress.total }}
            </span>
            <span v-else-if="check === 'quality'" class="check-count">
              {{ qualityResult?.done ? qualityResult.hitCount + (qualityResult.failed || 0) : '—' }}
            </span>
            <span
              v-else-if="checkResult(check) && checkResult(check)!.status !== 'ready'"
              class="check-status"
            >
              {{ checkResult(check)!.done }}/{{ checkResult(check)!.total }}
            </span>
            <span v-else class="check-count">{{ checkCount(check) }}</span>
          </button>

          <div v-if="probing" class="nav-progress">
            <div
              class="nav-progress-bar"
              role="progressbar"
              :aria-label="t('collectionHealth.scanning')"
              :aria-valuenow="probePercent"
            >
              <div class="nav-progress-fill" :style="{ width: `${probePercent}%` }" />
            </div>
            <div class="nav-progress-text">
              {{ scanStatusText }}
            </div>
          </div>
        </nav>

        <div class="health-panel" :class="{ busy: actionBusy }" :aria-busy="loading || actionBusy">
          <div v-if="loadError" class="panel-notice error" role="alert">{{ loadError }}</div>
          <div v-else-if="loading" class="panel-loading" role="status">
            {{ t('collectionHealth.loading') }}
          </div>
          <template v-else>
            <h2 v-if="!cueMerge.review.value && !coverReview" class="section-heading">
              {{ sectionTitle }}
            </h2>
            <p
              v-if="
                activeCheck !== 'quality' &&
                activeResult?.failed &&
                !cueMerge.review.value &&
                !coverReview
              "
              class="probe-error"
              role="status"
            >
              {{ t('collectionHealth.probeFailed', { count: activeResult.failed }) }}
            </p>
            <div v-if="activeCheck === 'lowBitrate'" class="panel-toolbar">
              <span class="toolbar-label">{{ t('collectionHealth.lowBitrate.threshold') }}</span>
              <BaseSelect
                v-model="threshold"
                width="max-content"
                :disabled="loading || writeBlocked"
                :options="thresholdOptions"
                :aria-label="t('collectionHealth.lowBitrate.threshold')"
              />
              <span class="toolbar-hint">{{ t('collectionHealth.lowBitrate.hint') }}</span>
            </div>
            <div v-else-if="activeCheck === 'corrupt'" class="panel-toolbar">
              <button
                type="button"
                class="toolbar-button"
                :disabled="loading || writeBlocked || probing"
                @click="recheckCorrupt"
              >
                {{ t('collectionHealth.corrupt.recheck') }}
              </button>
              <span class="toolbar-hint">{{ t('collectionHealth.corrupt.hint') }}</span>
            </div>
            <div v-else-if="activeCheck === 'noCover' && !coverPreview" class="panel-toolbar">
              <button
                type="button"
                class="toolbar-button"
                :disabled="loading || writeBlocked || !noCoverRows.length"
                @click="previewCovers(noCoverRows)"
              >
                {{ noCoverAutoFillLabel }}
              </button>
              <button
                v-if="coverUndo.length"
                type="button"
                class="toolbar-button"
                :disabled="loading || writeBlocked"
                @click="undoCoverWrite"
              >
                {{ t('collectionHealth.noCover.undo', { count: coverUndo.length }) }}
              </button>
              <span class="toolbar-hint">{{ t('collectionHealth.noCover.hint') }}</span>
              <div v-if="acoustIdNotice" class="key-notice">
                <span>{{ acoustIdNotice }}</span>
                <button
                  v-if="canConfigureAcoustId"
                  type="button"
                  class="key-notice-action"
                  :disabled="loading || actionBusy"
                  @click="openAcoustIdSettings"
                >
                  {{ t('collectionHealth.noCover.configureKey') }}
                </button>
              </div>
            </div>
            <div v-else-if="activeCheck === 'albumTags'" class="panel-toolbar">
              <span class="toolbar-hint">{{ t('collectionHealth.album.hint') }}</span>
            </div>
            <div v-else-if="activeCheck === 'incompleteAlbums'" class="panel-toolbar">
              <span class="toolbar-hint">{{ t('collectionHealth.incompleteAlbum.hint') }}</span>
            </div>
            <div
              v-else-if="activeCheck === 'duplicates' && !cueMerge.review.value"
              class="panel-toolbar"
            >
              <span class="toolbar-hint">{{ t('collectionHealth.duplicates.hint') }}</span>
            </div>

            <CollectionHealthTrackList
              v-if="activeCheck === 'lowBitrate'"
              check="lowBitrate"
              :rows="lowBitrateRows"
              :ignored="ignoredTracks"
              :busy="writeBlocked"
              show-bitrate
              @locate="onLocate"
              @edit="editTrack"
              @remove="onRemoveTrack"
              @ignore="onLowBitrateIgnore"
              @restore="onRestore('lowBitrate', $event)"
            />
            <CollectionHealthQualityPanel
              v-else-if="activeCheck === 'quality' && qualityResult"
              :result="qualityResult"
              :busy="actionBusy || qualityPending"
              @scan="controlQuality"
              @ignore="toggleIgnore('quality', $event, true)"
              @restore="onRestore('quality', $event)"
              @locate="onLocate"
            />
            <CollectionHealthTrackList
              v-else-if="activeCheck === 'corrupt'"
              check="corrupt"
              :rows="corruptRows"
              :ignored="ignoredTracks"
              :busy="writeBlocked"
              show-reason
              @locate="onLocate"
              @edit="editTrack"
              @remove="onRemoveTrack"
              @ignore="onCorruptIgnore"
              @restore="onRestore('corrupt', $event)"
            />
            <CollectionHealthCoverPreview
              v-else-if="activeCheck === 'noCover' && coverPreview"
              ref="coverPreviewRef"
              :preview="coverPreview"
              :busy="actionBusy"
              @close="closeCoverPreview"
              @apply="applyCoverProposals"
              @ignore="ignoreCoverProposal"
              @configure="openAcoustIdSettings"
            />
            <CollectionHealthTrackList
              v-else-if="activeCheck === 'noCover'"
              check="noCover"
              :rows="noCoverRows"
              :ignored="ignoredTracks"
              :busy="writeBlocked"
              show-auto-fill
              @locate="onLocate"
              @edit="editTrack"
              @remove="onRemoveTrack"
              @autofill="previewCovers"
              @ignore="onNoCoverIgnore"
              @restore="onRestore('noCover', $event)"
            />
            <CollectionHealthGenrePanel
              v-else-if="activeCheck === 'genreTags'"
              :groups="activeResult?.genreGroups ?? []"
              :busy="writeBlocked"
              @apply="unifyGenre"
            />
            <CollectionHealthAlbumPanel
              v-else-if="activeCheck === 'albumTags'"
              :groups="albumGroups"
              :ignored="ignoredTracks"
              :busy="writeBlocked"
              @unify="unifyAlbum"
              @locate="onLocate"
              @edit="editTrack"
              @remove="onRemoveTrack"
              @ignore="onAlbumIgnoreVariant"
              @restore="onRestore('albumTags', $event)"
            />
            <CollectionHealthIncompleteAlbumPanel
              v-else-if="activeCheck === 'incompleteAlbums'"
              :groups="incompleteAlbums"
              :ignored="ignoredTracks"
              :busy="writeBlocked"
              @ignore="onIncompleteAlbumIgnore"
              @locate="onLocate"
              @edit="editTrack"
              @restore="onRestore('incompleteAlbums', $event)"
            />
            <template v-else>
              <DuplicateCueReview
                v-if="cueMerge.review.value"
                :review="cueMerge.review.value"
                :progress="cueMerge.progress.value"
                :busy="actionBusy"
                @cancel="cueMerge.cancel"
                @apply="cueMerge.apply"
              />
              <CollectionHealthDuplicatePanel
                v-show="!cueMerge.review.value"
                :groups="duplicateGroups"
                :keepers="duplicateKeepers"
                :quality-running="qualityBusy"
                :held-paths="cueMerge.heldGroups.value"
                :ignored="ignoredTracks"
                :busy="actionBusy"
                @scan-quality="scanQualityTracks"
                @remove="onRemoveDuplicates"
                @merge-sure="cueMerge.mergeSureDuplicates"
                @mark="markGroupNotDuplicate"
                @locate="onLocate"
                @edit="editTrack"
                @ignore="onDuplicateIgnore"
                @restore="onRestore('duplicates', $event)"
              />
            </template>
          </template>
        </div>
      </div>

      <div
        v-if="!cueMerge.review.value && !coverReview"
        class="dialog-footer collection-health-footer"
      >
        <div v-if="qualityProgress" class="quality-progress">
          <span>{{ t('collectionHealth.quality.progress', qualityProgress) }}</span>
          <progress
            :value="qualityProgress.done"
            :max="qualityProgress.total || 1"
            :aria-label="t('collectionHealth.checks.quality')"
          />
        </div>
        <bubbleBoxTrigger
          v-else
          tag="span"
          class="footer-note"
          :title="t('collectionHealth.footerNote')"
          :max-width="420"
        >
          {{ t('collectionHealth.footerNote') }}
        </bubbleBoxTrigger>
        <div class="footer-actions">
          <span v-if="actionBusy" class="busy-text">{{
            cueMerge.progress.value || t('collectionHealth.busy')
          }}</span>
          <bubbleBoxTrigger
            v-if="qualityRunning"
            tag="button"
            wrapper-tag="span"
            type="button"
            class="button"
            :disabled="actionBusy || qualityPending"
            :title="t('collectionHealth.quality.cancelHint')"
            @click="controlQuality('cancel')"
          >
            {{ t('collectionHealth.quality.cancel') }}
          </bubbleBoxTrigger>
          <button
            v-else-if="!cueMerge.review.value && !cueMerge.progress.value"
            type="button"
            class="button"
            :disabled="loading || writeBlocked"
            @click="() => startScan()"
          >
            {{ t('collectionHealth.refresh') }}
          </button>
          <bubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="button"
            :disabled="closeBlocked"
            :title="
              closeBlocked
                ? cueMerge.progress.value || t('collectionHealth.busy')
                : qualityRunning
                  ? t('collectionHealth.quality.closeHint')
                  : ''
            "
            @click="closeDialog"
          >
            {{ t('common.close') }}
          </bubbleBoxTrigger>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.inner {
  width: min(1040px, calc(100vw - 56px));
  height: min(84vh, 720px);
  padding: 0;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  overflow: hidden;
}
.inner.reviewing {
  width: min(880px, calc(100vw - 40px));
  height: min(84vh, 672px);
}
.inner.reviewing:has(.cue-review.compact) {
  height: min(70vh, 420px);
}
.reviewing .health-panel {
  padding: 0;
}
.collection-health-header {
  gap: 12px;
}
.header-title {
  font-weight: 600;
}
.header-subtitle {
  font-size: 12px;
  font-weight: 400;
  color: var(--text-weak);
}
.health-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.check-nav {
  display: flex;
  align-items: stretch;
  gap: 0 12px;
  flex-wrap: wrap;
  padding: 0 clamp(12px, 2.6vw, 28px);
  min-height: 42px;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
  overflow-x: auto;
  flex: none;
}
.check-item {
  appearance: none;
  display: flex;
  align-items: center;
  gap: 7px;
  flex: none;
  font: inherit;
  font-size: 13px;
  background: none;
  color: var(--text-secondary);
  padding: 9px 1px;
  border: 0;
  border-bottom: 2px solid transparent;
  cursor: pointer;
}
.check-item:hover,
.check-item.active {
  color: var(--text);
}
.check-item.active {
  border-bottom-color: var(--accent);
  font-weight: 650;
}
.check-item.active .check-count {
  color: var(--text);
  background: var(--hover);
}
.check-count {
  padding: 1px 6px;
  border-radius: 4px;
  font-variant-numeric: tabular-nums;
}
.section-heading {
  font-size: clamp(19px, 2vw, 25px);
  line-height: 1.25;
  margin: 0 0 8px;
  font-weight: 650;
  letter-spacing: -0.025em;
}
.check-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.check-count,
.check-status {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--text-weak);
}
.check-status {
  color: var(--accent);
}
.nav-progress {
  margin: auto 0 auto auto;
  min-width: 100px;
}
.nav-progress-bar {
  height: 3px;
  border-radius: 2px;
  background-color: var(--hover);
  overflow: hidden;
}
.nav-progress-fill {
  height: 100%;
  background-color: var(--accent);
  transition: width 0.25s ease;
}
.nav-progress-text {
  margin-top: 6px;
  font-size: 11px;
  color: var(--text-weak);
  line-height: 1.5;
}
.health-panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
  min-width: 0;
  padding: 18px clamp(14px, 2.6vw, 28px) 10px;
  &.busy {
    opacity: 0.72;
  }
}
.panel-loading,
.panel-notice {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-weak);
  font-size: 13px;
}
.panel-notice.error {
  color: var(--danger-text);
  user-select: text;
}
.probe-error {
  margin: 0 0 12px;
  color: var(--warning-text);
  font-size: 12px;
}
.panel-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-bottom: 10px;
  flex-shrink: 0;
  flex-wrap: wrap;
}
.panel-toolbar {
  padding-bottom: 14px;
  row-gap: 5px;
}
.toolbar-label {
  font-size: 12px;
  color: var(--text-secondary);
}
.toolbar-hint {
  font-size: 12px;
  color: var(--text-weak);
  min-width: 0;
}
.key-notice {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  flex-basis: 100%;
  font-size: 12px;
  line-height: 1.5;
  color: var(--warning-text);
}
.key-notice-action {
  appearance: none;
  border: none;
  background: transparent;
  padding: 0;
  color: var(--accent);
  font: inherit;
  cursor: pointer;
}
.toolbar-button {
  appearance: none;
  border: 1px solid var(--accent);
  background-color: transparent;
  color: var(--accent);
  font-family: inherit;
  font-size: 12px;
  border-radius: 4px;
  padding: 4px 12px;
  cursor: pointer;
  &:hover:not(:disabled) {
    color: #ffffff;
    background-color: var(--accent);
  }
  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
}
.collection-health-footer {
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
}
.quality-progress {
  display: flex;
  gap: 10px;
  align-items: center;
  color: var(--text-secondary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  progress {
    width: clamp(90px, 15vw, 200px);
    height: 6px;
    accent-color: var(--accent);
  }
}
.footer-note {
  font-size: 11px;
  color: var(--text-weak);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.footer-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
}
.busy-text {
  font-size: 12px;
  color: var(--text-weak);
}
.health-window :deep(button:focus-visible),
.health-window :deep(summary:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
@media (max-width: 660px) {
  .check-nav {
    gap: 0 12px;
    min-height: 36px;
  }
  .check-item {
    font-size: 12px;
    gap: 3px;
  }
  .health-panel {
    padding: 12px;
  }
  .footer-actions {
    gap: 6px;
    flex-wrap: wrap;
  }
  .collection-health-footer {
    gap: 6px;
    flex-wrap: wrap;
  }
}
</style>
