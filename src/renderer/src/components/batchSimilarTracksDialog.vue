<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue'
import type { OverlayScrollbars } from 'overlayscrollbars'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { t } from '@renderer/utils/translate'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import confirm from '@renderer/components/confirmDialog'
import {
  buildMusicSearchQuery,
  getMusicSearchOpenFailedMessageKey,
  openMusicSearch,
  type MusicSearchProvider
} from '@renderer/utils/musicSearch'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useSimilarTracksBlocking } from './useSimilarTracksBlocking'
import { useSimilarTracksPool, type SimilarTrackFilterKey } from './useSimilarTracksPool'
import type { ISimilarTrackItem, ISimilarTracksBatchResult, ISongInfo } from 'src/types/globals'

const props = defineProps<{
  seeds: ISongInfo[]
  initialResult?: ISimilarTracksBatchResult | null
  initialErrorText?: string
}>()
const emits = defineEmits(['close', 'retry'])

const shell = useTemplateRef<HTMLElement>('shell')
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, () => closeDialog())
useConfirmDialogPresence()
const { dialogVisible, closeWithAnimation } = useDialogTransition()

const errorText = props.initialErrorText || ''
const activeFilter = ref<SimilarTrackFilterKey>('all')
const failedCoverKeys = ref(new Set<string>())
const batchResult = props.initialResult ?? null
let viewport: HTMLElement | undefined

const {
  blockListError,
  lastBlockedUndo,
  undoingBlock,
  isTrackBlocked,
  isBlockingTrack,
  loadBlockedRecommendationKeys,
  blockTrackRecommendation,
  undoLastBlock,
  dismissUndoBanner
} = useSimilarTracksBlocking({
  shell,
  getViewport: () => viewport,
  getPageTracks: () => pageTracks.value
})

const {
  wasCanceled,
  sourceLabel,
  sourceClass,
  pool,
  filteredTracks,
  filterTabs,
  summaryText,
  seedPanelLabel,
  seedSourceText,
  sourceSeedText,
  sourceSeedTooltip,
  diagnosticItems
} = useSimilarTracksPool({
  seeds: () => props.seeds,
  batchResult,
  activeFilter,
  isTrackBlocked
})

const page = ref(1)
const pageSize = 24
const pageCount = computed(() => Math.max(1, Math.ceil(filteredTracks.value.length / pageSize)))
const pageTracks = computed(() =>
  filteredTracks.value.slice((page.value - 1) * pageSize, page.value * pageSize)
)
const bindViewport = (instance: OverlayScrollbars) => {
  viewport = instance.elements().viewport
  viewport.tabIndex = 0
  viewport.setAttribute('role', 'region')
  viewport.setAttribute('aria-label', t('similarTracks.title'))
}

const setPage = (next: number) => {
  page.value = Math.min(pageCount.value, Math.max(1, next))
  if (viewport?.isConnected) viewport.scrollTop = 0
  void nextTick(() => {
    if (
      shell.value &&
      (!document.activeElement ||
        document.activeElement === document.body ||
        !shell.value.contains(document.activeElement))
    ) {
      shell.value.focus({ preventScroll: true })
    }
  })
}
watch(activeFilter, () => setPage(1))
watch(pageCount, (count) => {
  if (page.value > count) setPage(count)
})

const openTrackSource = (track: ISimilarTrackItem) => {
  const url =
    track.sourceUrls?.lastfm ||
    track.sourceUrls?.listenbrainz ||
    (track.recordingMbid
      ? `https://musicbrainz.org/recording/${encodeURIComponent(track.recordingMbid)}`
      : '')
  if (!url) return
  window.electron.ipcRenderer.send('openLocalBrowser', url)
}

const hasTrackSourceUrl = (track: ISimilarTrackItem) =>
  !!(track.sourceUrls?.lastfm || track.sourceUrls?.listenbrainz || track.recordingMbid)

const resolveMusicSearchQuery = (track: ISimilarTrackItem) =>
  buildMusicSearchQuery(track.title, track.artist)

