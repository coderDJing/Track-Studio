<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { formatSongHotCueTime } from '@shared/hotCues'
import { useI18n } from 'vue-i18n'
import type { TransitionDirectoryRow } from '@renderer/composables/mixtape/transitionDirectory'
import type { MixtapeTrack } from '@renderer/composables/mixtape/types'
import MixtapeReviewFlag from './MixtapeReviewFlag.vue'
import type { TransitionReviews } from '@renderer/composables/mixtape/useTransitionReviews'
import bubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{
  reviews: TransitionReviews
  current: TransitionDirectoryRow | null
  follow: boolean
  canAlign?: boolean
  rows: TransitionDirectoryRow[]
  titleOf: (track: MixtapeTrack) => string
}>()
const emit = defineEmits<{ close: []; align: []; select: [TransitionDirectoryRow] }>()
const { t } = useI18n()
const panel = ref<HTMLElement>()
const query = ref('')
const ids = (row: TransitionDirectoryRow) => row.items.map((item) => item.track.id)
const marked = (row: TransitionDirectoryRow) => props.reviews.has(ids(row))
const count = computed(() => props.rows.filter(marked).length)
const matches = computed(() => {
  const q = query.value.trim().toLocaleLowerCase()
  return props.rows.filter(
    (row) =>
      (!props.reviews.only.value || marked(row)) &&
      (!q ||
        row.items.some(({ track }) =>
          [props.titleOf(track), track.artist].some((s) => s?.toLocaleLowerCase().includes(q))
        ))
  )
})
function stamp(sec: number) {
  return (sec < 0 ? '−' : '') + formatSongHotCueTime(Math.abs(sec)).replace(/\.?0+$/, '')
}
let pointerDown = false
function beginPointer() {
  pointerDown = true
}
function endPointer() {
  pointerDown = false
}
function revealCurrent() {
  const el = panel.value
  if (
    !el ||
    pointerDown ||
    query.value.trim() ||
    (el.contains(document.activeElement) && el !== document.activeElement)
  )
    return
  const row = el.querySelector('.directory-row[aria-current="time"]')?.parentElement
  if (!row) return
  const bounds = row.getBoundingClientRect()
  const viewport = el.getBoundingClientRect()
  const top = viewport.top + (el.querySelector('header')?.offsetHeight ?? 0)
  if (bounds.top < top || bounds.height > viewport.bottom - top) el.scrollTop += bounds.top - top
  else if (bounds.bottom > viewport.bottom) el.scrollTop += bounds.bottom - viewport.bottom
}
onMounted(() => {
  panel.value?.focus({ preventScroll: true })
  revealCurrent()
  window.addEventListener('pointerdown', beginPointer, true)
  window.addEventListener('pointerup', endPointer, true)
  window.addEventListener('pointercancel', endPointer, true)
  window.addEventListener('blur', endPointer)
})
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', beginPointer, true)
  window.removeEventListener('pointerup', endPointer, true)
  window.removeEventListener('pointercancel', endPointer, true)
  window.removeEventListener('blur', endPointer)
})
watch(
  [() => props.current?.start, () => props.follow],
  () => {
    if (props.follow) revealCurrent()
  },
  { flush: 'post' }
)
</script>
<template>
  <section
    ref="panel"
    id="mixtape-directory"
    class="transition-directory"
    tabindex="-1"
    :aria-label="t('mixtape.directory.title')"
    @keydown.esc.stop.prevent="emit('close')"
  >
    <header>
      <h2>{{ t('mixtape.directory.title') }}</h2>
      <input
        v-if="rows.length > 5"
        type="search"
        @keydown="$event.key !== 'Escape' && $event.stopPropagation()"
        v-model="query"
        :placeholder="t('mixtape.directory.search')"
        :aria-label="t('mixtape.directory.search')"
      />
      <button
        class="review-filter directory-action"
        type="button"
        :aria-pressed="reviews.only.value"
        @click="reviews.only.value = !reviews.only.value"
      >
        {{ t('mixtape.review.filter') }} <span>{{ count }}</span>
      </button>
      <button v-if="canAlign" class="directory-action" type="button" @click="emit('align')">
        {{ t('mixtape.cueOverlapTitle') }}
      </button>
      <bubbleBoxTrigger
        tag="button"
        type="button"
        class="directory-close"
        :title="t('common.close')"
        :aria-label="t('common.close')"
        @click="emit('close')"
        >×</bubbleBoxTrigger
      >
    </header>
    <div v-if="matches.length" class="directory-table">
      <div class="directory-head" aria-hidden="true">
        <span>{{ t('mixtape.directory.time') }}</span
        ><span>{{ t('mixtape.directory.tracks') }}</span
        ><span>{{ t('mixtape.directory.keys') }}</span
        ><span>{{ t('mixtape.directory.bpm') }}</span>
      </div>
      <div
        v-for="row in matches"
        :key="row.start"
        class="directory-entry"
        :class="{ current: row === current }"
      >
        <button
          type="button"
          class="directory-row"
          :aria-current="row === current ? 'time' : undefined"
          :aria-label="
            t('mixtape.directory.listen', {
              names: row.items.map((it) => titleOf(it.track)).join(' → ')
            })
          "
          @click="emit('select', row)"
        >
          <span class="directory-time">{{ stamp(row.start) }} – {{ stamp(row.end) }}</span>
          <span class="directory-names"
            ><span v-for="item in row.items" :key="item.track.id">{{
              titleOf(item.track)
            }}</span></span
          >
          <span class="directory-keys" :class="{ 'is-compatible': row.compatible }"
            >{{ row.keys.map((k) => k || '—').join(' → ')
            }}<small v-if="row.compatible">{{ t('mixtape.directory.compatible') }}</small></span
          >
          <span class="directory-bpm">{{
            row.bpms.map((b) => (b ? Number(b.toFixed(1)) : '—')).join(' → ')
          }}</span>
        </button>
        <MixtapeReviewFlag
          :marked="marked(row)"
          :disabled="!reviews.ready.value || reviews.busy.value"
          :label="
            t(marked(row) ? 'mixtape.review.clearNamed' : 'mixtape.review.markNamed', {
              names: row.items.map((it) => titleOf(it.track)).join(' → ')
            })
          "
          @activate="reviews.toggle(ids(row))"
        />
      </div>
    </div>
    <p v-else>
      {{
        t(
          reviews.only.value && !count
            ? 'mixtape.review.empty'
            : rows.length
              ? 'mixtape.directory.noMatch'
              : 'mixtape.directory.empty'
        )
      }}
    </p>
  </section>
