<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef } from 'vue'
import {
  isCurrentRendererWindowsPathPlatform,
  normalizeFilePathForComparison
} from '@shared/filePathComparison'
import bubbleBox from './bubbleBox.vue'
import MetadataVersionReview from './MetadataVersionReview.vue'
import MetadataFillConfirmQueue from './MetadataFillConfirmQueue.vue'
import MetadataFillDiffList from './MetadataFillDiffList.vue'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import type { ISongInfo } from 'src/types/globals'
import { t } from '@renderer/utils/translate'
import type { IMetadataAutoFillSummary, IMetadataAutoFillItemResult } from 'src/types/globals'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'

const props = defineProps<{
  summary: IMetadataAutoFillSummary | null
}>()
const emits = defineEmits(['close'])
const shell = useTemplateRef<HTMLElement>('shell')
const versionReviewRef = useTemplateRef<{ isBusy: () => boolean }>('versionReviewRef')
const confirmQueueRef = useTemplateRef<{ isBusy: () => boolean }>('confirmQueueRef')
const { dialogVisible, closing = ref(false), closeWithAnimation } = useDialogTransition()
useConfirmDialogPresence()
const close = () => {
  if (closing.value) return
  closeWithAnimation(() => emits('close'))
}

const queue = ref<IMetadataAutoFillItemResult[]>([])
const cursor = ref(0)
const confirming = ref(false)
const current = computed(() => queue.value[cursor.value])

const handleLayeredClose = () => {
  if (closing.value) return
  if (current.value && current.value.review) {
    if (versionReviewRef.value?.isBusy()) return
    queue.value = []
    void nextTick(() => shell.value?.focus({ preventScroll: true }))
    return
  }
  if (confirming.value) {
    if (confirmQueueRef.value?.isBusy()) return
    confirming.value = false
    void nextTick(() => shell.value?.focus({ preventScroll: true }))
    return
  }
  close()
}

const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, handleLayeredClose)
const reviews = computed(() => props.summary?.items.filter((item) => item.review) ?? [])
const pending = computed(() => reviews.value.filter((item) => item.status === 'review'))
const confirmItems = computed(
  () => props.summary?.items.filter((item) => item.status === 'confirm') ?? []
)
const lowConfidenceCount = computed(
  () => props.summary?.items.filter((item) => item.status === 'low-confidence').length ?? 0
)
const kept = computed(() => reviews.value.filter((item) => item.status === 'kept').length)
const written = computed(() => reviews.value.filter((item) => item.status === 'applied').length)
const visited = ref(false)
const focusShell = () => {
  void nextTick(() => shell.value?.focus({ preventScroll: true }))
}
function startReview() {
  queue.value = [...pending.value]
  cursor.value = 0
  visited.value = true
  focusShell()
}
function startConfirmQueue() {
  confirming.value = true
  focusShell()
}
function backFromVersionReview() {
  queue.value = []
  focusShell()
}
function backFromConfirmQueue() {
  confirming.value = false
  focusShell()
}
function finishItem(action: 'keep' | 'skip' | 'write', song?: ISongInfo) {
  const item = current.value
  const summary = props.summary
  if (!item || !summary) return
  if (action === 'keep') item.status = 'kept'
  if (action === 'write' && song) {
    item.updatedSongInfo = song
    item.status = 'applied'
    summary.applied++
    if (item.method === 'fingerprint') summary.fingerprintApplied++
    else summary.searchApplied++
  }
  cursor.value++
  focusShell()
}

const hoveredFile = shallowRef<{ anchor: HTMLElement; path: string } | null>(null)
function showFilePath(event: MouseEvent, item: IMetadataAutoFillItemResult) {
  const caseInsensitive = isCurrentRendererWindowsPathPlatform()
  if (
    event.currentTarget instanceof HTMLElement &&
    item.displayName &&
    normalizeFilePathForComparison(item.displayName, caseInsensitive) !==
      normalizeFilePathForComparison(item.filePath, caseInsensitive)
  ) {
    hoveredFile.value = { anchor: event.currentTarget, path: item.filePath }
  }
}

