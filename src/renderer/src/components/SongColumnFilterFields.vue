<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import { t } from '@renderer/utils/translate'
import { qualityConditionLabel, qualityConditions } from '@renderer/utils/songAudioQuality'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import TagFilterPicker from './TagFilterPicker.vue'
import { parseTagFilter } from '@renderer/utils/tagFilter'
import DateTimePicker from '@renderer/components/DateTimePicker.vue'
import { normalizeFilterDate, resolveFilterDateBounds } from '@shared/songAddedAt'
import {
  TRACK_COLOR_DEFINITIONS,
  parseTrackColorFilter,
  serializeTrackColorFilter,
  type TrackColorId
} from '@shared/trackAttributes'
import type {
  ColumnFilterFieldsProps,
  ColumnFilterPayload
} from '@renderer/utils/songColumnFilterEdit'

type ColumnFieldPayload = Exclude<ColumnFilterPayload, { type: 'keys' }>
type Op = NonNullable<ColumnFilterFieldsProps['initOp']>
type DateMode = 'relative-7' | 'relative-30' | 'relative-custom' | 'absolute'

const props = defineProps<ColumnFilterFieldsProps & { live?: boolean }>()
const emit = defineEmits<{ submit: []; change: [payload: ColumnFieldPayload] }>()
const root = useTemplateRef<HTMLElement>('root')
const includeKeywordInputRef = useTemplateRef<HTMLInputElement>('includeKeywordInputRef')

function resolveInitialText() {
  if (props.initNegated) return props.initText || props.initExcludeText || ''
  if (!props.initText && props.initExcludeText) return props.initExcludeText
  return props.initText || ''
}

function resolveInitialMatchMode(): 'match' | 'exclude' {
  if (props.initNegated) return 'exclude'
  if (!props.initText && props.initExcludeText) return 'exclude'
  return 'match'
}

function resolveInitialDateMode(): DateMode {
  const days = props.initRelativeDays
  if (typeof days === 'number' && days > 0) {
    if (days === 7) return 'relative-7'
    if (days === 30) return 'relative-30'
    return 'relative-custom'
  }
  return 'absolute'
}

const text = ref(resolveInitialText())
const op = ref<Op>(props.initOp || 'gte')
const initialDuration = () =>
  props.initDuration || (props.live || props.initOp === 'between' ? '' : '00:00')
const duration = ref(initialDuration())
const durationTo = ref(props.initDurationTo || '')
const numberValue = ref(props.initNumber || '')
const numberValueTo = ref(props.initNumberTo || '')
const dateValue = ref(props.initDate || '')
const dateValueTo = ref(props.initDateTo || '')
const curatedOnly = ref(props.initCuratedOnly || false)
const matchMode = ref<'match' | 'exclude'>(resolveInitialMatchMode())
const negated = computed({
  get: () => matchMode.value === 'exclude',
  set: (value: boolean) => {
    matchMode.value = value ? 'exclude' : 'match'
  }
})
const dateMode = ref<DateMode>(resolveInitialDateMode())
const customRelativeDays = ref(
  dateMode.value === 'relative-custom' && props.initRelativeDays
    ? String(Math.floor(props.initRelativeDays))
    : ''
)

const relativeDays = computed(() => {
  if (dateMode.value === 'relative-7') return 7
  if (dateMode.value === 'relative-30') return 30
  if (dateMode.value === 'relative-custom') {
    const parsed = Number(String(customRelativeDays.value || '').replace(/\D/g, ''))
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
  }
  return null
})

const polarityLabels = computed(() => {
  if (props.type === 'quality') {
    return { match: t('filters.polarityFits'), exclude: t('collectionHealth.quality.exclude') }
  }
  if (props.type === 'noCues') {
    return {
      match: t('savedFilters.noCues'),
      exclude: t('savedFilters.hasCues')
    }
  }
  if (props.type === 'text') {
    return {
      match: t('filters.polarityContains'),
      exclude: t('filters.polarityDoesNotContain')
    }
  }
  if (props.type === 'tags') {
    return {
      match: t('filters.polarityHas'),
      exclude: t('filters.polarityDoesNotHave')
    }
  }
  if (props.type === 'color') {
    return {
      match: t('filters.polarityColorIs'),
      exclude: t('filters.polarityColorIsNot')
    }
  }
  if (props.type === 'date') {
    return {
      match: t('filters.polarityIsPeriod'),
      exclude: t('filters.polarityIsNotPeriod')
    }
  }
  return {
    match: t('filters.polarityFits'),
    exclude: t('filters.polarityNotInRange')
  }
})

