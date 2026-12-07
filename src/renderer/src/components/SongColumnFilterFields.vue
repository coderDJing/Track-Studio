<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef, watch } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import { t } from '@renderer/utils/translate'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import TagFilterPicker from './TagFilterPicker.vue'
import { parseTagFilter } from '@renderer/utils/tagFilter'
import DateTimePicker from '@renderer/components/DateTimePicker.vue'
import { normalizeFilterDate, resolveFilterDateBounds } from '@shared/songAddedAt'
import type {
  ColumnFilterFieldsProps,
  ColumnFilterPayload
} from '@renderer/utils/songColumnFilterEdit'

type ColumnFieldPayload = Exclude<ColumnFilterPayload, { type: 'keys' }>
type Op = NonNullable<ColumnFilterFieldsProps['initOp']>
const props = defineProps<ColumnFilterFieldsProps & { live?: boolean }>()
const emit = defineEmits<{ submit: []; change: [payload: ColumnFieldPayload] }>()
const root = useTemplateRef<HTMLElement>('root')
const includeKeywordInputRef = useTemplateRef<HTMLInputElement>('includeKeywordInputRef')

const text = ref(props.initText || '')
const excludeText = ref(props.initExcludeText || '')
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
const matchMode = ref<'match' | 'exclude'>(props.initNegated ? 'exclude' : 'match')
const negated = computed({
  get: () => matchMode.value === 'exclude',
  set: (value: boolean) => {
    matchMode.value = value ? 'exclude' : 'match'
  }
})
const relativeDays = ref<number | null>(
  typeof props.initRelativeDays === 'number' && props.initRelativeDays > 0
    ? Math.floor(props.initRelativeDays)
    : null
)
const customRelativeDays = ref(
  relativeDays.value && relativeDays.value !== 7 && relativeDays.value !== 30
    ? String(relativeDays.value)
    : ''
)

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
  () => {
    text.value = props.initText || ''
    excludeText.value = props.initExcludeText || ''
    op.value = props.initOp || 'gte'
    duration.value = initialDuration()
    durationTo.value = props.initDurationTo || ''
    numberValue.value = props.initNumber || ''
    numberValueTo.value = props.initNumberTo || ''
    dateValue.value = props.initDate || ''
    dateValueTo.value = props.initDateTo || ''
    curatedOnly.value = props.initCuratedOnly || false
    matchMode.value = props.initNegated ? 'exclude' : 'match'
    relativeDays.value =
      typeof props.initRelativeDays === 'number' && props.initRelativeDays > 0
        ? Math.floor(props.initRelativeDays)
        : null
    customRelativeDays.value =
      relativeDays.value && relativeDays.value !== 7 && relativeDays.value !== 30
        ? String(relativeDays.value)
        : ''
  }
)

function setRelativeDays(days: number | null) {
  relativeDays.value = days && days > 0 ? Math.floor(days) : null
  if (relativeDays.value === 7 || relativeDays.value === 30 || !relativeDays.value) {
    customRelativeDays.value = ''
  }
  if (relativeDays.value) {
    dateValue.value = ''
    dateValueTo.value = ''
    op.value = 'gte'
  }
}

