<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import type { AudioQualityCheckKind } from '@shared/audioQualityDetection'
import type {
  CollectionHealthCheckResult,
  CollectionHealthTrackHit
} from '@shared/collectionHealth'
import { i18n } from '@renderer/i18n'
import { t } from '@renderer/utils/translate'
import { detectAudioQualityForFile } from '@renderer/utils/audioQualityActions'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import CollectionHealthPlaylistCell from './CollectionHealthPlaylistCell.vue'
import {
  canIgnoreQuality,
  qualityFilters,
  qualityKinds,
  qualityResults,
  qualityStatus,
  type QualityFilter
} from './qualityResults'

const props = defineProps<{ result: CollectionHealthCheckResult; busy: boolean }>()
const emit = defineEmits<{
  scan: [action: 'start' | 'recheck', tracks?: CollectionHealthTrackHit[]]
  ignore: [track: CollectionHealthTrackHit]
  restore: [track: CollectionHealthTrackHit]
  locate: [track: CollectionHealthTrackHit]
}>()

const filter = ref<QualityFilter>('all')
const kind = ref<AudioQualityCheckKind | 'all'>('all')
const running = computed(() => props.result.status === 'working')
const remaining = computed(
  () => props.result.total - props.result.done + (props.result.failed ?? 0)
)
const actionLabel = computed(() => {
  if (!props.result.done) return t('collectionHealth.quality.start')
  if (props.result.total > props.result.done)
    return t('collectionHealth.quality.resume', { count: remaining.value })
  if (props.result.failed)
    return t('collectionHealth.quality.retry', { count: props.result.failed })
  return t('collectionHealth.quality.recheck')
})
const results = computed(() => qualityResults(props.result))
const kindOptions = computed(() => [
  { value: 'all', label: t('collectionHealth.quality.allKinds') },
  ...qualityKinds.map((value) => ({
    value,
    label: t('audioQuality.kind.' + value) + ' (' + results.value.byKind.get(value)?.length + ')'
  }))
])
const visible = computed(() =>
  filter.value === 'suspicious' && kind.value !== 'all'
    ? (results.value.byKind.get(kind.value) ?? [])
    : results.value.rows[filter.value]
)
const scroll = useTemplateRef<HTMLElement>('scroll')
const pageSize = 40
const page = ref(0)
const pages = computed(() => Math.ceil(visible.value.length / pageSize))
const pageRows = computed(() =>
  visible.value.slice(page.value * pageSize, (page.value + 1) * pageSize)
)
watch(filter, () => {
  kind.value = 'all'
})
watch([filter, kind], () => {
  page.value = 0
})
watch(pages, (n) => {
  if (page.value >= n) page.value = Math.max(0, n - 1)
})
watch([filter, kind, page], () => {
  if (scroll.value) scroll.value.scrollTop = 0
})

const resultText = (hit: CollectionHealthTrackHit) => {
  const status = qualityStatus(hit)
  if (status === 'failed') return t('audioQuality.analyzeFailedHint')
  if (status === 'looksOk') return t('audioQuality.overallLooksOk')
  const verdict = status === 'suspicious' ? 'fail' : 'inconclusive'
  return hit.quality?.checks
    .filter((check) => check.verdict === verdict)
    .map((check) => t('audioQuality.kind.' + check.kind))
    .join(' · ')
}
const showDetail = (hit: CollectionHealthTrackHit) =>
  detectAudioQualityForFile({ filePath: hit.filePath, songTitle: hit.title })
const locateHint = computed(() => {
  if (props.busy) return t('collectionHealth.busy')
  return running.value ? t('collectionHealth.quality.locateHint') : ''
})
</script>