let selfLiveEmit = false

watch(
  () => [
    props.initText,
    props.initExcludeText,
    props.initOp,
    props.initDuration,
    props.initDurationTo,
    props.initNumber,
    props.initNumberTo,
    props.initDate,
    props.initDateTo,
    props.initRelativeDays,
    props.initNegated,
    props.initCuratedOnly,
    props.type
  ],
  (next, prev) => {
    const typeChanged = prev && next[next.length - 1] !== prev[prev.length - 1]
    if (props.live && selfLiveEmit && !typeChanged) {
      selfLiveEmit = false
      return
    }
    selfLiveEmit = false
    text.value = resolveInitialText()
    op.value = props.initOp || 'gte'
    duration.value = initialDuration()
    durationTo.value = props.initDurationTo || ''
    numberValue.value = props.initNumber || ''
    numberValueTo.value = props.initNumberTo || ''
    dateValue.value = props.initDate || ''
    dateValueTo.value = props.initDateTo || ''
    curatedOnly.value = props.initCuratedOnly || false
    matchMode.value = resolveInitialMatchMode()
    dateMode.value = resolveInitialDateMode()
    customRelativeDays.value =
      dateMode.value === 'relative-custom' && props.initRelativeDays
        ? String(Math.floor(props.initRelativeDays))
        : ''
  }
)

function setDateMode(mode: DateMode) {
  dateMode.value = mode
  if (mode === 'relative-7' || mode === 'relative-30') {
    customRelativeDays.value = ''
    dateValue.value = ''
    dateValueTo.value = ''
    op.value = 'gte'
  } else if (mode === 'relative-custom') {
    dateValue.value = ''
    dateValueTo.value = ''
    op.value = 'gte'
  }
}

function normalizeMmSs(input: string): string {
  if (!input) return '00:00'
  const parts = String(input).split(':')
  let m = 0
  let s = 0
  if (parts.length >= 1) m = Number((parts[0] || '').replace(/\D/g, '')) || 0
  if (parts.length >= 2) s = Number((parts[1] || '').replace(/\D/g, '')) || 0
  if (s > 59) s = 59
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return `${mm}:${ss}`
}

function normalizeNumberInput(input: string): string {
  const raw = String(input || '').trim()
  if (!raw) return ''
  const cleaned = raw.replace(/[^0-9.]/g, '')
  if (!cleaned) return ''
  const parts = cleaned.split('.')
  return parts.length > 1 ? `${parts[0]}.${parts.slice(1).join('')}` : parts[0]
}

function durationToSeconds(mmss: string): number {
  const normalized = normalizeMmSs(mmss)
  const parts = normalized.split(':')
  return Number(parts[0]) * 60 + Number(parts[1])
}

function orderDurationRange(
  fromValue: string,
  toValue: string
): { from: string; to: string } | undefined {
  if (!String(toValue || '').trim()) return undefined
  const from = normalizeMmSs(fromValue)
  const to = normalizeMmSs(toValue)
  if (durationToSeconds(from) <= durationToSeconds(to)) return { from, to }
  return { from: to, to: from }
}

function orderNumberRange(
  fromValue: string,
  toValue: string
): { from: string; to: string } | undefined {
  const from = normalizeNumberInput(fromValue)
  const to = normalizeNumberInput(toValue)
  if (!from || !to) return undefined
  if (Number(from) <= Number(to)) return { from, to }
  return { from: to, to: from }
}

function resolveDurationBounds(fromValue: string, toValue: string): { from: string; to: string } {
  const from = String(fromValue || '').trim() ? normalizeMmSs(fromValue) : ''
  const to = String(toValue || '').trim() ? normalizeMmSs(toValue) : ''
  if (from && to) {
    const ordered = orderDurationRange(from, to)
    return ordered || { from, to }
  }
  return { from, to }
}

function resolveNumberBounds(fromValue: string, toValue: string): { from: string; to: string } {
  const from = normalizeNumberInput(fromValue)
  const to = normalizeNumberInput(toValue)
  if (from && to) {
    const ordered = orderNumberRange(from, to)
    return ordered || { from, to }
  }
  return { from, to }
}

const ratingOptions = [0, 1, 2, 3, 4, 5] as const
const selectedColorIds = computed(() => parseTrackColorFilter(text.value))
const selectedColorSet = computed(() => new Set<number>(selectedColorIds.value))

