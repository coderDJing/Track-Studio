<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import hotkeys from 'hotkeys-js'
import { t } from '@renderer/utils/translate'
import utils from '@renderer/utils/utils'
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
}>()

const emits = defineEmits<{
  (e: 'close'): void
  (e: 'apply', proposals: CollectionHealthCoverProposal[]): void
  (e: 'ignore', proposal: CollectionHealthCoverProposal): void
  (e: 'configure'): void
}>()

const scope = `collection_health_cover_${Math.random().toString(36).slice(2)}`
const checked = ref(new Set<string>())
const mode = ref<'table' | 'card'>('table')
const cardIndex = ref(0)

const rowKey = (proposal: CollectionHealthCoverProposal) =>
  `${proposal.listRoot}\u0000${proposal.filePath}`

const misses = computed(() => props.preview.misses || [])
const missKey = (miss: CollectionHealthCoverMiss) => `${miss.listRoot}\u0000${miss.filePath}`
const reasonLabel = (reason: CollectionHealthCoverMissReason) => {
  if (reason === 'wav') return t('collectionHealth.coverPreview.missWav')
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
  if (!proposal) return
  emitter.emit('waveform-preview:play', {
    filePath: proposal.absolutePath || proposal.filePath,
    startPercent: 0
  })
}

const stopPreview = () => {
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

onMounted(() => {
  utils.setHotkeysScpoe(scope)
  hotkeys('esc', scope, () => {
    if (mode.value === 'card') closeCard()
    else emits('close')
    return false
  })
  hotkeys('enter', scope, () => {
    if (mode.value === 'card' && currentCard.value) emits('apply', [currentCard.value])
    return false
  })
  hotkeys('right', scope, () => {
    if (mode.value !== 'card' || !cardItems.value.length) return false
    cardIndex.value = (cardIndex.value + 1) % cardItems.value.length
    return false
  })
  hotkeys('left', scope, () => {
    if (mode.value !== 'card' || !cardItems.value.length) return false
    cardIndex.value = (cardIndex.value - 1 + cardItems.value.length) % cardItems.value.length
    return false
  })
  hotkeys('i', scope, () => {
    if (mode.value === 'card' && currentCard.value) emits('ignore', currentCard.value)
    return false
  })
  hotkeys('space', scope, () => {
    if (mode.value === 'card') playProposal(currentCard.value)
    return false
  })
})

onUnmounted(() => {
  stopPreview()
  utils.delHotkeysScope(scope)
})
</script>

<template>
  <div class="cover-preview">
    <div class="cover-heading">
      <div class="cover-title">
        {{
          preview.proposals.length
            ? t('collectionHealth.coverPreview.title')
            : t('collectionHealth.noCover.noneTitle')
        }}
      </div>
      <div v-if="preview.proposals.length" class="cover-summary">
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
          @click="emits('configure')"
        >
          {{ t('collectionHealth.noCover.configureKey') }}
        </button>
      </div>
      <div class="cover-hint">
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
            <button type="button" class="mini-button" @click="emits('apply', [currentCard])">
              {{ t('collectionHealth.coverPreview.useThis') }}
            </button>
            <button type="button" class="mini-button" @click="playProposal(currentCard)">
              {{ t('collectionHealth.coverPreview.preview') }}
            </button>
            <button
              type="button"
              class="mini-button"
              @click="cardIndex = (cardIndex + 1) % cardItems.length"
            >
              {{ t('collectionHealth.coverPreview.skip') }}
            </button>
            <button type="button" class="mini-button muted" @click="emits('ignore', currentCard)">
              {{ t('collectionHealth.ignore') }}
            </button>
            <button type="button" class="mini-button muted" @click="closeCard">
              {{ t('collectionHealth.coverPreview.backToList') }}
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
        <label v-for="proposal in preview.proposals" :key="rowKey(proposal)" class="cover-row">
          <input
            type="checkbox"
            :checked="checked.has(rowKey(proposal))"
            @change="toggle(proposal)"
          />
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
            <span class="cover-sub">
              {{ proposal.artist || t('collectionHealth.unknownArtist') }}
              ·
              {{ proposal.releaseTitle || t('collectionHealth.coverPreview.releaseUnknown') }}
            </span>
          </span>
          <span class="method-chip">
            {{
              proposal.method === 'fingerprint'
                ? t('collectionHealth.coverPreview.fingerprint')
                : t('collectionHealth.coverPreview.search')
            }}
          </span>
        </label>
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
              <span v-if="miss.artist" class="cover-sub">{{ miss.artist }}</span>
            </span>
            <span class="method-chip">{{ reasonLabel(miss.reason) }}</span>
          </div>
        </div>
      </div>
    </OverlayScrollbarsComponent>

    <div class="cover-actions">
      <button type="button" class="mini-button muted" @click="emits('close')">
        {{ t('collectionHealth.coverPreview.back') }}
      </button>
      <button
        type="button"
        class="mini-button"
        :disabled="!unchecked.length || mode === 'card'"
        @click="openReview"
      >
        {{ t('collectionHealth.coverPreview.review') }}
      </button>
      <button
        type="button"
        class="mini-button accent"
        :disabled="!selected.length"
        @click="emits('apply', selected)"
      >
        {{ t('collectionHealth.coverPreview.apply', { count: selected.length }) }}
      </button>
    </div>
  </div>
</template>

<style scoped lang="scss">
.cover-preview {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
  gap: 8px;
}
.cover-heading {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cover-title {
  font-size: 13px;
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
.cover-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 2px;
  border-bottom: 1px dashed var(--divider);
  cursor: pointer;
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
  width: 48px;
  height: 48px;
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
.cover-card-body {
  display: flex;
  gap: 16px;
  width: 100%;
  min-height: 0;
}
.cover-stage {
  width: min(280px, 42%);
  aspect-ratio: 1;
  align-self: flex-start;
}
.cover-card-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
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
  }
  &.muted {
    color: var(--text-secondary);
  }
  &.accent {
    color: var(--accent);
    border-color: var(--accent);
  }
}
</style>