type SummaryChip = {
  label: string
  value: number | string
  danger?: boolean
}

type ResultLine = {
  label?: string
  value: string
}

const chips = computed((): SummaryChip[] => {
  const s = props.summary
  const stats: SummaryChip[] = [
    {
      label: t('metadata.autoFillStatTotal'),
      value: s?.total || 0
    },
    {
      label: t('metadata.autoFillStatApplied'),
      value: s?.applied || 0
    },
    {
      label: t('metadata.autoFillStatConfirm'),
      value: confirmItems.value.length
    },
    {
      label: t('metadata.autoFillStatLow'),
      value: lowConfidenceCount.value
    },
    {
      label: t('metadata.autoFillStatFingerprint'),
      value: s?.fingerprintApplied || 0
    },
    {
      label: t('metadata.autoFillStatSearch'),
      value: s?.searchApplied || 0
    },
    {
      label: t('metadata.autoFillStatNoMatch'),
      value: s?.noMatch || 0
    },
    {
      label: t('metadata.autoFillStatSkipped'),
      value: s?.skipped || 0
    },
    {
      label: t('metadata.autoFillStatCancelled'),
      value: s?.cancelled || 0
    },
    {
      label: t('metadata.autoFillStatErrors'),
      value: s?.errors || 0,
      danger: (s?.errors || 0) > 0
    }
  ]
  stats.push({
    label: t('metadata.autoFillSummaryDuration'),
    value: durationText.value
  })
  return stats
})

const durationText = computed(() => {
  const ms = props.summary?.durationMs || 0
  if (!ms) return '0s'
  if (ms < 1000) return `${ms}ms`
  const seconds = ms / 1000
  if (seconds < 10) return `${Math.round(seconds * 10) / 10}s`
  const rounded = Math.round(seconds)
  if (rounded < 60) return `${rounded}s`
  return `${Math.floor(rounded / 60)}m ${rounded % 60}s`
})

const hasItems = computed(() => {
  return (props.summary?.items?.length || 0) > 0
})

const orderedItems = computed(() => {
  const statusOrder: Record<IMetadataAutoFillItemResult['status'], number> = {
    confirm: -2,
    review: -1,
    applied: 0,
    'low-confidence': 1,
    kept: 2,
    'no-match': 3,
    skipped: 4,
    error: 5,
    cancelled: 6
  }
  return (props.summary?.items || [])
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const orderDiff = statusOrder[a.item.status] - statusOrder[b.item.status]
      return orderDiff || a.index - b.index
    })
    .map(({ item }) => item)
})

const statusClassMap: Record<IMetadataAutoFillItemResult['status'], string> = {
  review: 'tag-pending',
  confirm: 'tag-pending',
  kept: 'tag-neutral',
  applied: 'tag-good',
  'low-confidence': 'tag-neutral',
  'no-match': 'tag-neutral',
  cancelled: 'tag-neutral',
  skipped: 'tag-neutral',
  error: 'tag-warn'
}

const tierClass = (tier?: string) => {
  if (tier === 'high') return 'tag-good'
  if (tier === 'medium') return 'tag-pending'
  return 'tag-neutral'
}

const statusLabel = (status: IMetadataAutoFillItemResult['status']) => {
  if (status === 'review' || status === 'kept') return t('metadata.review.' + status)
  if (status === 'confirm') return t('metadata.autoFillStatus.confirm')
  if (status === 'low-confidence') return t('metadata.autoFillStatus.lowConfidence')
  if (status === 'applied') return t('metadata.autoFillStatus.applied')
  if (status === 'no-match') return t('metadata.autoFillStatus.noMatch')
  if (status === 'skipped') return t('metadata.autoFillStatus.skipped')
  if (status === 'cancelled') return t('metadata.autoFillStatus.cancelled')
  return t('metadata.autoFillStatus.error')
}