function toggleColorFilterId(id: TrackColorId) {
  const next = new Set<TrackColorId>(selectedColorIds.value)
  if (next.has(id)) {
    next.delete(id)
  } else {
    next.add(id)
  }
  text.value = serializeTrackColorFilter([...next])
}

function selectRatingValue(target: 'from' | 'to', rating: number) {
  const str = String(rating)
  if (target === 'from') {
    numberValue.value = numberValue.value === str ? '' : str
  } else {
    numberValueTo.value = numberValueTo.value === str ? '' : str
  }
}

function formatRatingChipLabel(rating: number): string {
  return rating === 0 ? t('trackAttributes.unrated') : `${'★'.repeat(rating)}`
}

function getPayload(): ColumnFieldPayload {
  const dateBounds =
    props.type === 'date' && dateMode.value === 'absolute' && op.value === 'between'
      ? resolveFilterDateBounds(dateValue.value, dateValueTo.value)
      : undefined
  const durationBounds =
    props.type === 'duration' && op.value === 'between'
      ? resolveDurationBounds(duration.value, durationTo.value)
      : undefined
  const numberBounds =
    (props.type === 'bpm' || props.type === 'number' || props.type === 'rating') &&
    op.value === 'between'
      ? resolveNumberBounds(numberValue.value, numberValueTo.value)
      : undefined
  const withNegation = <T extends object>(payload: T) =>
    ({ ...payload, negated: negated.value || undefined }) as T & { negated?: boolean }
  if (props.type === 'quality') return withNegation({ type: 'quality', value: text.value })
  if (props.type === 'noCues') return withNegation({ type: 'noCues' })
  if (props.type === 'tags') return withNegation({ type: 'tags', tags: parseTagFilter(text.value) })
  if (props.type === 'color') {
    return withNegation({
      type: 'color',
      colors: selectedColorIds.value
    })
  }
  if (props.type === 'text') {
    return withNegation({
      type: 'text',
      text: text.value.trim(),
      excludeText: '',
      curatedOnly: curatedOnly.value
    })
  }
  if (props.type === 'duration') {
    return op.value === 'between'
      ? withNegation({
          type: 'duration',
          op: 'between',
          duration: durationBounds?.from || '',
          durationTo: durationBounds?.to || ''
        })
      : withNegation({
          type: 'duration',
          op: op.value,
          duration: props.live && !duration.value.trim() ? '' : normalizeMmSs(duration.value),
          durationTo: ''
        })
  }
  if (props.type === 'date') {
    const days = relativeDays.value
    if (days) {
      return withNegation({
        type: 'date',
        op: 'gte',
        date: '',
        dateTo: '',
        relativeDays: days
      })
    }
    return op.value === 'between'
      ? withNegation({
          type: 'date',
          op: 'between',
          date: dateBounds?.from || '',
          dateTo: dateBounds?.to || ''
        })
      : withNegation({
          type: 'date',
          op: op.value,
          date: normalizeFilterDate(dateValue.value) || '',
          dateTo: ''
        })
  }
  return op.value === 'between'
    ? withNegation({
        type: props.type,
        op: 'between',
        value: numberBounds?.from || '',
        valueTo: numberBounds?.to || ''
      })
    : withNegation({
        type: props.type,
        op: op.value,
        value: normalizeNumberInput(numberValue.value),
        valueTo: ''
      })
}

const radioName = uuidV4()
const operators = {
  gte: 'filters.greaterOrEqual',
  lte: 'filters.lessOrEqual',
  eq: 'filters.equals',
  between: 'filters.between'
} as const
const rangeMode = computed(() => op.value === 'between')
const handleConfirm = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  event.preventDefault()
  if (!props.live) emit('submit')
}

watch(
  () => (props.live ? getPayload() : undefined),
  (payload) => {
    if (!payload) return
    selfLiveEmit = true
    emit('change', payload)
    void nextTick(() => {
      selfLiveEmit = false
    })
  },
  { flush: 'sync' }
)
const getInitialFocusTarget = (): HTMLElement | null => {
  if (includeKeywordInputRef.value) return includeKeywordInputRef.value
  return (
    root.value?.querySelector<HTMLElement>('input:not([type="radio"]):not(:disabled)') ??
    root.value?.querySelector<HTMLElement>('[role="combobox"]:not([aria-disabled="true"])') ??
    root.value?.querySelector<HTMLElement>('button:not(:disabled)') ??
    null
  )
}
defineExpose({
  rangeMode,
  getPayload,
  getSearchInput: () => includeKeywordInputRef.value,
  getInitialFocusTarget
})
</script>

