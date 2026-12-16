<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import SingleCheckbox from '../singleCheckbox.vue'
import { t } from '@renderer/utils/translate'
import emitter from '@renderer/utils/mitt'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type {
  CollectionHealthCoverMiss,
  CollectionHealthCoverMissReason,
  CollectionHealthCoverPreviewResponse,
  CollectionHealthCoverProposal
} from '@shared/collectionHealth'

const props = defineProps<{
  preview: CollectionHealthCoverPreviewResponse
  busy: boolean
}>()

const emits = defineEmits<{
  (e: 'close'): void
  (e: 'apply', proposals: CollectionHealthCoverProposal[]): void
  (e: 'ignore', proposal: CollectionHealthCoverProposal): void
  (e: 'configure'): void
}>()

const previewRoot = useTemplateRef<HTMLElement>('previewRoot')
const reviewButton = useTemplateRef<HTMLButtonElement>('reviewButton')
const checked = ref(new Set<string>())
const mode = ref<'table' | 'card'>('table')
const cardIndex = ref(0)
let auditioning = false

const rowKey = (proposal: CollectionHealthCoverProposal) =>
  `${proposal.listRoot}\u0000${proposal.filePath}`

const misses = computed(() => props.preview.misses || [])
const missKey = (miss: CollectionHealthCoverMiss) => `${miss.listRoot}\u0000${miss.filePath}`
const reasonLabel = (reason: CollectionHealthCoverMissReason) => {
  if (reason === 'wav') return t('collectionHealth.coverPreview.missWav')
  if (reason === 'covered') return t('collectionHealth.coverPreview.missCovered')
  if (reason === 'failed') return t('collectionHealth.coverPreview.missFailed')
  return t('collectionHealth.coverPreview.missUnmatched')
}

const selected = computed(() =>
  props.preview.proposals.filter((proposal) => checked.value.has(rowKey(proposal)))
)
const unchecked = computed(() =>
  props.preview.proposals.filter((proposal) => !checked.value.has(rowKey(proposal)))
)

watch(
  () => props.preview.proposals,
  (proposals, previous) => {
    const previousKeys = new Set((previous || []).map(rowKey))
    const next = new Set<string>()
    for (const proposal of proposals) {
      const key = rowKey(proposal)
      const kept = checked.value.has(key)
      const arrived = !previousKeys.has(key) && proposal.method === 'fingerprint'
      if (kept || arrived) next.add(key)
    }
    checked.value = next
    if (cardIndex.value >= unchecked.value.length) cardIndex.value = 0
  },
  { immediate: true }
)
const cardItems = computed(() => unchecked.value)
const currentCard = computed(() => cardItems.value[cardIndex.value] || null)
const acoustIdNotice = computed(() => {
  if (props.preview.acoustIdStatus === 'missing') return t('collectionHealth.noCover.missingKey')
  if (props.preview.acoustIdStatus === 'invalid') return t('collectionHealth.noCover.invalidKey')
  if (props.preview.acoustIdStatus === 'unavailable') {
    return t('collectionHealth.noCover.unavailableKey')
  }
  return ''
})
const canConfigureAcoustId = computed(
  () => props.preview.acoustIdStatus === 'missing' || props.preview.acoustIdStatus === 'invalid'
)

