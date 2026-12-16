<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import type {
  IMetadataAutoFillItemResult,
  ISongInfo,
  ITrackMetadataUpdatePayload
} from 'src/types/globals'
import {
  changedReviewFields,
  isEmptyTag,
  reviewFields,
  type MetadataVersionReview,
  type ReviewField
} from '@shared/metadataVersionReview'
import { t } from '@renderer/utils/translate'
import singleCheckbox from './singleCheckbox.vue'

const props = defineProps<{
  item: IMetadataAutoFillItemResult
  review: MetadataVersionReview
  position: number
  total: number
}>()
const emit = defineEmits<{
  back: []
  keep: []
  skip: []
  written: [song: ISongInfo]
}>()

const preview = ref(false)
const expanded = ref(false)
const busy = ref(false)
const error = ref('')
const errorMessage = useTemplateRef<HTMLElement>('errorMessage')
const scrollContainerRef = useTemplateRef<HTMLElement>('scrollContainerRef')
const actionsRef = useTemplateRef<HTMLElement>('actionsRef')
const togglePreview = (next: boolean) => {
  preview.value = next
  void nextTick(() => {
    actionsRef.value
      ?.querySelector<HTMLButtonElement>('button:enabled')
      ?.focus({ preventScroll: true })
  })
}
const changed = computed(() => changedReviewFields(props.review))
const selected = ref<ReviewField[]>(
  changed.value.filter((key) => isEmptyTag(props.review.local[key]))
)
function toggleField(key: ReviewField, checked: boolean) {
  if (checked) {
    if (!selected.value.includes(key)) selected.value = [...selected.value, key]
  } else {
    selected.value = selected.value.filter((item) => item !== key)
  }
}
const extraFields = computed(() =>
  reviewFields.filter(
    (key) =>
      key !== 'title' &&
      key !== 'artist' &&
      (!isEmptyTag(props.review.local[key]) || !isEmptyTag(props.review.candidate[key]))
  )
)
const sides = ['local', 'candidate'] as const
const label = (key: ReviewField) => t('metadata.' + (key === 'coverDataUrl' ? 'cover' : key))
const valueOf = (side: (typeof sides)[number], key: ReviewField) => props.review[side][key]
function titleParts(title: string, marker: string) {
  const start = title.toLowerCase().lastIndexOf(marker.toLowerCase())
  return start < 0
    ? [title, '', '']
    : [
        title.slice(0, start),
        title.slice(start, start + marker.length),
        title.slice(start + marker.length)
      ]
}
function duration(seconds?: number) {
  if (seconds == null || !Number.isFinite(seconds)) return '—'
  const n = Math.round(seconds)
  return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0')
}
const durationDelta = computed(() => {
  const { localDuration, candidateDuration } = props.review
  return localDuration != null && candidateDuration != null
    ? Math.abs(localDuration - candidateDuration)
    : 0
})
async function write() {
  if (busy.value || !selected.value.length) return
  scrollContainerRef.value?.focus({ preventScroll: true })
  busy.value = true
  error.value = ''
  const payload: ITrackMetadataUpdatePayload = {
    filePath: props.item.filePath,
    patchRevision: { ...props.review.revision },
    markAsAutoFilled: true
  }
  for (const key of selected.value) {
    Object.assign(payload, { [key]: props.review.candidate[key] })
  }
  try {
    const response = await window.electron.ipcRenderer.invoke('audio:metadata:update', payload)
    if (response?.success && response.songInfo) {
      emit('written', response.songInfo)
    } else if (response?.errorCode === 'METADATA_FILE_CHANGED') {
      error.value = t('metadata.review.stale')
    } else {
      error.value = t('metadata.saveFailed', {
        message: response?.errorDetail || response?.message || t('common.unknownError')
      })
    }
  } catch (reason) {
    error.value = t('metadata.saveFailed', {
      message: reason instanceof Error ? reason.message : String(reason)
    })
  } finally {
    busy.value = false
    if (error.value) {
      await nextTick()
      errorMessage.value?.scrollIntoView({ block: 'nearest' })
      if (
        typeof document !== 'undefined' &&
        (document.activeElement === document.body ||
          document.activeElement === scrollContainerRef.value)
      ) {
        actionsRef.value
          ?.querySelector<HTMLButtonElement>('button:enabled')
          ?.focus({ preventScroll: true })
      }
    }
  }
}

defineExpose({
  isBusy: () => busy.value
})
</script>