const hasMusicSearchQuery = (track: ISimilarTrackItem) => !!resolveMusicSearchQuery(track)

const openTrackMusicSearch = async (provider: MusicSearchProvider, track: ISimilarTrackItem) => {
  if (await openMusicSearch(provider, resolveMusicSearchQuery(track))) return
  await confirm({
    title: t('dialog.hint'),
    content: [t(getMusicSearchOpenFailedMessageKey(provider))],
    confirmShow: false
  })
}

const coverKey = (track: ISimilarTrackItem) => `${track.id}:${track.coverUrl || ''}`
const hasCover = (track: ISimilarTrackItem) =>
  !!track.coverUrl && !failedCoverKeys.value.has(coverKey(track))
const markCoverFailed = (track: ISimilarTrackItem) => {
  failedCoverKeys.value = new Set(failedCoverKeys.value).add(coverKey(track))
}
const coverFallbackText = (track: ISimilarTrackItem) => {
  const text = (track.title || track.artist || '').trim()
  const [firstChar] = Array.from(text)
  return firstChar ? firstChar.toLocaleUpperCase() : '#'
}

const closeDialog = () => {
  closeWithAnimation(() => emits('close'))
}

const retrySearch = () => {
  closeWithAnimation(() => emits('retry'))
}

onMounted(() => void loadBlockedRecommendationKeys())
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
      class="inner"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="titleId" class="dialog-title dialog-header">{{ t('similarTracks.title') }}</div>

      <div class="similar-body">
        <div class="seed-panel">
          <div class="seed-main">
            <span class="seed-label">{{ seedPanelLabel }}</span>
            <bubbleBoxTrigger tag="span" class="seed-title" :title="summaryText" only-when-overflow>
              {{ summaryText }}
            </bubbleBoxTrigger>
          </div>
          <div class="seed-badges">
            <span v-if="seedSourceText" class="source-chip seed-source">{{ seedSourceText }}</span>
            <span v-if="wasCanceled" class="source-chip seed-source">{{
              t('similarTracks.batchCanceled')
            }}</span>
          </div>
        </div>

        <div v-if="diagnosticItems.length" class="source-status">
          <span
            v-for="item in diagnosticItems"
            :key="item.key"
            class="status-pill"
            :class="item.level"
          >
            {{ item.text }}
          </span>
        </div>

        <div class="filter-tabs" :aria-label="t('similarTracks.resultFilters')" role="group">
          <button
            v-for="tab in filterTabs"
            :key="tab.key"
            class="filter-tab"
            :class="{ active: activeFilter === tab.key }"
            :aria-pressed="activeFilter === tab.key"
            type="button"
            @click="activeFilter = tab.key"
          >
            <span>{{ tab.label }}</span>
            <span class="count">{{ tab.count }}</span>
          </button>
        </div>

        <p v-if="blockListError" class="block-error" role="alert">{{ blockListError }}</p>
        <div v-if="lastBlockedUndo" class="undo-block-banner" role="status">
          <bubbleBoxTrigger
            tag="span"
            class="undo-block-text"
            :title="t('similarTracks.blockedBanner', { track: lastBlockedUndo.label })"
            only-when-overflow
          >
            {{ t('similarTracks.blockedBanner', { track: lastBlockedUndo.label }) }}
          </bubbleBoxTrigger>
          <div class="undo-block-actions">
            <button
              type="button"
              class="undo-block-button"
              :disabled="undoingBlock"
              @click="undoLastBlock"
            >
              {{ t('similarTracks.undoBlock') }}
            </button>
            <button
              type="button"
              class="undo-dismiss-button"
              :aria-label="t('common.close')"
              :disabled="undoingBlock"
              @click="dismissUndoBanner"
            >
              ×
            </button>
          </div>
        </div>
        <div class="result-panel">
          <div v-if="errorText" class="placeholder error-text" role="alert">{{ errorText }}</div>
          <div v-else-if="!pool.length" class="placeholder">
            {{
              t(wasCanceled ? 'similarTracks.noCompletedResults' : 'similarTracks.batchNoResults')
            }}
          </div>
          <div v-else-if="!filteredTracks.length" class="placeholder">
            {{ t('similarTracks.noFilteredResults') }}
          </div>
          <OverlayScrollbarsComponent
            v-else
            class="result-scroll"
            @os-initialized="bindViewport"
            element="div"
            :options="{
              scrollbars: { autoHide: 'leave' as const, autoHideDelay: 50, clickScroll: true },
              overflow: { x: 'hidden', y: 'scroll' } as const
            }"
          >
            <div class="result-list">
              <div v-for="track in pageTracks" :key="track.id" class="track-row">
                <div class="cover-box">
                  <img
                    v-if="hasCover(track)"
                    :src="track.coverUrl"
                    alt=""
                    draggable="false"
                    decoding="async"
                    loading="lazy"
                    @error="markCoverFailed(track)"
                  />
                  <span v-else class="cover-fallback">{{ coverFallbackText(track) }}</span>
                </div>
                <div class="track-main">
                  <bubbleBoxTrigger
                    tag="div"
                    class="track-title"
                    :title="track.title"
                    only-when-overflow
                  >
                    {{ track.title }}
                  </bubbleBoxTrigger>
                  <div class="track-meta">
                    <bubbleBoxTrigger tag="span" :title="track.artist" only-when-overflow>
                      {{ track.artist }}
                    </bubbleBoxTrigger>
                    <bubbleBoxTrigger
                      tag="span"
                      :title="track.album || t('similarTracks.albumUnknown')"
                      only-when-overflow
                    >
                      {{ track.album || t('similarTracks.albumUnknown') }}
                    </bubbleBoxTrigger>
                  </div>
                  <div class="track-sources">
                    <bubbleBoxTrigger
                      v-if="sourceSeedText(track)"
                      tag="span"
                      class="source-chip rec-chip"
                      :title="sourceSeedTooltip(track)"
                      :max-width="360"
                    >
                      {{ sourceSeedText(track) }}
                    </bubbleBoxTrigger>
                    <span
                      v-for="source in track.sources"
                      :key="source"
                      class="source-chip"
                      :class="sourceClass(source)"
                    >
                      {{ sourceLabel(source) }}
                    </span>
                  </div>
                </div>
                <div class="track-side">
                  <div class="track-side-top">
                    <div class="score">{{ t('similarTracks.score', { score: track.score }) }}</div>
                    <bubbleBoxTrigger
                      tag="button"
                      class="block-recommendation-button"
                      type="button"
                      :aria-disabled="isBlockingTrack(track)"
                      :aria-label="t('similarTracks.blockRecommendation')"
                      :title="t('similarTracks.blockRecommendation')"
                      :show-delay="250"
                      :max-width="180"
                      @click="blockTrackRecommendation(track)"
                    >
                      <span class="block-recommendation-mark">×</span>
                    </bubbleBoxTrigger>
                  </div>
                  <div class="track-actions">
                    <bubbleBoxTrigger
                      tag="span"
                      class="open-button-anchor"
                      :title="!hasTrackSourceUrl(track) ? t('similarTracks.noSourceUrl') : ''"
                    >
                      <button
                        class="open-button"
                        type="button"
                        :disabled="!hasTrackSourceUrl(track)"
                        @click="openTrackSource(track)"
                      >
                        {{ t('similarTracks.openSource') }}
                      </button>
                    </bubbleBoxTrigger>
                    <bubbleBoxTrigger
                      tag="span"
                      class="open-button-anchor"
                      :title="!hasMusicSearchQuery(track) ? t('similarTracks.noSearchQuery') : ''"
                    >
                      <button
                        class="open-button"
                        type="button"
                        :disabled="!hasMusicSearchQuery(track)"
                        @click="openTrackMusicSearch('netease', track)"
                      >
                        {{ t('similarTracks.searchNetease') }}
                      </button>
                    </bubbleBoxTrigger>
                    <bubbleBoxTrigger
                      tag="span"
                      class="open-button-anchor"
                      :title="!hasMusicSearchQuery(track) ? t('similarTracks.noSearchQuery') : ''"
                    >
                      <button
                        class="open-button"
                        type="button"
                        :disabled="!hasMusicSearchQuery(track)"
                        @click="openTrackMusicSearch('spotify', track)"
                      >
                        {{ t('similarTracks.searchSpotify') }}
                      </button>
                    </bubbleBoxTrigger>
                  </div>
                </div>
              </div>
            </div>
          </OverlayScrollbarsComponent>
        </div>
      </div>

      <div class="dialog-footer">
        <div v-if="pageCount > 1" class="pagination">
          <button type="button" class="button" :disabled="page === 1" @click="setPage(page - 1)">
            {{ t('similarTracks.previousPage') }}
          </button>
          <span role="status">{{ page }} / {{ pageCount }}</span>
          <button
            type="button"
            class="button"
            :disabled="page === pageCount"
            @click="setPage(page + 1)"
          >
            {{ t('similarTracks.nextPage') }}
          </button>
        </div>
        <div class="footer-actions">
          <button type="button" class="button retry-button" @click="retrySearch">
            {{ t('similarTracks.retry') }}
          </button>
          <button type="button" class="button button--primary" @click="closeDialog">
            {{ t('common.close') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.inner {
  --dialog-inset: 16px;
  width: 820px;
  height: 620px;
  max-height: 86vh;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.similar-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 0 0;
}

.similar-body > :not(.result-panel) {
  margin-inline: var(--dialog-inset);
  flex-shrink: 0;
}

.seed-panel {
  min-height: 42px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background-color: var(--bg-elev);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 10px;
}

.seed-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.seed-label {
  font-size: 11px;
  color: var(--text-weak);
}

.seed-title {
  font-size: 13px;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.seed-badges {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 6px;
}

.source-chip {
  height: 22px;
  line-height: 20px;
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 0 8px;
  font-size: 11px;
  color: var(--text-weak);
  background-color: var(--bg);
  box-sizing: border-box;
}

.seed-source {
  flex: 0 0 auto;
}

.rec-chip {
  max-width: min(260px, 100%);
  border-color: rgba(56, 189, 248, 0.5);
  color: var(--accent);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.source-listenbrainz {
  border-color: rgba(34, 197, 94, 0.45);
  color: var(--success-text);
}

.source-lastfm {
  border-color: rgba(239, 68, 68, 0.42);
  color: var(--danger-text);
}

.source-status {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.status-pill {
  min-height: 24px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background-color: var(--bg-elev);
  color: var(--text-weak);
  padding: 4px 8px;
  font-size: 12px;
  line-height: 16px;
  box-sizing: border-box;

  &.warn {
    border-color: rgba(245, 158, 11, 0.45);
    color: var(--warning-text);
  }

  &.error {
    border-color: rgba(239, 68, 68, 0.42);
    color: var(--danger-text);
  }
}

.filter-tabs {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.filter-tab {
  height: 28px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background-color: var(--bg-elev);
  color: var(--text);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  cursor: pointer;

  &:hover,
  &.active {
    border-color: var(--accent);
    background-color: var(--hover);
  }
}

.count {
  min-width: 18px;
  height: 18px;
  border-radius: 999px;
  background-color: var(--bg);
  color: var(--text-weak);
  font-size: 11px;
  line-height: 18px;
  text-align: center;
}

.result-panel {
  flex: 1;
  min-height: 110px;
  border-top: 1px solid var(--border);
  overflow: hidden;
}

.placeholder {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-weak);
  font-size: 13px;
  padding: 24px;
  text-align: center;
}

.error-text {
  color: var(--danger-text);
  user-select: text;
}

.result-scroll {
  height: 100%;
}

.result-list {
  padding-inline: var(--dialog-inset);
}

.track-row {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr) 288px;
  gap: 14px;
  align-items: center;
  padding-block: 12px;

  & + & {
    border-top: 1px solid var(--border);
  }
}

.cover-box {
  width: 100%;
  aspect-ratio: 1;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.08), rgba(255, 255, 255, 0)), var(--bg);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
}

.cover-fallback {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-weak);
  font-size: 22px;
  font-weight: 700;
  line-height: 1;
  background: linear-gradient(135deg, rgba(56, 189, 248, 0.18), rgba(34, 197, 94, 0.12)), var(--bg);
}

.track-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.track-title {
  font-size: 14px;
  color: var(--text);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.track-meta {
  display: flex;
  gap: 8px;
  color: var(--text-weak);
  font-size: 12px;

  span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  span + span {
    border-inline-start: 1px solid var(--border);
    padding-inline-start: 8px;
  }
}

.track-sources {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.track-side {
  display: grid;
  gap: 7px;
}

.track-side-top {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.track-actions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.score {
  min-width: 44px;
  height: 24px;
  box-sizing: border-box;
  border: 1px solid rgba(34, 197, 94, 0.32);
  border-radius: 999px;
  background-color: rgba(34, 197, 94, 0.08);
  font-size: 12px;
  color: var(--text);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 22px;
  text-align: center;
}

.block-recommendation-button {
  width: 24px;
  height: 24px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background-color: var(--bg);
  color: var(--text-weak);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  cursor: pointer;

  &:hover:not([aria-disabled='true']) {
    border-color: rgba(239, 68, 68, 0.52);
    background-color: rgba(239, 68, 68, 0.08);
    color: var(--danger-text);
  }

  &[aria-disabled='true'] {
    cursor: default;
    opacity: 0.48;
  }
}

.block-recommendation-mark {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
  line-height: 24px;
}

.open-button-anchor {
  display: flex;
  min-width: 0;
}

.open-button {
  width: 100%;
  min-height: 28px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background-color: var(--bg);
  color: var(--text);
  padding: 4px 6px;
  font-size: 12px;
  line-height: 16px;
  cursor: pointer;
  overflow-wrap: anywhere;

  &:hover:not(:disabled) {
    background-color: var(--hover);
    border-color: var(--accent);
  }

  &:disabled {
    cursor: default;
    opacity: 0.45;
    background-color: var(--bg);
    color: var(--text-weak);
  }
}

.dialog-footer {
  align-items: center;
  padding: 10px var(--dialog-inset);
}

.footer-actions {
  display: flex;
  gap: 6px;

  .button {
    min-width: 58px;
    height: 28px;
    line-height: 26px;
  }

  .retry-button {
    border: 1px solid var(--border);
    background-color: transparent;

    &:hover {
      color: var(--text);
      background-color: var(--hover);
    }
  }
}
.pagination {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-inline-end: auto;
  color: var(--text-weak);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.block-error {
  color: var(--danger-text);
  margin: 0;
  user-select: text;
}
.undo-block-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background-color: var(--bg-elev);
  font-size: 12px;
  color: var(--text);
}
.undo-block-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.undo-block-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.undo-block-button {
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--accent);
  border-radius: 4px;
  background: transparent;
  color: var(--accent);
  font-size: 12px;
  cursor: pointer;

  &:hover:not(:disabled) {
    background: color-mix(in srgb, var(--accent) 12%, transparent);
  }
}
.undo-dismiss-button {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-weak);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;

  &:hover:not(:disabled) {
    background: var(--hover);
    color: var(--text);
  }
}
button:focus-visible,
.result-scroll :deep([tabindex='0']:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
@container (max-width: 640px) {
  .track-row {
    grid-template-columns: 40px minmax(0, 1fr) auto;
    gap: 8px;
  }
  .track-side {
    display: contents;
  }
  .cover-box,
  .track-side-top {
    align-self: start;
  }
  .track-actions {
    grid-column: 1 / -1;
  }
  .seed-panel {
    align-items: flex-start;
    flex-direction: column;
    gap: 6px;
  }
  .seed-main {
    width: 100%;
  }
  .seed-title {
    white-space: normal;
    overflow-wrap: anywhere;
  }
}
</style>