const toggle = (proposal: CollectionHealthCoverProposal) => {
  const key = rowKey(proposal)
  const next = new Set(checked.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  checked.value = next
}

const playProposal = (proposal: CollectionHealthCoverProposal | null) => {
  if (!proposal || props.busy) return
  auditioning = true
  emitter.emit('waveform-preview:play', {
    filePath: proposal.absolutePath || proposal.filePath,
    startPercent: 0
  })
}

const stopPreview = () => {
  if (!auditioning) return
  auditioning = false
  emitter.emit('waveform-preview:stop', { reason: 'explicit', resumeMain: true })
}

const openReview = () => {
  if (!cardItems.value.length) return
  cardIndex.value = 0
  mode.value = 'card'
}

const closeCard = () => {
  stopPreview()
  mode.value = 'table'
}

const reviewDisabledHint = computed(() => {
  if (props.busy) return t('collectionHealth.busy')
  if (!unchecked.value.length) return t('collectionHealth.coverPreview.reviewEmpty')
  return ''
})

const applyDisabledHint = computed(() => {
  if (props.busy) return t('collectionHealth.busy')
  if (!selected.value.length) return t('collectionHealth.coverPreview.applyDisabledEmpty')
  return ''
})

defineExpose({
  exitCardIfOpen() {
    if (mode.value === 'card') {
      closeCard()
      return true
    }
    return false
  }
})

watch(currentCard, stopPreview)
watch(
  [() => props.busy, currentCard],
  ([busy]) => {
    if (!busy && typeof document !== 'undefined' && document.activeElement === document.body) {
      previewRoot.value?.focus({ preventScroll: true })
    }
  },
  { flush: 'post' }
)
watch(
  mode,
  (next) => {
    if (next === 'table' && reviewButton.value && !reviewButton.value.disabled) {
      reviewButton.value.focus()
    } else {
      previewRoot.value?.focus()
    }
  },
  { flush: 'post' }
)

onMounted(() => {
  previewRoot.value?.focus()
})

const handlePreviewKey = (event: KeyboardEvent) => {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    if (props.busy || event.repeat) return
    if (mode.value === 'card') closeCard()
    else emits('close')
    return
  }
  const proposal = currentCard.value
  if (
    props.busy ||
    mode.value !== 'card' ||
    !proposal ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  ) {
    return
  }
  const key = event.key.toLowerCase()
  if (!['arrowleft', 'arrowright', 'enter', 'i', ' '].includes(key)) return
  if ((key === 'enter' || key === ' ') && event.target !== previewRoot.value) return
  event.preventDefault()
  if (event.repeat) return
  if (key === 'enter') emits('apply', [proposal])
  else if (key === 'i') emits('ignore', proposal)
  else if (key === ' ') playProposal(proposal)
  else {
    const step = key === 'arrowright' ? 1 : -1
    cardIndex.value = (cardIndex.value + step + cardItems.value.length) % cardItems.value.length
  }
}

onUnmounted(() => {
  stopPreview()
})
</script>