const sourceLabel = (item: IMetadataAutoFillItemResult) => {
  const source = item.confidence?.source
  if (source === 'acoustid' || source === 'musicbrainz' || source === 'discogs') {
    return t(`metadata.autoFillSourceBadge.${source}`)
  }
  return ''
}

const methodLabel = (method?: IMetadataAutoFillItemResult['method']) => {
  if (method === 'fingerprint') return t('metadata.autoFillMethod.fingerprint')
  if (method === 'search') return t('metadata.autoFillMethod.search')
  return t('metadata.autoFillMethod.unknown')
}

const reasonLabel = (item: IMetadataAutoFillItemResult) => {
  const code = item.messageCode || 'UNKNOWN'
  const key = `metadata.autoFillReason.${code}`
  const translated = t(key)
  if (item.messageDetail) {
    return `${translated} (${item.messageDetail})`
  }
  return translated
}

const normalizeResultValue = (value?: string | number | null) => {
  const text = String(value ?? '').trim()
  return text || ''
}

const resultLines = (item: IMetadataAutoFillItemResult): ResultLine[] => {
  if (item.status === 'review' || item.status === 'kept') {
    return [{ value: [item.review?.localVersion, item.review?.candidateVersion].join(' / ') }]
  }
  if (item.status === 'applied' && item.updatedSongInfo) {
    const info = item.updatedSongInfo
    const lines = [
      { label: t('metadata.title'), value: normalizeResultValue(info.title) },
      { label: t('metadata.artist'), value: normalizeResultValue(info.artist) },
      { label: t('metadata.album'), value: normalizeResultValue(info.album) },
      { label: t('metadata.genre'), value: normalizeResultValue(info.genre) },
      { label: t('metadata.label'), value: normalizeResultValue(info.label) }
    ].filter((line) => line.value)

    if (lines.length > 0) {
      return lines
    }
  }

  return [{ value: reasonLabel(item) }]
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
      class="inner"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      :inert="closing"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="titleId" class="dialog-title dialog-header">
        {{ t('metadata.autoFillSummaryTitle') }}
      </div>
      <MetadataVersionReview
        v-if="current && current.review"
        ref="versionReviewRef"
        :key="current.filePath"
        :item="current"
        :review="current.review"
        :position="cursor + 1"
        :total="queue.length"
        @back="backFromVersionReview"
        @skip="finishItem('skip')"
        @keep="finishItem('keep')"
        @written="(song) => finishItem('write', song)"
      />
      <MetadataFillConfirmQueue
        v-else-if="confirming && summary"
        ref="confirmQueueRef"
        :items="summary.items"
        :summary="summary"
        @back="backFromConfirmQueue"
      />
      <div v-else class="auto-summary-body">
        <div v-if="reviews.length" class="review-banner" :class="{ pending: pending.length }">
          <div aria-live="polite">
            <strong>{{
              t(pending.length ? 'metadata.review.pending' : 'metadata.review.complete', {
                count: pending.length || reviews.length
              })
            }}</strong>
            <div v-if="kept || written" class="review-caption">
              {{ t('metadata.review.counts', { kept, written }) }}
            </div>
            <div v-else-if="pending.length" class="review-caption">
              {{ t('metadata.review.unchanged') }}
            </div>
          </div>
          <button
            v-if="pending.length"
            type="button"
            class="button button--primary"
            @click="startReview"
          >
            {{ t(visited ? 'metadata.review.resume' : 'metadata.review.start') }}
          </button>
        </div>
        <div v-if="confirmItems.length" class="review-banner pending">
          <div aria-live="polite">
            <strong>{{ t('metadata.confirm.pending', { count: confirmItems.length }) }}</strong>
            <div class="review-caption">{{ t('metadata.confirm.hint') }}</div>
          </div>
          <button type="button" class="button button--primary" @click="startConfirmQueue">
            {{ t('metadata.confirm.start') }}
          </button>
        </div>
        <div class="stats">
          <details class="section">
            <summary class="section-title">
              {{
                t('metadata.review.stats', {
                  total: summary?.total ?? 0,
                  applied: summary?.applied ?? 0
                })
              }}
              <span v-if="pending.length">
                · {{ t('metadata.review.pendingCount', { count: pending.length }) }}</span
              >
              <span class="stats-toggle">{{ t('metadata.autoFillSummaryStatsTitle') }}</span>
            </summary>
            <div class="chips">
              <div
                v-for="chip in chips"
                :key="chip.label"
                class="chip"
                :class="{ danger: chip.danger }"
              >
                <div class="num">{{ chip.value }}</div>
                <div class="cap">{{ chip.label }}</div>
              </div>
            </div>
          </details>
        </div>
        <div class="list-container">
          <div class="list-header">{{ t('metadata.autoFillSummaryListHeader') }}</div>
          <div v-if="hasItems" class="list-wrapper">
            <div class="list">
              <div
                v-for="(item, index) in orderedItems"
                :key="`${item.filePath}-${index}`"
                class="item"
              >
                <div class="item-main">
                  <div
                    class="name selectable"
                    @mouseenter="showFilePath($event, item)"
                    @mouseleave="hoveredFile = null"
                  >
                    {{ item.displayName || item.filePath }}
                  </div>
                  <div class="tags">
                    <span class="tag" :class="statusClassMap[item.status]">
                      {{ statusLabel(item.status) }}
                    </span>
                    <span
                      v-if="item.confidence"
                      class="tag"
                      :class="tierClass(item.confidence.tier)"
                    >
                      {{ t('metadata.autoFillConfidence', { percent: item.confidence.percent }) }}
                    </span>
                    <span v-if="sourceLabel(item)" class="tag tag-muted">
                      {{ sourceLabel(item) }}
                    </span>
                    <span v-else-if="item.status === 'applied'" class="tag tag-muted">
                      {{ methodLabel(item.method) }}
                    </span>
                  </div>
                </div>
                <div class="item-result">
                  <MetadataFillDiffList
                    v-if="item.confidence?.diffs.length"
                    :diffs="item.confidence.diffs"
                  />
                  <div
                    v-for="(line, lineIndex) in item.confidence?.diffs.length
                      ? []
                      : resultLines(item)"
                    :key="`${line.label || 'reason'}-${lineIndex}`"
                    class="result-line"
                    :class="{ reason: !line.label }"
                  >
                    <span v-if="line.label" class="result-label">{{ line.label }}</span>
                    <span class="result-value">{{ line.value }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div v-else class="empty">
            {{ t('metadata.autoFillSummaryEmpty') }}
          </div>
        </div>
      </div>
      <bubbleBox
        v-if="!current && !confirming && hoveredFile"
        :dom="hoveredFile.anchor"
        :title="hoveredFile.path"
      />
      <div v-if="!current && !confirming" class="dialog-footer">
        <button type="button" class="button" @click="close">
          {{ t('common.close') }} <kbd aria-hidden="true">Esc</kbd>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.inner {
  width: min(860px, calc(100vw - 56px));
  max-height: min(84vh, 760px);
  height: min(84vh, 760px);
  padding: 0;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
}
.auto-summary-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex: 1;
  min-height: 0;
  width: 100%;
  padding: 20px;
  box-sizing: border-box;
}
.dialog-title {
  flex-shrink: 0;
}
.review-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 14px;
  color: var(--text);
}
.review-banner.pending {
  padding: 10px 14px;
  border-inline-start: 3px solid var(--warning-text);
  border-radius: 5px;
  background: color-mix(in srgb, var(--warning-text) 7%, var(--bg-elev));
}
.review-banner button:focus-visible,
summary.section-title:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.review-caption,
.stats-toggle {
  font-size: 12px;
  color: var(--text-secondary);
}
.review-caption {
  margin-top: 4px;
}
.stats-toggle {
  float: right;
}
.section-title {
  cursor: pointer;
}
.section[open] .chips {
  margin-top: 10px;
}
.stats {
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex-shrink: 0;
  width: 100%;
  box-sizing: border-box;
}
.section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  box-sizing: border-box;
}
.section-title {
  font-size: 13px;
  color: var(--text);
  font-weight: 700;
  letter-spacing: 0.2px;
}
.chips {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(88px, 1fr));
  gap: 12px;
  width: 100%;
  box-sizing: border-box;
}
.chip {
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-elev);
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  box-sizing: border-box;
}
.chip .num {
  font-size: 18px;
  font-weight: 700;
  color: var(--text);
  line-height: 1;
}
.chip .cap {
  font-size: 11px;
  color: var(--text-weak, var(--text-secondary, #888));
  margin-top: 4px;
  line-height: 1.25;
}
.chip.danger .num {
  color: var(--danger-text, var(--warning-text));
}
.list-container {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  width: 100%;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
  box-sizing: border-box;
}
.list-header {
  padding: 10px 14px;
  font-size: 12px;
  color: var(--text-secondary, #888);
  border-bottom: 1px solid var(--border);
  background: var(--bg-elev);
  font-weight: 600;
  flex-shrink: 0;
  width: 100%;
  box-sizing: border-box;
}
.list-wrapper {
  flex: 1;
  min-height: 0;
  width: 100%;
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar) transparent;
  box-sizing: border-box;
}
.list-wrapper::-webkit-scrollbar {
  width: 6px;
}
.list-wrapper::-webkit-scrollbar-thumb {
  background: var(--scrollbar);
  border-radius: 6px;
}

.list {
  width: 100%;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
}
.item {
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
  display: grid;
  grid-template-columns: minmax(0, 0.9fr) minmax(260px, 1.1fr);
  gap: 16px;
  align-items: start;
  width: 100%;
  box-sizing: border-box;
}
.item:last-child {
  border-bottom: none;
}
.item-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.name {
  font-size: 13px;
  color: var(--text);
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.tags {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  justify-content: flex-start;
  align-items: center;
  flex-shrink: 0;
}
.tag {
  min-width: 72px;
  height: 24px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--border);
  font-size: 11px;
  color: var(--text-secondary, #666);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
  white-space: nowrap;
  flex-shrink: 0;
}
.tag-pending {
  color: var(--warning-text);
}
.tag-good {
  border-color: var(--accent);
  color: var(--accent);
}
.tag-warn {
  border-color: var(--danger-text);
  color: var(--danger-text);
}
.tag-neutral {
  border-color: var(--border);
  color: var(--text-secondary, #666);
}
.tag-muted {
  border-color: var(--border);
  color: var(--text-secondary, #999);
}
.item-result {
  min-width: 0;
  display: grid;
  gap: 5px;
  padding: 8px 10px;
  border-left: 1px solid var(--border);
  border-radius: 6px;
  background: color-mix(in srgb, var(--bg-elev) 88%, var(--bg));
}
.result-line {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  gap: 8px;
  align-items: start;
  font-size: 12px;
  line-height: 1.35;
}
.result-line.reason {
  grid-template-columns: minmax(0, 1fr);
}
.result-label {
  color: var(--text-secondary, #888);
  white-space: nowrap;
}
.result-value {
  min-width: 0;
  color: var(--text);
  user-select: text;
  -webkit-user-select: text;
  overflow-wrap: anywhere;
}
.empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  color: var(--text-secondary, #888);
  padding: 20px;
  text-align: center;
}

@media (max-width: 760px) {
  .inner {
    width: calc(100vw - 32px);
  }

  .chips {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .item {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }

  .item-result {
    border-left: none;
    border-top: 1px solid var(--border);
  }
}

@media (max-height: 620px), (max-width: 760px) {
  .auto-summary-body {
    overflow-y: auto;
    scrollbar-width: thin;
  }
  .list-container,
  .list-wrapper {
    flex: none;
  }
  .list-wrapper {
    overflow: visible;
  }
  .review-banner {
    flex-wrap: wrap;
  }
}
</style>
