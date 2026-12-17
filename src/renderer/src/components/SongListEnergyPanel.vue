<script setup lang="ts">
import { computed } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import {
  getSongEnergyAnalysisScore,
  hasUsableSongEnergyAnalysis,
  isSongEnergyAnalysisScoreKey,
  normalizeSongEnergyScore
} from '@shared/songEnergy'
import { buildSongsAreaDefaultColumns } from '@renderer/pages/modules/songsArea/composables/songColumnStorage'
import { t } from '@renderer/utils/translate'

const { song, selectionCount } = defineProps<{ song?: ISongInfo; selectionCount: number }>()
const columns = buildSongsAreaDefaultColumns('default').filter(
  ({ key }) => key === 'energyScore' || isSongEnergyAnalysisScoreKey(key)
)
const isSummaryScore = ({ key }: { key: string }) =>
  key === 'energyScore' || key === 'dancefloorScore'
const rhythmKeys = new Set(['danceabilityScore', 'grooveScore', 'rhythmicScore', 'drivingScore'])
const scores = computed(() =>
  columns.map(({ key, columnName }) => {
    const value =
      key === 'energyScore'
        ? hasUsableSongEnergyAnalysis(song)
          ? song?.energyScore
          : undefined
        : getSongEnergyAnalysisScore(song?.energyAnalysis, key)
    return {
      key,
      columnName,
      score: typeof value === 'number' ? normalizeSongEnergyScore(value) : undefined
    }
  })
)
const summary = computed(() => scores.value.filter(isSummaryScore))
const details = computed(() => {
  const available = scores.value.filter(
    (entry) => !isSummaryScore(entry) && entry.score !== undefined
  )
  return [
    {
      label: 'tracks.energyRhythmGroup',
      entries: available.filter(({ key }) => rhythmKeys.has(key))
    },
    {
      label: 'tracks.energyDynamicsGroup',
      entries: available.filter(({ key }) => !rhythmKeys.has(key) && key !== 'confidence')
    }
  ].filter(({ entries }) => entries.length > 0)
})
const confidence = computed(() => scores.value.find(({ key }) => key === 'confidence')?.score)
const hasScores = computed(() => scores.value.some(({ score }) => score !== undefined))
</script>

<template>
  <div class="track-details">
    <template v-if="song">
      <div class="track-identity">
        <h3>{{ song.title || song.fileName || '—' }}</h3>
        <p v-if="song.artist">{{ song.artist }}</p>
      </div>
      <template v-if="hasScores">
        <dl class="energy-summary">
          <div
            v-for="entry in summary"
            :key="entry.key"
            class="summary-score"
            :class="{
              scored: entry.score !== undefined,
              dancefloor: entry.key === 'dancefloorScore'
            }"
            :style="entry.score !== undefined ? { '--score': `${entry.score}%` } : undefined"
          >
            <dt>{{ t(entry.columnName) }}</dt>
            <dd>{{ entry.score ?? '—' }}</dd>
          </div>
        </dl>
        <section v-for="group in details" :key="group.label">
          <h4 class="section-title">{{ t(group.label) }}</h4>
          <dl class="energy-details">
            <div
              v-for="entry in group.entries"
              :key="entry.key"
              class="detail-score"
              :style="{ '--score': `${entry.score}%` }"
            >
              <dt>{{ t(entry.columnName) }}</dt>
              <dd>{{ entry.score }}</dd>
            </div>
          </dl>
        </section>
        <dl v-if="confidence !== undefined" class="confidence">
          <dt>{{ t('columns.energyConfidence') }}</dt>
          <dd>{{ confidence }}</dd>
        </dl>
      </template>
      <p v-else class="empty">{{ t('tracks.energyPanelUnavailable') }}</p>
    </template>
    <p v-else class="empty">
      {{ t(selectionCount > 1 ? 'tracks.energyPanelMultiple' : 'tracks.energyPanelEmpty') }}
    </p>
  </div>
</template>

<style scoped lang="scss">
@use './SongListDetailsPanel.scss';

dl,
dd {
  margin: 0;
}

.energy-summary {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  border: 1px solid var(--divider);
  border-radius: 6px;
  background: var(--bg-elev);
}

.summary-score {
  --meter-fill: var(--accent);
  display: grid;
  grid-template-rows: subgrid;
  grid-row: span 3;
  align-content: start;
  row-gap: 5px;
  padding: 8px;
}

.summary-score.dancefloor {
  --meter-fill: color-mix(in srgb, var(--accent) 48%, var(--success-text));
  border-inline-start: 1px solid var(--divider);
}

.summary-score dt {
  font-size: 11px;
  color: var(--text-weak);
}

dd {
  font-variant-numeric: tabular-nums;
}

.summary-score dd {
  font-size: 25px;
  font-weight: 650;
  line-height: 1;
}

.summary-score::after {
  content: '';
  height: 6px;
  margin-top: 2px;
  background: linear-gradient(
    to right,
    var(--meter-fill) var(--score, 0%),
    color-mix(in srgb, var(--text) 14%, transparent) var(--score, 0%)
  );
  mask-image: repeating-linear-gradient(to right, #000 0 calc(10% - 2px), transparent 0 10%);
}

.summary-score:not(.scored) dd {
  color: var(--text-weak);
}

.energy-details {
  border-top: 1px solid var(--divider);
}

.detail-score {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(28px, 21%, 46px) calc(3ch + 6px);
  align-items: center;
  gap: 6px;
  min-height: 21px;
  padding-block: 3px;
}

.detail-score:nth-child(even) {
  background: color-mix(in srgb, var(--text) 3%, transparent);
}

.detail-score dt {
  padding-inline-start: 4px;
}

.detail-score dd {
  grid-column: 3;
  grid-row: 1;
  padding-inline-end: 4px;
  text-align: end;
  font-weight: 550;
  white-space: nowrap;
}

.detail-score::after {
  content: '';
  grid-column: 2;
  grid-row: 1;
  height: 3px;
  border-radius: 2px;
  background: linear-gradient(
    to right,
    color-mix(in srgb, var(--accent) 70%, var(--text-weak)) var(--score),
    color-mix(in srgb, var(--text) 14%, transparent) var(--score)
  );
}

.confidence {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 5px;
  background: var(--bg-elev);
  color: var(--text-weak);
  font-size: 11px;
}
</style>