function applyCustomRelativeDays() {
  const parsed = Number(String(customRelativeDays.value || '').replace(/\D/g, ''))
  if (Number.isFinite(parsed) && parsed > 0) setRelativeDays(parsed)
  else setRelativeDays(null)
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

function getPayload(): ColumnFieldPayload {
  const dateBounds =
    props.type === 'date' && !relativeDays.value && op.value === 'between'
      ? resolveFilterDateBounds(dateValue.value, dateValueTo.value)
      : undefined
  const durationBounds =
    props.type === 'duration' && op.value === 'between'
      ? resolveDurationBounds(duration.value, durationTo.value)
      : undefined
  const numberBounds =
    (props.type === 'bpm' || props.type === 'number') && op.value === 'between'
      ? resolveNumberBounds(numberValue.value, numberValueTo.value)
      : undefined
  const withNegation = <T extends object>(payload: T) =>
    ({ ...payload, negated: negated.value || undefined }) as T & { negated?: boolean }
  if (props.type === 'tags') return withNegation({ type: 'tags', tags: parseTagFilter(text.value) })
  if (props.type === 'text') {
    return withNegation({
      type: 'text',
      text: text.value.trim(),
      excludeText: excludeText.value.trim(),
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
    if (relativeDays.value) {
      return withNegation({
        type: 'date',
        op: 'gte',
        date: '',
        dateTo: '',
        relativeDays: relativeDays.value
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

function confirmCustomRelativeDays(event: KeyboardEvent) {
  applyCustomRelativeDays()
  handleConfirm(event)
}

watch(
  () => (props.live ? getPayload() : undefined),
  (payload) => {
    if (payload) emit('change', payload)
  },
  { flush: 'sync' }
)
onMounted(() => {
  if (props.live)
    root.value?.querySelector<HTMLElement>('input:not([type="radio"]), [role="combobox"]')?.focus()
})
defineExpose({ rangeMode, getPayload, getSearchInput: () => includeKeywordInputRef.value })
</script>

<template>
  <div ref="root">
    <div class="radio-group match-mode">
      <label class="radio">
        <input v-model="matchMode" type="radio" :name="radioName + '-match'" value="match" />
        <span class="dot"></span>{{ t('filters.matchCondition') }}
      </label>
      <label class="radio">
        <input v-model="matchMode" type="radio" :name="radioName + '-match'" value="exclude" />
        <span class="dot"></span>{{ t('filters.excludeCondition') }}
      </label>
    </div>
    <div
      v-if="
        props.type !== 'text' && props.type !== 'tags' && !(props.type === 'date' && relativeDays)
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
      @change="(tags) => (text = JSON.stringify(tags))"
    />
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
      <label class="filter-field" style="margin-top: 10px">
        <span class="filter-label">{{ t('filters.excludeKeyword') }}</span>
        <input
          v-model="excludeText"
          class="filter-input"
          type="text"
          :placeholder="t('filters.excludeKeywordPlaceholder')"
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
          :aria-pressed="relativeDays === 7"
          @keydown.enter.stop
          @click="setRelativeDays(7)"
        >
          {{ t('filters.last7Days') }}
        </button>
        <button
          type="button"
          class="tag"
          :aria-pressed="relativeDays === 30"
          @keydown.enter.stop
          @click="setRelativeDays(30)"
        >
          {{ t('filters.last30Days') }}
        </button>
        <button
          type="button"
          class="tag"
          :aria-pressed="!relativeDays"
          @keydown.enter.stop
          @click="setRelativeDays(null)"
        >
          {{ t('filters.absoluteDate') }}
        </button>
      </div>
      <label v-if="relativeDays" class="filter-field" style="margin-top: 10px">
        <span class="filter-label">{{ t('filters.customRelativeDays') }}</span>
        <input
          v-model="customRelativeDays"
          class="filter-input"
          type="text"
          inputmode="numeric"
          :placeholder="t('filters.customRelativeDaysPlaceholder')"
          style="width: 100%"
          @blur="applyCustomRelativeDays"
          @keydown.enter.stop="confirmCustomRelativeDays"
        />
      </label>
      <template v-else>
        <div v-if="op === 'between'" class="filter-range">
          <div class="filter-field">
            <div class="filter-label">{{ t('filters.rangeFrom') }}</div>
            <DateTimePicker v-model="dateValue" />
          </div>
          <div class="filter-field">
            <div class="filter-label">{{ t('filters.rangeTo') }}</div>
            <DateTimePicker v-model="dateValueTo" />
          </div>
        </div>
        <DateTimePicker v-else v-model="dateValue" />
      </template>
    </template>
    <template v-else>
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
  height: 28px;
  border-radius: 4px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  padding: 0 8px;
  box-sizing: border-box; /* 防止 width:100% 加上边框后溢出，保证左右视觉边距一致 */
  outline: none;

  &::placeholder {
    color: var(--text-weak);
  }
  &:focus {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 25%, transparent);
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
  cursor: pointer;
  user-select: none;
}
.radio input[type='radio'] {
  /* 隐藏原生单选 */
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
  border: 1px solid var(--border); /* 外圈边框保留 */
  background: transparent; /* 外圈无填充色 */
  position: relative;
  transition: all 0.15s ease;
}
.radio .dot::after {
  content: '';
  position: absolute;
  inset: 4px; /* 内圈更小 */
  border-radius: 50%;
  background: var(--accent); /* 内圈蓝色 */
  opacity: 0;
  transition: opacity 0.12s ease;
}
.radio input[type='radio']:checked + .dot::after {
  opacity: 1; /* 勾选时显示蓝色内圈 */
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
  height: 24px;
  line-height: 24px;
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
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 12%, var(--bg-elev));
  }
}
.date-relative {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 4px;
}
.match-mode {
  margin-bottom: 10px;
}
</style>