</template>
<style scoped>
.transition-directory {
  max-height: min(29vh, 240px);
  flex: 0 1 auto;
  overflow: auto;
  border-top: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  font-size: 12px;
}
.transition-directory:focus {
  outline: none;
}
header {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px 10px;
  min-height: 46px;
  box-sizing: border-box;
  padding: 6px 15px;
  background: var(--bg-elev);
  border-bottom: 1px solid var(--border);
}
h2 {
  flex: 1;
  font-size: 14px;
  font-weight: 600;
  margin: 0;
}
header input {
  width: 150px;
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 4px 7px;
  color: inherit;
  background: var(--bg);
  font: inherit;
}
.directory-action {
  font: inherit;
  color: var(--text);
  background: transparent;
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 3px 7px;
  cursor: pointer;
}
.directory-action:hover {
  background: var(--hover);
}
.directory-close {
  width: 25px;
  height: 25px;
  font-size: 17px;
  border: 0;
  background: transparent;
  color: var(--text-weak);
  cursor: pointer;
}
.directory-table {
  padding: 5px 10px 10px;
}
.review-filter[aria-pressed='true'] {
  border-color: var(--warning-text);
  color: var(--warning-text);
}
.review-filter span {
  font-variant-numeric: tabular-nums;
  margin-left: 3px;
}
.directory-entry {
  display: flex;
  align-items: center;
  border-top: 1px solid var(--border);
}
.directory-entry.current {
  box-shadow: inset 2px 0 var(--accent);
  background: color-mix(in srgb, var(--accent) 7%, transparent);
}
.directory-entry.current .directory-time {
  color: var(--text);
  font-weight: 600;
}
.directory-entry .directory-row {
  flex: 1;
  min-width: 0;
  border-top: 0;
}
.directory-head {
  max-width: calc(100% - 26px);
}
.directory-head,
.directory-row {
  box-sizing: border-box;
  display: grid;
  grid-template-columns: 84px minmax(100px, 1fr) minmax(85px, 0.48fr) minmax(82px, 0.4fr);
  gap: 12px;
  align-items: center;
  padding: 8px;
  width: 100%;
  text-align: left;
}
.directory-head {
  font-size: 10px;
  color: var(--text-weak);
}
.directory-row {
  border: 0;
  border-top: 1px solid var(--border);
  border-radius: 0;
  color: inherit;
  background: transparent;
  font: inherit;
  cursor: pointer;
}
.directory-row:hover,
.directory-close:hover {
  background: var(--hover);
}
.directory-row:focus-visible,
.directory-close:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
.directory-names,
.directory-keys {
  display: grid;
  gap: 3px;
}
.directory-names span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.directory-time,
.directory-keys,
.directory-bpm {
  font-variant-numeric: tabular-nums;
  color: var(--text-weak);
}
.directory-keys small {
  font-size: 10px;
}
.directory-keys.is-compatible {
  color: var(--text);
}
p {
  margin: 24px 18px;
  color: var(--text-weak);
}
</style>