<template>
  <div ref="root">
    <div class="polarity" role="group" :aria-label="polarityLabels.match">
      <button
        type="button"
        class="tag"
        :aria-pressed="matchMode === 'match'"
        @keydown.enter.stop
        @click="matchMode = 'match'"
      >
        {{ polarityLabels.match }}
      </button>
      <button
        type="button"
        class="tag"
        :aria-pressed="matchMode === 'exclude'"
        @keydown.enter.stop
        @click="matchMode = 'exclude'"
      >
        {{ polarityLabels.exclude }}
      </button>
    </div>
    <div
      v-if="
        props.type !== 'noCues' &&
        props.type !== 'text' &&
        props.type !== 'tags' &&
        props.type !== 'quality' &&
        props.type !== 'color' &&
        !(props.type === 'date' && dateMode !== 'absolute')
      "
      class="radio-group"
    >
      <label v-for="(label, value) in operators" :key="value" class="radio">
        <input v-model="op" type="radio" :name="radioName" :value="value" />
        <span class="dot"></span>{{ t(label) }}
      </label>
    </div>
    <TagFilterPicker
      v-if="props.type === 'tags'"
      :selected="parseTagFilter(text)"
      :negated="negated"
      @change="(tags) => (text = JSON.stringify(tags))"
    />
    <div v-else-if="props.type === 'quality'" class="quality-filter-grid" role="group">
      <button
        v-for="value in qualityConditions"
        :key="value"
        type="button"
        class="tag"
        :aria-pressed="text === value"
        @keydown.enter.stop
        @click="text = text === value ? '' : value"
      >
        {{ qualityConditionLabel(value) }}
      </button>
    </div>
    <div v-else-if="props.type === 'color'" class="color-filter-grid" role="group">
      <button
        v-for="def in TRACK_COLOR_DEFINITIONS"
        :key="def.id"
        type="button"
        class="tag color-filter-chip"
        :aria-pressed="selectedColorSet.has(def.id)"
        @keydown.enter.stop
        @click="toggleColorFilterId(def.id)"
      >
        <span
          class="color-filter-swatch"
          :style="{ backgroundColor: `var(${def.cssVar})` }"
          aria-hidden="true"
        />
        <span>{{ t(def.i18nKey) }}</span>
      </button>
      <button
        type="button"
        class="tag color-filter-chip"
        :aria-pressed="selectedColorSet.has(0)"
        @keydown.enter.stop
        @click="toggleColorFilterId(0)"
      >
        <span class="color-filter-swatch color-filter-swatch--none" aria-hidden="true" />
        <span>{{ t('trackAttributes.colors.none') }}</span>
      </button>
    </div>
    <template v-else-if="props.type === 'rating'">
      <div v-if="op === 'between'" class="filter-range">
        <div class="filter-field">
          <span class="filter-label">{{ t('filters.rangeFrom') }}</span>
          <div class="rating-filter-row" role="group">
            <button
              v-for="r in ratingOptions"
              :key="`from-${r}`"
              type="button"
              class="tag rating-filter-chip"
              :class="{ 'is-star': r > 0 }"
              :aria-pressed="numberValue === String(r)"
              @keydown.enter.stop
              @click="selectRatingValue('from', r)"
            >
              {{ formatRatingChipLabel(r) }}
            </button>
          </div>
        </div>
        <div class="filter-field">
          <span class="filter-label">{{ t('filters.rangeTo') }}</span>
          <div class="rating-filter-row" role="group">
            <button
              v-for="r in ratingOptions"
              :key="`to-${r}`"
              type="button"
              class="tag rating-filter-chip"
              :class="{ 'is-star': r > 0 }"
              :aria-pressed="numberValueTo === String(r)"
              @keydown.enter.stop
              @click="selectRatingValue('to', r)"
            >
              {{ formatRatingChipLabel(r) }}
            </button>
          </div>
        </div>
      </div>
      <div v-else class="rating-filter-row" role="group">
        <button
          v-for="r in ratingOptions"
          :key="`single-${r}`"
          type="button"
          class="tag rating-filter-chip"
          :class="{ 'is-star': r > 0 }"
          :aria-pressed="numberValue === String(r)"
          @keydown.enter.stop
          @click="selectRatingValue('from', r)"
        >
          {{ formatRatingChipLabel(r) }}
        </button>
      </div>
    </template>
    <template v-else-if="props.type === 'text'">
      <label class="filter-field">
        <span class="filter-label">{{ t('filters.includeKeyword') }}</span>
        <input
          ref="includeKeywordInputRef"
          v-model="text"
          class="filter-input"
          type="text"
          :placeholder="t('filters.keywordPlaceholder')"
          style="width: 100%"
          @keydown.enter.stop="handleConfirm"
        />
      </label>
      <div
        v-if="showCuratedOnly"
        style="margin-top: 10px; display: inline-flex; align-items: center; gap: 4px"
      >
        <singleCheckbox v-model="curatedOnly" class="checkbox-text">
          {{ t('filters.onlyCuratedArtists') }}
        </singleCheckbox>
      </div>
    </template>
    <template v-else-if="props.type === 'duration'">
      <div v-if="op === 'between'" class="filter-range">
        <label class="filter-field">
          <span class="filter-label">{{ t('filters.rangeFrom') }}</span>
          <input
            v-model="duration"
            class="filter-input"
            type="text"
            :placeholder="t('filters.durationPlaceholder')"
            @blur="duration = duration.trim() ? normalizeMmSs(duration) : ''"
            @keydown.enter.stop="handleConfirm"
          />
        </label>
        <label class="filter-field">
          <span class="filter-label">{{ t('filters.rangeTo') }}</span>
          <input
            v-model="durationTo"
            class="filter-input"
            type="text"
            :placeholder="t('filters.durationPlaceholder')"
            @blur="durationTo = durationTo.trim() ? normalizeMmSs(durationTo) : ''"
            @keydown.enter.stop="handleConfirm"
          />
        </label>
      </div>
      <template v-else>
        <input
          v-model="duration"
          class="filter-input"
          type="text"
          :placeholder="t('filters.durationPlaceholder')"
          style="width: 100%"
          @blur="duration = live && !duration.trim() ? '' : normalizeMmSs(duration)"
          @keydown.enter.stop="handleConfirm"
        />
        <div style="margin-top: 8px; display: flex; gap: 8px">
          <button type="button" class="tag" @keydown.enter.stop @click="duration = '01:30'">
            01:30
          </button>
          <button type="button" class="tag" @keydown.enter.stop @click="duration = '03:00'">
            03:00
          </button>
          <button type="button" class="tag" @keydown.enter.stop @click="duration = '05:00'">
            05:00
          </button>
        </div>
      </template>
    </template>
    <template v-else-if="props.type === 'date'">
      <div class="date-relative">
        <button
          type="button"
          class="tag"
          :aria-pressed="dateMode === 'relative-7'"
          @keydown.enter.stop
          @click="setDateMode('relative-7')"
        >
          {{ t('filters.last7Days') }}
        </button>
        <button
          type="button"
          class="tag"
          :aria-pressed="dateMode === 'relative-30'"
          @keydown.enter.stop
          @click="setDateMode('relative-30')"
        >
          {{ t('filters.last30Days') }}
        </button>
        <button
          type="button"
          class="tag"
          :aria-pressed="dateMode === 'relative-custom'"
          @keydown.enter.stop
          @click="setDateMode('relative-custom')"
        >
          {{ t('filters.customRelativeDays') }}
        </button>
        <button
          type="button"
          class="tag"
          :aria-pressed="dateMode === 'absolute'"
          @keydown.enter.stop
          @click="setDateMode('absolute')"
        >
          {{ t('filters.absoluteDate') }}
        </button>
      </div>
      <label
        v-if="dateMode === 'relative-custom'"
        class="filter-field custom-days"
        style="margin-top: 10px"
      >
        <span class="filter-label">{{ t('filters.customRelativeDaysLabel') }}</span>
        <div class="custom-days__row">
          <input
            v-model="customRelativeDays"
            class="filter-input"
            type="text"
            inputmode="numeric"
            :placeholder="t('filters.customRelativeDaysPlaceholder')"
            @keydown.enter.stop="handleConfirm"
          />
          <span class="custom-days__unit">{{ t('filters.customRelativeDaysUnit') }}</span>
        </div>
      </label>
      <template v-else-if="dateMode === 'absolute'">
        <div v-if="op === 'between'" class="filter-range">
          <div class="filter-field">
            <div class="filter-label">{{ t('filters.rangeFrom') }}</div>
            <DateTimePicker v-model="dateValue" clearable />
          </div>
          <div class="filter-field">
            <div class="filter-label">{{ t('filters.rangeTo') }}</div>
            <DateTimePicker v-model="dateValueTo" clearable />
          </div>
        </div>
        <DateTimePicker v-else v-model="dateValue" clearable />
      </template>
    </template>
    <template v-else-if="props.type === 'number' || props.type === 'bpm'">
      <div v-if="op === 'between'" class="filter-range">
        <label class="filter-field">
          <span class="filter-label">{{ t('filters.rangeFrom') }}</span>
          <input
            v-model="numberValue"
            class="filter-input"
            type="text"
            inputmode="decimal"
            :placeholder="props.numberPlaceholder || t('filters.numberPlaceholder')"
            @blur="numberValue = normalizeNumberInput(numberValue)"
            @keydown.enter.stop="handleConfirm"
          />
        </label>
        <label class="filter-field">
          <span class="filter-label">{{ t('filters.rangeTo') }}</span>
          <input
            v-model="numberValueTo"
            class="filter-input"
            type="text"
            inputmode="decimal"
            :placeholder="props.numberPlaceholder || t('filters.numberPlaceholder')"
            @blur="numberValueTo = normalizeNumberInput(numberValueTo)"
            @keydown.enter.stop="handleConfirm"
          />
        </label>
      </div>
      <input
        v-else
        v-model="numberValue"
        class="filter-input"
        type="text"
        inputmode="decimal"
        :placeholder="props.numberPlaceholder || t('filters.numberPlaceholder')"
        style="width: 100%"
        @blur="numberValue = normalizeNumberInput(numberValue)"
        @keydown.enter.stop="handleConfirm"
      />
    </template>
  </div>