<template>
  <div class="quality-panel">
    <div class="quality-toolbar">
      <BubbleBoxTrigger
        v-if="result.total && !running"
        tag="button"
        wrapper-tag="span"
        type="button"
        class="quality-action primary"
        :title="busy ? t('collectionHealth.busy') : t('collectionHealth.quality.startHint')"
        :disabled="busy"
        @click="emit('scan', remaining ? 'start' : 'recheck')"
      >
        {{ actionLabel }}
      </BubbleBoxTrigger>
      <span class="summary">{{
        t('collectionHealth.quality.checked', { done: result.done, total: result.total })
      }}</span>
      <span class="hint">{{ t('collectionHealth.quality.hint') }}</span>
    </div>
    <div v-if="!result.done" class="empty" role="status">
      <template v-if="!result.total">{{ t('collectionHealth.quality.noTracks') }}</template>
      <template v-else-if="running">{{ t('collectionHealth.quality.scanning') }}</template>
      <template v-else>
        <strong>{{ t('collectionHealth.quality.intro') }}</strong>
        <span>{{ t('collectionHealth.quality.scope') }}</span>
      </template>
    </div>
    <template v-else>
      <div class="filters">
        <button
          v-for="value in qualityFilters"
          :key="value"
          type="button"
          class="quality-action filter"
          :aria-pressed="filter === value"
          @click="filter = value"
        >
          {{ t('collectionHealth.quality.' + value) }}
          <span>{{ results.rows[value].length }}</span>
        </button>
        <BaseSelect
          v-if="filter === 'suspicious'"
          v-model="kind"
          width="max-content"
          size="compact"
          :options="kindOptions"
          :aria-label="t('audioQuality.checksHeading')"
        />
      </div>
      <div v-if="!visible.length" class="empty">{{ t('collectionHealth.quality.empty') }}</div>
      <div v-else ref="scroll" class="quality-scroll">
        <table>
          <thead>
            <tr>
              <th>{{ t('collectionHealth.track') }}</th>
              <th>{{ t('collectionHealth.playlistLabel') }}</th>
              <th>{{ t('collectionHealth.quality.verdict') }}</th>
              <th>{{ t('collectionHealth.actions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="hit in pageRows"
              :key="hit.listRoot + '\u0000' + hit.filePath"
              v-memo="[hit, filter, busy, running, i18n.global.locale.value]"
            >
              <td>
                <BubbleBoxTrigger
                  class="track-name"
                  :title="hit.title || hit.fileName"
                  only-when-overflow
                >
                  {{ hit.title || hit.fileName }}
                </BubbleBoxTrigger>
                <BubbleBoxTrigger
                  class="sub"
                  :title="[hit.artist, hit.filePath].filter(Boolean).join(' · ')"
                  :max-width="460"
                >
                  {{ [hit.artist, hit.fileName].filter(Boolean).join(' · ') }}
                </BubbleBoxTrigger>
              </td>
              <td>
                <CollectionHealthPlaylistCell
                  hide-label
                  :name="hit.songListName"
                  :path="hit.songListPath"
                />
              </td>
              <td>
                <div class="verdict" :class="qualityStatus(hit)">
                  {{ t('collectionHealth.quality.' + qualityStatus(hit)) }}
                  <span v-if="hit.quality?.cutoffHz != null" class="cutoff">
                    {{
                      t('collectionHealth.quality.rolloff', {
                        khz: (hit.quality.cutoffHz / 1000).toFixed(1)
                      })
                    }}
                  </span>
                </div>
                <BubbleBoxTrigger class="sub" :title="resultText(hit)" only-when-overflow>
                  {{ resultText(hit) }}
                </BubbleBoxTrigger>
              </td>
              <td>
                <div class="actions">
                  <BubbleBoxTrigger
                    v-if="qualityStatus(hit) !== 'failed'"
                    tag="button"
                    wrapper-tag="span"
                    type="button"
                    class="quality-action"
                    :disabled="busy"
                    :title="
                      busy ? t('collectionHealth.busy') : t('collectionHealth.quality.detailsHint')
                    "
                    @click="showDetail(hit)"
                  >
                    {{ t('collectionHealth.quality.details') }}
                  </BubbleBoxTrigger>
                  <BubbleBoxTrigger
                    v-else-if="!running"
                    tag="button"
                    wrapper-tag="span"
                    type="button"
                    class="quality-action"
                    :disabled="busy"
                    :title="busy ? t('collectionHealth.busy') : ''"
                    @click="emit('scan', 'start', [hit])"
                  >
                    {{ t('audioQuality.retry') }}
                  </BubbleBoxTrigger>
                  <BubbleBoxTrigger
                    tag="button"
                    wrapper-tag="span"
                    type="button"
                    class="quality-action"
                    :disabled="running || busy"
                    :title="locateHint"
                    @click="emit('locate', hit)"
                  >
                    {{ t('collectionHealth.locate') }}
                  </BubbleBoxTrigger>
                  <BubbleBoxTrigger
                    v-if="filter === 'ignored' || canIgnoreQuality(hit)"
                    tag="button"
                    wrapper-tag="span"
                    type="button"
                    class="quality-action"
                    :disabled="busy"
                    :title="busy ? t('collectionHealth.busy') : ''"
                    @click="filter === 'ignored' ? emit('restore', hit) : emit('ignore', hit)"
                  >
                    {{
                      t(
                        filter === 'ignored'
                          ? 'collectionHealth.restoreIgnore'
                          : 'collectionHealth.ignore'
                      )
                    }}
                  </BubbleBoxTrigger>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="pages > 1" class="pages">
        <button v-if="page > 0" type="button" class="quality-action" @click="page--">
          {{ t('collectionHealth.quality.previous') }}
        </button>
        {{ page + 1 }} / {{ pages }}
        <button v-if="page + 1 < pages" type="button" class="quality-action" @click="page++">
          {{ t('collectionHealth.quality.next') }}
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped lang="scss">
.quality-panel {
  font-size: 12px;
  display: flex;
  flex-direction: column;
  flex: 1;
  gap: 10px;
  min-height: 0;
  font-variant-numeric: tabular-nums;
}
.quality-toolbar,
.filters,
.actions,
.pages {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.summary {
  margin: 0 4px;
  color: var(--text-secondary);
}
.hint,
.sub,
.cutoff,
.empty {
  color: var(--text-weak);
}
.quality-action {
  appearance: none;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  font: inherit;
  border-radius: 4px;
  padding: 3px 8px;
  white-space: nowrap;
  cursor: pointer;
  &:enabled:hover {
    background: var(--hover);
  }
  &:disabled {
    pointer-events: none;
    opacity: 0.55;
  }
  &.primary,
  &[aria-pressed='true'] {
    color: var(--accent-text);
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 8%, var(--bg));
    &:hover {
      background: color-mix(in srgb, var(--accent) 16%, var(--bg));
    }
  }
}
.filter span {
  margin-left: 4px;
}
.empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  text-align: center;
  strong {
    color: var(--text);
    font-size: 13px;
  }
}
.quality-scroll {
  min-height: 0;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 5px;
}
table {
  border-collapse: separate;
  border-spacing: 0;
  table-layout: fixed;
  width: 100%;
  min-width: 670px;
}
th,
td {
  text-align: left;
  padding: 8px 10px;
  border-bottom: 1px solid var(--divider);
  &:first-child {
    width: 32%;
  }
  &:nth-child(2) {
    width: 17%;
  }
  &:last-child {
    width: 210px;
    text-align: right;
  }
}
th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--bg);
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 400;
}
tr:last-child td {
  border-bottom: 0;
}
tbody tr:hover {
  background: color-mix(in srgb, var(--hover) 40%, transparent);
}
.track-name,
.sub {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.track-name {
  font-size: 13px;
  font-weight: 600;
}
.sub {
  margin-top: 2px;
}
.playlist-cell {
  width: 100%;
}
.verdict {
  display: flex;
  align-items: baseline;
  gap: 0 6px;
  flex-wrap: wrap;
  &.suspicious,
  &.failed {
    color: color-mix(in srgb, var(--danger-text) 85%, var(--text-bright));
  }
  &.inconclusive {
    color: color-mix(in srgb, var(--warning-text) 64%, var(--text-bright));
  }
}
.cutoff {
  font-size: 11px;
}
.actions {
  justify-content: flex-end;
}
.pages {
  justify-content: center;
}
</style>