<template>
  <div
    ref="previewRoot"
    class="cover-preview"
    :class="{ inspecting: mode === 'card' }"
    :aria-busy="busy"
    tabindex="-1"
    @keydown="handlePreviewKey"
  >
    <div class="cover-heading">
      <div class="cover-title">
        {{
          mode === 'card'
            ? t('collectionHealth.coverReview')
            : preview.proposals.length
              ? t('collectionHealth.coverPreview.title')
              : t('collectionHealth.noCover.noneTitle')
        }}
      </div>
      <div v-if="preview.proposals.length && mode === 'table'" class="cover-summary">
        {{
          misses.length
            ? t('collectionHealth.coverPreview.summaryWithMisses', {
                found: preview.proposals.length,
                missed: misses.length
              })
            : t('collectionHealth.coverPreview.summaryFound', { found: preview.proposals.length })
        }}
      </div>
      <div v-if="acoustIdNotice" class="key-notice">
        <span>{{ acoustIdNotice }}</span>
        <button
          v-if="canConfigureAcoustId"
          type="button"
          class="key-notice-action"
          :disabled="busy"
          @click="emits('configure')"
        >
          {{ t('collectionHealth.noCover.configureKey') }}
        </button>
      </div>
      <div v-if="mode === 'table'" class="cover-hint">
        {{
          preview.proposals.length
            ? t('collectionHealth.coverPreview.hint')
            : t('collectionHealth.noCover.noneLead')
        }}
      </div>
    </div>

    <div v-if="mode === 'card'" class="cover-card">
      <div v-if="currentCard" class="cover-card-body">
        <div class="cover-stage">
          <img :src="currentCard.coverDataUrl" alt="" />
        </div>
        <div class="cover-card-copy">
          <div class="cover-card-progress">
            {{
              t('collectionHealth.coverPreview.cardProgress', {
                index: cardIndex + 1,
                total: cardItems.length
              })
            }}
          </div>
          <div class="cover-name">{{ currentCard.displayName }}</div>
          <div class="cover-sub">
            {{ currentCard.artist || t('collectionHealth.unknownArtist') }}
          </div>
          <div class="cover-sub">
            {{ currentCard.releaseTitle || t('collectionHealth.coverPreview.releaseUnknown') }}
          </div>
          <div class="method-chip">
            {{
              currentCard.method === 'fingerprint'
                ? t('collectionHealth.coverPreview.fingerprint')
                : t('collectionHealth.coverPreview.search')
            }}
          </div>
          <div class="cover-card-actions">
            <button
              type="button"
              class="mini-button accent"
              :disabled="busy"
              @click="emits('apply', [currentCard])"
            >
              {{ t('collectionHealth.coverPreview.useThis') }}
            </button>
            <button
              type="button"
              class="mini-button"
              :disabled="busy"
              @click="playProposal(currentCard)"
            >
              {{ t('collectionHealth.coverPreview.preview') }}
            </button>
            <button
              type="button"
              class="mini-button"
              :disabled="busy"
              @click="cardIndex = (cardIndex + 1) % cardItems.length"
            >
              {{ t('collectionHealth.coverPreview.skip') }}
            </button>
            <button
              type="button"
              class="mini-button muted"
              :disabled="busy"
              @click="emits('ignore', currentCard)"
            >
              {{ t('collectionHealth.ignore') }}
            </button>
          </div>
        </div>
      </div>
      <div v-else class="cover-empty">{{ t('collectionHealth.coverPreview.reviewEmpty') }}</div>
    </div>

    <OverlayScrollbarsComponent
      v-else
      class="cover-scroll"
      element="div"
      :options="{
        scrollbars: { autoHide: 'leave' as const, autoHideDelay: 50, clickScroll: true },
        overflow: { x: 'hidden', y: 'scroll' } as const
      }"
    >
      <div class="cover-list">
        <div v-if="preview.proposals.length" class="cover-grid">
          <SingleCheckbox
            v-for="proposal in preview.proposals"
            :key="rowKey(proposal)"
            class="cover-row"
            :model-value="checked.has(rowKey(proposal))"
            :disabled="busy"
            :aria-label="proposal.displayName"
            @change="toggle(proposal)"
          >
            <span class="thumb">
              <img :src="proposal.coverDataUrl" alt="" />
            </span>
            <span class="cover-copy">
              <bubbleBoxTrigger
                tag="span"
                class="cover-name"
                :title="proposal.displayName"
                :max-width="360"
                only-when-overflow
              >
                {{ proposal.displayName }}
              </bubbleBoxTrigger>
              <span class="cover-credit">{{
                proposal.artist || t('collectionHealth.unknownArtist')
              }}</span>
              <span class="cover-credit">{{
                proposal.releaseTitle || t('collectionHealth.coverPreview.releaseUnknown')
              }}</span>
            </span>
            <span class="method-chip" :class="{ identified: proposal.method === 'fingerprint' }">
              {{
                proposal.method === 'fingerprint'
                  ? t('collectionHealth.coverPreview.fingerprint')
                  : t('collectionHealth.coverPreview.search')
              }}
            </span>
          </SingleCheckbox>
        </div>
        <div
          v-if="misses.length"
          class="miss-section"
          :class="{ 'miss-section--alone': !preview.proposals.length }"
        >
          <div class="miss-heading">{{ t('collectionHealth.coverPreview.missHeading') }}</div>
          <div v-for="miss in misses" :key="missKey(miss)" class="miss-row">
            <span class="cover-copy">
              <bubbleBoxTrigger
                tag="span"
                class="cover-name"
                :title="miss.displayName"
                :max-width="360"
                only-when-overflow
              >
                {{ miss.displayName }}
              </bubbleBoxTrigger>
              <bubbleBoxTrigger
                v-if="miss.artist"
                tag="span"
                class="cover-sub"
                :title="miss.artist"
                :max-width="320"
                only-when-overflow
              >
                {{ miss.artist }}
              </bubbleBoxTrigger>
            </span>
            <span class="method-chip">{{ reasonLabel(miss.reason) }}</span>
          </div>
        </div>
      </div>
    </OverlayScrollbarsComponent>

    <div class="cover-actions">
      <span v-if="busy" class="busy-note" role="status">{{ t('collectionHealth.busy') }}</span>
      <button
        v-if="mode === 'card'"
        type="button"
        class="mini-button muted back"
        :disabled="busy"
        @click="closeCard"
      >
        {{ t('collectionHealth.coverPreview.backToList') }}
      </button>
      <button
        v-else
        type="button"
        class="mini-button muted back"
        :disabled="busy"
        @click="emits('close')"
      >
        {{ t('collectionHealth.coverPreview.back') }}
      </button>
      <bubbleBoxTrigger
        v-if="mode === 'table'"
        tag="span"
        class="cover-action-anchor"
        :title="reviewDisabledHint"
      >
        <button
          ref="reviewButton"
          type="button"
          class="mini-button"
          :disabled="!unchecked.length || busy"
          @click="openReview"
        >
          {{ t('collectionHealth.coverPreview.review') }}
        </button>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        v-if="mode === 'table'"
        tag="span"
        class="cover-action-anchor"
        :title="applyDisabledHint"
      >
        <button
          type="button"
          class="mini-button accent"
          :disabled="!selected.length || busy"
          @click="emits('apply', selected)"
        >
          {{ t('collectionHealth.coverPreview.apply', { count: selected.length }) }}
        </button>
      </bubbleBoxTrigger>
    </div>
  </div>
</template>

