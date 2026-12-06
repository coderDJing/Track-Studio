<script setup lang="ts">
import MixtapeVocalEndingControl from './MixtapeVocalEndingControl.vue'
import MixtapeBackingSwapControl from './MixtapeBackingSwapControl.vue'
import { formatPlayerTime } from '@shared/playerTime'
import { computed, ref, watch } from 'vue'
import { mashupPitchLimits, mashupSpeedLimits } from '@shared/mixtapeLibraryMatch'
import BaseSelect from '../BaseSelect.vue'
import bubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import { useI18n } from 'vue-i18n'
import type { useLibraryBackings } from '@renderer/composables/mixtape/useLibraryBackings'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
const props = defineProps<{ finder: ReturnType<typeof useLibraryBackings> }>()
const { title, matches, status, selected, close, listen, role, fit, barCount, available, insert } =
  props.finder
const { t } = useI18n()
function barLabel(i: number, n: number) {
  const score = fit.value[i]?.[n - 1]
  const label = score === null ? 'quiet' : score === undefined ? 'pending' : 'score'
  const info = props.finder.details.value[i]?.[n - 1]
  const reasons = (['masked', 'bleed', 'weakest'] as const).filter((key) => info?.[key])
  return [
    t('mixtape.libraryFit.' + label, { bar: n, score: Math.round((score || 0) * 100) }),
    ...reasons.map((key) => t('mixtape.libraryFit.' + key))
  ].join(' · ')
}
const barPage = ref(0)
const visibleBars = computed(() =>
  Array.from(
    { length: Math.min(8, barCount.value - barPage.value * 8) },
    (_, i) => barPage.value * 8 + i + 1
  )
)
watch(matches, () => {
  barPage.value = 0
})
const filtersOpen = ref(false)
const roles = ['instrumental', 'vocal'] as const
const scopeOptions = ['library', 'project'] as const
const chosen = ref<Record<string, number>>({})
watch(
  matches,
  (rows) => {
    if (!rows.length) chosen.value = {}
  },
  { flush: 'sync' }
)
const groups = computed(() => {
  const byPath = new Map<string, number[]>()
  matches.value.forEach((match, i) => {
    const group = byPath.get(match.filePath) || []
    group.push(i)
    byPath.set(match.filePath, group)
  })
  return [...byPath.entries()]
    .map(([path, indices]) => {
      const scores = props.finder.ranking.value
      indices.sort(
        (a, b) =>
          (scores[b] ?? -1) - (scores[a] ?? -1) ||
          (matches.value[b].indexedFit ?? matches.value[b].placementFit ?? 1) -
            (matches.value[a].indexedFit ?? matches.value[a].placementFit ?? 1)
      )
      const i =
        chosen.value[path] ?? (indices.includes(selected.value) ? selected.value : indices[0])
      return { path, i, indices, match: matches.value[i] }
    })
    .sort(
      (a, b) => (props.finder.ranking.value[b.i] ?? -1) - (props.finder.ranking.value[a.i] ?? -1)
    )
})
function sectionLabel(i: number) {
  const m = matches.value[i]
  return ['drop', 'groove', 'breakdown', 'build'].includes(m.label || '')
    ? t('mixtape.libraryFit.roles.' + m.label)
    : m.label
}
const compareSources = computed(
  () =>
    props.finder.automatic.value &&
    props.finder.sourceIndex.value < 0 &&
    props.finder.sourceChoices.value.length > 1
)
const sourceOptions = computed(() => [
  {
    value: -1,
    label: t('mixtape.libraryFit.compareSources', { n: props.finder.sourceChoices.value.length })
  },
  ...props.finder.sourceChoices.value.map((p, value) => ({
    value,
    label: [
      t('mixtape.libraryFit.phraseOption', {
        start: formatPlayerTime(p.start + 0.00001),
        n: p.bars
      }),
      p.vocalRole
        ? t('mixtape.libraryFit.roles.' + p.vocalRole)
        : p.repeatAt !== undefined
          ? t('mixtape.libraryFit.repeatTime', { time: formatPlayerTime(p.repeatAt + 0.00001) })
          : ''
    ]
      .filter(Boolean)
      .join(' · ')
  }))
])
function placement(i: number) {
  const m = matches.value[i]
  return [
    compareSources.value
      ? t('mixtape.libraryFit.pairTimes', {
          source: formatPlayerTime(props.finder.rowSource(i).clip.sourceStartSec + 0.00001),
          candidate: formatPlayerTime(m.start + 0.00001)
        })
      : formatPlayerTime(m.start + 0.00001),
    m.vocalEntry ? t('mixtape.libraryFit.vocalEntry') : sectionLabel(i),
    t('mixtape.libraryFit.bar', { bar: m.bar })
  ]
    .filter(Boolean)
    .join(' · ')
}
function pitchLabel(i: number) {
  const shift = matches.value[i].shift
  return t(role.value === 'vocal' ? 'mixtape.libraryFit.voiceShift' : 'mixtape.libraryFit.shift', {
    n: shift > 0 ? '+' + shift : shift
  })
}
function pointDetail(i: number) {
  return [
    matches.value[i]?.vocalEntry && sectionLabel(i),
    matches.value[i]?.phrasePitchMeasured && pitchLabel(i),
    room(i)
  ]
    .filter(Boolean)
    .join(' · ')
}
function room(i: number) {
  const tail = matches.value[i]?.continuation
  if (!tail) return ''
  const n = Math.floor(tail.bars + 0.00001)
  const key = tail.until === 'outro' ? 'beforeOutro' : 'beforeEnd'
  if (tail.bars < 0.00001) return t('mixtape.libraryFit.' + key + 'Zero')
  return t('mixtape.libraryFit.' + key, { n: n || '<1' })
}
function choose(path: string, value: unknown) {
  const i = Number(value)
  if (!sameRendererFilePath(matches.value[i]?.filePath, path)) return
  chosen.value[path] = i
  void listen(i)
}
</script>
<template>
  <section v-if="title" class="library-backings" @keydown.esc.stop="close" @keydown.space.stop>
    <header>
      <strong>{{
        t(role === 'vocal' ? 'mixtape.libraryFit.voices' : 'mixtape.libraryFit.label')
      }}</strong
      ><span>{{ title }}</span>
      <button
        type="button"
        class="limits-toggle"
        :aria-expanded="filtersOpen"
        aria-controls="mashup-limits"
        @click="filtersOpen = !filtersOpen"
      >
        {{ t('mixtape.libraryFit.filters') }}
        <span aria-hidden="true">{{ filtersOpen ? '▴' : '▾' }}</span>
      </button>
      <small v-if="finder.scanningEntry.value" role="status">{{
        t('mixtape.libraryFit.scanningEntries')
      }}</small>
      <small v-else-if="finder.entryFailed.value" role="status">{{
        t('mixtape.libraryFit.entriesFailed')
      }}</small>
      <small v-else-if="finder.scoring.value" role="status">{{
        t('mixtape.libraryFit.scoring')
      }}</small>
      <small v-else-if="finder.scoringFailed.value" role="status">{{
        t('mixtape.libraryFit.scoreFailed')
      }}</small>
      <div v-if="matches.length && barCount > 8" class="fit-pages">
        <button
          type="button"
          :aria-label="t('mixtape.libraryFit.prevBars')"
          :disabled="barPage === 0"
          @click="barPage--"
        >
          ‹
        </button>
        <span aria-live="polite">{{
          t('mixtape.libraryFit.barRange', {
            from: visibleBars[0],
            to: visibleBars.at(-1),
            total: barCount
          })
        }}</span>
        <button
          type="button"
          :aria-label="t('mixtape.libraryFit.nextBars')"
          :disabled="(barPage + 1) * 8 >= barCount"
          @click="barPage++"
        >
          ›
        </button>
      </div>
      <div class="match-actions">
        <button v-if="status === 'applied'" type="button" @click="finder.review">
          {{ t('mixtape.libraryFit.review') }}
        </button>
        <button
          v-if="finder.handoff.value && status !== 'applied'"
          type="button"
          :disabled="!available || status === 'saving'"
          @click="insert(true)"
        >
          {{ t('mixtape.libraryFit.apply') }}
        </button>
        <bubbleBoxTrigger
          v-if="matches.length"
          tag="span"
          :title="t('mixtape.libraryFit.newProjectHint')"
        >
          <button
            type="button"
            :disabled="!available || status === 'saving'"
            @click="finder.createProject()"
          >
            {{ t('mixtape.libraryFit.newProject') }}
          </button>
        </bubbleBoxTrigger>
        <bubbleBoxTrigger
          tag="span"
          :title="t('mixtape.libraryFit.insertAfterHint')"
          v-if="matches.length && !finder.fixedTarget.value"
        >
          <button
            type="button"
            :disabled="!available || status === 'saving'"
            @click="finder.insertAfter()"
          >
            {{ t('mixtape.libraryFit.insertAfter') }}
          </button>
        </bubbleBoxTrigger>
        <button
          v-if="matches.length"
          type="button"
          :disabled="!available || status === 'saving'"
          @click="insert(false)"
        >
          {{ t('mixtape.libraryFit.insert') }}
        </button>
      </div>
      <button type="button" :aria-label="t('common.close')" @click="close">×</button>
    </header>
    <div v-if="filtersOpen" id="mashup-limits" class="match-limits">
      <fieldset v-if="finder.trackEntry.value" :disabled="status === 'saving'">
        <legend>{{ t('mixtape.libraryFit.sourcePhrase') }}</legend>
        <button
          type="button"
          :aria-pressed="!finder.automatic.value"
          @click="finder.setAuto(false)"
        >
          {{ t('mixtape.libraryFit.clickedPhrase') }}
        </button>
        <button
          type="button"
          :disabled="!finder.autoAvailable.value"
          :aria-pressed="finder.automatic.value"
          @click="finder.setAuto(true)"
        >
          {{ t('mixtape.libraryFit.autoPhrase') }}
        </button>
      </fieldset>
      <fieldset v-if="finder.sourceChoices.value.length" :disabled="status === 'saving'">
        <legend>{{ t('mixtape.libraryFit.recommended') }}</legend>
        <BaseSelect
          :model-value="finder.sourceIndex.value"
          :options="sourceOptions"
          :width="185"
          :aria-label="t('mixtape.libraryFit.recommended')"
          :disabled="status === 'saving'"
          @update:model-value="finder.chooseSource(Number($event))"
        />
      </fieldset>
      <fieldset :disabled="status === 'saving'" v-if="!finder.fixedTarget.value">
        <legend>{{ t('mixtape.libraryFit.target') }}</legend>
        <button
          type="button"
          v-for="target in roles"
          :key="target"
          :aria-pressed="role === target"
          @click="finder.setRole(target)"
        >
          {{ t('mixtape.libraryFit.' + target) }}
        </button>
      </fieldset>
      <fieldset :disabled="status === 'saving'" v-if="!finder.fixedTarget.value">
        <legend>{{ t('mixtape.libraryFit.scope') }}</legend>
        <button
          type="button"
          v-for="v in scopeOptions"
          :key="v"
          :aria-pressed="finder.scope.value === v"
          @click="finder.scope.value = v"
        >
          {{ t('mixtape.libraryFit.' + v) }}
        </button>
      </fieldset>
      <fieldset :disabled="status === 'saving'">
        <legend>
          <bubbleBoxTrigger
            v-if="finder.automatic.value && role === 'instrumental'"
            tag="span"
            :title="t('mixtape.libraryFit.preferredLengthHint')"
            >{{ t('mixtape.libraryFit.preferredLength') }}</bubbleBoxTrigger
          >
          <template v-else>{{ t('mixtape.libraryFit.phraseLength') }}</template>
        </legend>
        <button
          v-for="n in finder.trackEntry.value && finder.availableBars.value.length
            ? [8, 16, 32]
            : [0, 8, 16, 32]"
          type="button"
          :key="n"
          :disabled="n > 0 && !finder.availableBars.value.includes(n)"
          :aria-pressed="finder.phraseBars.value === n"
          @click="finder.setPhraseBars(n)"
        >
          {{
            n
              ? t('mixtape.libraryFit.barLength', { n })
              : t(
                  finder.trackEntry.value
                    ? 'mixtape.libraryFit.tail'
                    : 'mixtape.libraryFit.selectionLength'
                )
          }}
        </button>
      </fieldset>
      <fieldset :disabled="status === 'saving'">
        <legend>{{ t('mixtape.libraryFit.maxPitch') }}</legend>
        <button
          type="button"
          v-for="v in mashupPitchLimits"
          :key="v"
          :aria-pressed="finder.limits.value.pitch === v"
          @click="finder.limits.value.pitch = v"
        >
          {{ v ? '±' + v : t('mixtape.libraryFit.original') }}
        </button>
      </fieldset>
      <fieldset :disabled="status === 'saving'">
        <legend>{{ t('mixtape.libraryFit.maxSpeed') }}</legend>
        <button
          type="button"
          v-for="v in mashupSpeedLimits"
          :key="v"
          :aria-pressed="finder.limits.value.percent === v"
          @click="finder.limits.value.percent = v"
        >
          ±{{ v }}%
        </button>
      </fieldset>
    </div>
    <div v-if="selected >= 0 && finder.beats.value.length > 1" class="match-swap">
      <MixtapeBackingSwapControl
        optional
        :start-late="role === 'vocal'"
        :beats="finder.beats.value"
        :beat="finder.swapBeat.value"
        :busy="!available || status === 'saving'"
        @change="finder.setSwapBeat"
      />
      <MixtapeVocalEndingControl
        v-if="role === 'instrumental'"
        :enabled="finder.endingEnabled.value"
        :busy="!available || status === 'saving'"
        @change="finder.setEnding"
      />
      <bubbleBoxTrigger
        v-if="(matches[selected]?.continuation?.remainingSec ?? 0) > 0.01"
        tag="span"
        :title="t('mixtape.libraryFit.hearContinuationHint')"
      >
        <button
          type="button"
          :disabled="!available || status === 'saving'"
          @click="finder.hearContinuation"
        >
          {{ t('mixtape.libraryFit.hearContinuation') }}
        </button>
      </bubbleBoxTrigger>
    </div>
    <span v-if="status === 'search' && finder.libraryProgress.value" role="status">{{
      t('mixtape.libraryFit.comparingLibrary', {
        n: finder.libraryProgress.value.count,
        title: finder.libraryProgress.value.title
      })
    }}</span>
    <span v-else-if="status !== 'ready' && status !== 'playing'" role="status">{{
      t(
        'mixtape.libraryFit.' +
          (status === 'saving' && finder.savingTrack.value ? 'preparingTrack' : status),
        { percent: finder.scanPercent.value }
      )
    }}</span>
    <div v-if="matches.length" class="library-backings__list">
      <div v-for="{ match, i, indices, path } in groups" :key="path" class="match-row">
        <button class="match-main" type="button" :aria-pressed="selected === i" @click="listen(i)">
          <span>{{ selected === i && status === 'playing' ? '■' : '▶' }}　{{ match.title }}</span>
          <small
            ><template v-if="match.key">{{ match.key }} · </template>{{ match.bpm }} BPM<template
              v-if="match.beatFactor && match.beatFactor !== 1"
            >
              ·
              {{
                t('mixtape.libraryFit.countBpm', {
                  bpm: Number((match.bpm * match.beatFactor).toFixed(2))
                })
              }}</template
            ><template v-if="match.speed && Math.abs(match.speed - 1) >= 0.0005">
              ({{ match.speed > 1 ? '+' : ''
              }}{{ Number(((match.speed - 1) * 100).toFixed(1)) }}%)</template
            >
            ·
            <bubbleBoxTrigger v-if="indices.length === 1" tag="span" :title="pointDetail(i)"
              >{{ placement(i) }} ·
            </bubbleBoxTrigger>
            <template v-if="match.phrasePitchMeasured === undefined && finder.limits.value.pitch">{{
              t('mixtape.libraryFit.pitchPending')
            }}</template>
            <bubbleBoxTrigger
              v-else
              tag="span"
              :title="
                t(
                  !finder.limits.value.pitch
                    ? 'mixtape.libraryFit.pitchLocked'
                    : match.phrasePitchMeasured
                      ? 'mixtape.libraryFit.pitchCompared'
                      : 'mixtape.libraryFit.pitchUnclear',
                  { n: finder.limits.value.pitch }
                )
              "
            >
              {{ pitchLabel(i) }} </bubbleBoxTrigger
            ><template v-if="finder.ranking.value[i] !== undefined">
              ·
              {{
                t('mixtape.libraryFit.matchScore', { n: Math.round(finder.ranking.value[i] * 100) })
              }}
            </template></small
          >
        </button>
        <BaseSelect
          v-if="indices.length > 1"
          :model-value="i"
          :width="190"
          :aria-label="t('mixtape.libraryFit.choosePoint')"
          :disabled="status === 'saving'"
          :options="indices.map((value) => ({ value, label: placement(value) }))"
          @update:model-value="choose(path, $event)"
        >
          <template #option="{ option }"
            ><span>{{ option.label }}</span
            ><small class="placement-room" v-if="pointDetail(Number(option.value))">{{
              pointDetail(Number(option.value))
            }}</small></template
          >
        </BaseSelect>
        <div class="bar-strip">
          <bubbleBoxTrigger
            v-for="n in visibleBars.filter((n) => n <= finder.rowSource(i).starts.length)"
            :key="n"
            tag="button"
            type="button"
            :title="barLabel(i, n)"
            :aria-label="barLabel(i, n)"
            :class="[
              'fit-bar',
              {
                measured: fit[i]?.[n - 1] != null,
                flagged:
                  finder.details.value[i]?.[n - 1]?.masked ||
                  finder.details.value[i]?.[n - 1]?.bleed ||
                  finder.details.value[i]?.[n - 1]?.weakest
              }
            ]"
            :style="
              fit[i]?.[n - 1] != null ? { '--fit': (fit[i][n - 1]! - 0.2) * 140 + 'deg' } : {}
            "
            @click="listen(i, n - 1)"
          />
        </div>
      </div>
    </div>
  </section>