<template>
  <div class="review-body">
    <nav>
      <button class="button button--compact" :disabled="busy" @click="emit('back')">
        ‹ {{ t('metadata.review.back') }}
      </button>
      <span>{{ t('metadata.review.position', { current: position, total }) }}</span>
    </nav>
    <div
      ref="scrollContainerRef"
      class="review-scroll"
      tabindex="0"
      role="region"
      :aria-label="preview ? t('metadata.review.preview') : t('metadata.autoFillSummaryTitle')"
    >
      <h3>{{ item.displayName || item.filePath }}</h3>
      <p v-if="item.confidence" class="confidence-line">
        {{ t('metadata.autoFillConfidence', { percent: item.confidence.percent }) }}
        ·
        {{ t('metadata.autoFillSourceBadge.' + item.confidence.source) }}
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">{{ t('metadata.review.field') }}</th>
            <th scope="col">
              {{ t(preview ? 'metadata.review.before' : 'metadata.review.local') }}
            </th>
            <th scope="col">
              {{ t(preview ? 'metadata.review.after' : 'metadata.review.candidate') }}
            </th>
          </tr>
        </thead>
        <tbody v-if="!preview">
          <tr>
            <th scope="row">{{ label('title') }}</th>
            <td v-for="side in sides" :key="side">
              <template
                v-for="(part, i) in titleParts(
                  review[side === 'local' ? 'localTitle' : 'candidateTitle'],
                  review[side === 'local' ? 'localVersion' : 'candidateVersion']
                )"
                :key="i"
                ><mark v-if="i === 1">{{ part }}</mark
                ><template v-else>{{ part }}</template></template
              >
            </td>
          </tr>
          <tr>
            <th scope="row">{{ t('metadata.review.duration') }}</th>
            <td>{{ duration(review.localDuration) }}</td>
            <td>{{ duration(review.candidateDuration) }}</td>
          </tr>
          <tr>
            <th scope="row">{{ label('artist') }}</th>
            <td>{{ review.local.artist || '—' }}</td>
            <td>{{ review.candidate.artist || '—' }}</td>
          </tr>
        </tbody>
        <tbody v-if="preview || expanded">
          <tr v-for="key in preview ? changed : extraFields" :key="key">
            <th scope="row">
              <singleCheckbox
                v-if="preview"
                size="compact"
                :model-value="selected.includes(key)"
                :disabled="busy"
                @change="toggleField(key, $event)"
                >{{ label(key) }}</singleCheckbox
              ><template v-else>{{ label(key) }}</template>
            </th>
            <td v-for="side in sides" :key="side">
              <img
                v-if="key === 'coverDataUrl' && review[side].coverDataUrl"
                :src="review[side].coverDataUrl!"
                :alt="label(key)"
              />
              <template v-else-if="key === 'title' && review[side].title">
                <template
                  v-for="(part, index) in titleParts(
                    review[side].title!,
                    side === 'local' ? review.localVersion : review.candidateVersion
                  )"
                  :key="index"
                  ><mark v-if="index === 1 && part">{{ part }}</mark
                  ><template v-else>{{ part }}</template></template
                >
              </template>
              <template v-else>{{ valueOf(side, key) ?? t('metadata.review.empty') }}</template>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-if="!preview" class="table-footer">
        <span v-if="durationDelta">{{
          t('metadata.review.delta', { time: duration(durationDelta) })
        }}</span>
        <button
          v-if="extraFields.length"
          type="button"
          :aria-expanded="expanded"
          class="button button--compact"
          @click="expanded = !expanded"
        >
          {{ t(expanded ? 'metadata.review.collapse' : 'metadata.review.expand') }}
        </button>
      </div>
      <p v-if="error" ref="errorMessage" class="selectable" role="alert">{{ error }}</p>
    </div>
  </div>
  <div ref="actionsRef" class="dialog-footer actions">
    <template v-if="preview">
      <button type="button" class="button" :disabled="busy" @click="togglePreview(false)">
        {{ t('metadata.review.compare') }}
      </button>
      <button
        type="button"
        class="button button--primary"
        :disabled="busy || !selected.length"
        @click="write"
      >
        {{ busy ? t('metadata.saving') : t('metadata.review.write', { count: selected.length }) }}
      </button>
    </template>
    <template v-else>
      <button type="button" class="button" @click="emit('skip')">
        {{ t('metadata.review.defer') }}
      </button>
      <button type="button" class="button button--primary" @click="emit('keep')">
        {{ t('metadata.review.keep') }}
      </button>
      <button type="button" class="button" :disabled="!changed.length" @click="togglePreview(true)">
        {{ t('metadata.review.adopt') }}
      </button>
    </template>
  </div>
</template>

<style scoped lang="scss">
.review-body {
  flex: 1;
  min-height: 0;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: var(--text);
}
nav,
.table-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--text-secondary);
}
h3 {
  margin: 0 0 8px;
  font-size: 16px;
  overflow-wrap: anywhere;
  user-select: text;
}
.confidence-line {
  margin: 0 0 12px;
  font-size: 12px;
  color: var(--text-secondary);
}
.review-scroll {
  overflow: auto;
  min-height: 0;
}
table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 13px;
  line-height: 1.5;
}
th,
td {
  border-bottom: 1px solid var(--border);
  padding: 9px;
  text-align: start;
  overflow-wrap: anywhere;
  vertical-align: top;
}
thead th {
  position: sticky;
  top: 0;
  background: var(--bg-elev);
}
th:first-child {
  width: 23%;
}
thead {
  background: var(--bg-elev);
}
tbody th {
  font-weight: 500;
  color: var(--text-secondary);
}
td {
  user-select: text;
}
mark {
  font-weight: 700;
  color: var(--warning-text);
  background: color-mix(in srgb, var(--warning-text) 13%, transparent);
  border-radius: 2px;
}
.table-footer {
  padding: 10px 0;
}
tbody th :deep(.text) {
  color: inherit;
}
img {
  width: 64px;
  max-width: 100%;
  height: auto;
}
[role='alert'] {
  color: var(--warning-text);
  overflow-wrap: anywhere;
  user-select: text;
}
.review-scroll:focus-visible,
.button:focus-visible,
input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.actions {
  flex-wrap: wrap;
}
</style>