</template>

<style lang="scss" scoped>
.filter-input {
  height: 26px;
  border-radius: 3px;
  border: 1px solid var(--vscode-input-border, var(--border));
  background: var(--vscode-input-bg, var(--bg-elev));
  color: var(--text);
  font-family: inherit;
  font-size: 13px;
  padding: 0 8px;
  box-sizing: border-box;
  outline: none;

  &::placeholder {
    color: var(--text-weak);
  }
  &:focus {
    border-color: var(--accent);
  }
}

.filter-field {
  display: flex;
  flex-direction: column;
  gap: 6px;

  .filter-input {
    width: 100%;
  }
}
.filter-label {
  font-size: 12px;
  color: var(--text-weak);
}
.filter-range {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.checkbox-text {
  font-size: 13px;
  color: var(--text);
  user-select: none;
}
.radio-group {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 16px;
  margin-bottom: 10px;
  color: var(--text);
}
.radio {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  cursor: pointer;
  user-select: none;
}
.radio input[type='radio'] {
  appearance: none;
  -webkit-appearance: none;
  width: 0;
  height: 0;
  position: absolute;
}
.radio .dot {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 1px solid var(--border);
  background: transparent;
  position: relative;
  transition: all 0.15s ease;
}
.radio .dot::after {
  content: '';
  position: absolute;
  inset: 4px;
  border-radius: 50%;
  background: var(--accent);
  opacity: 0;
  transition: opacity 0.12s ease;
}
.radio input[type='radio']:checked + .dot::after {
  opacity: 1;
}
.radio input:focus-visible + .dot,
.tag:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.radio:hover .dot {
  border-color: var(--text-weak);
  background: rgba(0, 0, 0, 0.02);
}
.tag {
  font: inherit;
  font-size: 12px;
  box-sizing: border-box;
  height: 24px;
  line-height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  border-radius: 4px;
  cursor: pointer;

  &:hover {
    background: var(--hover);
  }

  &[aria-pressed='true'] {
    border-color: var(--accent);
    color: var(--accent-text);
    background: color-mix(in srgb, var(--accent) 12%, var(--bg-elev));
  }
}
.polarity,
.date-relative {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 10px;
}
.custom-days__row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.custom-days__row .filter-input {
  width: 96px;
  flex: 0 0 auto;
}
.custom-days__unit {
  color: var(--text-weak);
  font-size: 13px;
}
.quality-filter-grid,
.color-filter-grid,
.rating-filter-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.color-filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.color-filter-swatch {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex: 0 0 10px;
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.18);
}
.color-filter-swatch--none {
  background: transparent;
  box-shadow: inset 0 0 0 1.5px var(--text-weak);
}
.rating-filter-chip.is-star {
  color: var(--track-star-color);
  letter-spacing: 0.5px;
}
.rating-filter-chip.is-star[aria-pressed='true'] {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-elev));
  color: var(--track-star-color);
}
</style>