</template>
<style scoped>
.placement-room {
  display: block;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}
.match-swap {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  align-items: center;
  padding: 4px 0;
}
.fit-pages {
  display: flex;
  align-items: center;
  font-variant-numeric: tabular-nums;
}

.match-limits {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 20px;
  padding: 6px 0;
  border-top: 1px solid var(--border);
}
.match-limits fieldset {
  display: flex;
  align-items: center;
  gap: 2px;
  border: 0;
  margin: 0;
  padding: 0;
}
.match-limits legend {
  float: left;
  color: var(--text-secondary);
  padding: 4px 6px 4px 0;
}
.match-limits button {
  border-radius: 3px;
  font-variant-numeric: tabular-nums;
}
.limits-toggle {
  color: var(--text-secondary);
}
header {
  flex-wrap: wrap;
}

.library-backings {
  background: var(--bg-elev);
  color: var(--text);
  border-bottom: 1px solid var(--border);
  padding: 6px 12px;
  font-size: 12px;
}
header,
.library-backings__list button {
  display: flex;
  align-items: center;
  gap: 9px;
}
.match-actions {
  margin-left: auto;
  display: flex;
  gap: 6px;
}
button:disabled {
  opacity: 0.45;
  cursor: default;
}
.fit-bar.flagged {
  border-bottom: 2px solid var(--text);
}
.match-main {
  min-width: 0;
}
.match-main span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.match-main small {
  flex-shrink: 0;
}
button {
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  padding: 4px 6px;
  text-align: left;
}
button:hover,
button[aria-pressed='true'] {
  background: var(--hover);
  color: var(--accent);
}
.library-backings__list {
  max-height: 150px;
  overflow: auto;
}
.library-backings__list .match-main {
  flex: 1;
  justify-content: space-between;
}
small,
header span {
  color: var(--text-weak);
}
.match-row,
.bar-strip {
  display: flex;
  align-items: center;
  gap: 2px;
}
.bar-strip {
  margin-inline: 10px;
}
.library-backings__list .fit-bar {
  padding: 0;
  width: 10px;
  height: 12px;
  border-radius: 2px;
  background: var(--border);
}
.library-backings__list .fit-bar.measured {
  background: hsl(var(--fit) 48% 48%);
}
.fit-bar:focus-visible,
.fit-bar:hover {
  outline: 1px solid var(--text);
}
header button + button {
  margin-left: 0;
}
</style>