<style scoped lang="scss">
.cover-preview {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
  padding: 18px clamp(14px, 3vw, 30px) 0;
  gap: 14px;
  overflow: hidden;
}
.cover-heading {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cover-title {
  font-size: 23px;
  font-weight: 600;
  color: var(--text);
}
.cover-summary,
.cover-hint,
.cover-sub,
.cover-card-progress {
  font-size: 12px;
  color: var(--text-weak);
  line-height: 1.5;
}
.key-notice {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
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
.cover-scroll {
  flex: 1;
  min-height: 0;
}
.cover-list {
  display: flex;
  flex-direction: column;
}
.cover-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(152px, 100%), 1fr));
  gap: 12px;
  padding: 2px 2px 10px;
}
.cover-grid .cover-row {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 7px;
  border: 1px solid var(--border);
  border-radius: 6px;
  min-width: 0;
  padding: 8px;
  cursor: pointer;
  background: var(--bg);
}
.cover-row:has(input:checked) {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 6%, var(--bg));
}
.cover-row :deep(.checkBox) {
  position: absolute;
  top: 11px;
  right: 11px;
  z-index: 1;
}
.cover-row :deep(.text) {
  display: flex;
  flex-direction: column;
  gap: 7px;
  align-items: flex-start;
  width: 100%;
  min-height: 100%;
}
.cover-credit {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.cover-card-copy .cover-sub {
  white-space: normal;
  overflow-wrap: anywhere;
}
.cover-row:focus-within {
  outline: 2px solid var(--accent);
}
.thumb,
.cover-stage {
  background-color: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  flex-shrink: 0;
}
.thumb {
  width: 100%;
  aspect-ratio: 1;
}
.cover-row .cover-copy {
  width: 100%;
}
.cover-row .cover-name {
  font-weight: 600;
}
.method-chip.identified {
  color: var(--success-text);
}
.thumb img,
.cover-stage img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.cover-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.cover-name {
  font-size: 13px;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cover-sub {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.miss-section {
  margin-top: 12px;
  padding-top: 8px;
  border-top: 1px solid var(--divider);
  &--alone {
    margin-top: 0;
    padding-top: 0;
    border-top: none;
  }
}
.miss-heading {
  font-size: 12px;
  font-weight: 600;
  color: var(--text);
  padding: 4px 2px 8px;
}
.miss-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 2px;
  border-bottom: 1px dashed var(--divider);
}
.method-chip {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--text-secondary);
  background-color: var(--hover);
  border-radius: 8px;
  padding: 2px 8px;
}
.cover-actions,
.cover-card-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}
.cover-card {
  flex: 1;
  min-height: 0;
  display: flex;
}
.cover-card {
  overflow: auto;
  display: flex;
}
.cover-card-body {
  margin: auto;
  display: grid;
  width: min(100%, 690px);
  grid-template-columns: minmax(150px, 1fr) minmax(180px, 1fr);
  gap: 28px;
  align-items: center;
  padding: 10px 0;
}
.cover-stage {
  width: 100%;
  aspect-ratio: 1;
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.28);
}
.cover-card-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}
.cover-card-copy .cover-name {
  max-width: 100%;
  font-size: clamp(19px, 2.4vw, 28px);
  font-weight: 650;
  white-space: normal;
  overflow-wrap: anywhere;
  line-height: 1.15;
}
.cover-card-copy .cover-sub {
  max-width: 100%;
}
.cover-card-actions {
  justify-content: flex-start;
  margin-top: 10px;
}
.cover-actions {
  border-top: 1px solid var(--divider);
  padding: 12px 0;
  align-items: center;
}
.cover-actions .back {
  margin-inline-end: auto;
}
.cover-action-anchor {
  display: inline-flex;
}
.busy-note {
  color: var(--text-weak);
  font-size: 12px;
}
@media (max-width: 560px) {
  .cover-card-body {
    grid-template-columns: 1fr;
    gap: 12px;
  }
  .cover-stage {
    max-width: 170px;
  }
  .cover-card-copy {
    gap: 4px;
  }
  .cover-actions {
    gap: 4px;
  }
}
.cover-empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-weak);
  font-size: 13px;
}
.mini-button {
  appearance: none;
  border: 1px solid var(--border);
  background-color: var(--bg);
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  border-radius: 4px;
  padding: 4px 10px;
  cursor: pointer;
  &:hover:not(:disabled) {
    color: #ffffff;
    border-color: var(--accent);
    background-color: var(--accent);
  }
  &:disabled {
    opacity: 0.45;
    cursor: default;
    pointer-events: none;
  }
  &.muted {
    color: var(--text-secondary);
  }
  &.accent {
    color: white;
    background: var(--accent);
    border-color: var(--accent);
  }
}
</style>
