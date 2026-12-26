<script setup lang="ts">
import SingleRadioGroup from '../singleRadioGroup.vue'
import { computed, ref, watch } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { t } from '@renderer/utils/translate'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { planDuplicateCues } from '@shared/duplicateCueMerge'
import { recommendDuplicateKeep } from '@shared/collectionHealthRank'
import { detectAudioQualityForFile } from '@renderer/utils/audioQualityActions'
import HealthTrackActions from './HealthTrackActions.vue'
import CollectionHealthPlaylistCell from './CollectionHealthPlaylistCell.vue'
import type {
  CollectionHealthDuplicateConfidence,
  CollectionHealthDuplicateGroup,
  CollectionHealthDuplicateTrack,
  CollectionHealthTrackRef,
  CollectionHealthTrackHit
} from '@shared/collectionHealth'
import {
  isCurrentRendererWindowsPathPlatform,
  normalizeFilePathForComparison
} from '@shared/filePathComparison'

const props = defineProps<{
  keepers: Map<string, string>
  qualityRunning: boolean
  heldPaths: string[]
  groups: CollectionHealthDuplicateGroup[]
  ignored: CollectionHealthTrackHit[]
  busy: boolean
}>()

const emits = defineEmits<{
  (e: 'scanQuality', tracks: CollectionHealthTrackRef[]): void
  (e: 'remove', group: CollectionHealthDuplicateGroup, keepFilePath: string): void
  (e: 'mark', group: CollectionHealthDuplicateGroup): void
  (
    e: 'mergeSure',
    jobs: Array<{ group: CollectionHealthDuplicateGroup; keepFilePath: string }>
  ): void
  (e: 'ignore', hit: CollectionHealthDuplicateTrack): void
  (e: 'edit', hit: CollectionHealthTrackHit): void
  (e: 'locate', hit: CollectionHealthTrackHit): void
  (e: 'restore', hit: CollectionHealthTrackHit): void
}>()

const recommendations = computed(
  () => new Map(props.groups.map((group) => [group.groupId, recommendDuplicateKeep(group.tracks)]))
)
const scanTargets = (groups: CollectionHealthDuplicateGroup[]) =>
  groups.flatMap((group) =>
    group.tracks
      .filter((track) => !track.quality || track.qualityFailed)
      .map(({ listRoot, filePath }) => ({ listRoot, filePath }))
  )
const targets = computed(() => scanTargets(props.groups))
const scanHint = computed(() =>
  props.qualityRunning
    ? t('collectionHealth.copyQuality.running')
    : props.busy
      ? t('collectionHealth.busy')
      : t('collectionHealth.copyQuality.scanHint')
)
const qualityHint = (track: CollectionHealthDuplicateTrack) => {
  const result = track.quality
  if (!result || track.qualityFailed) return t('audioQuality.retry')
  return [
    ...result.checks
      .filter((c) => c.verdict !== 'notApplicable')
      .map((c) => t('audioQuality.msg.' + c.messageCode)),
    typeof result.cutoffHz === 'number'
      ? t('collectionHealth.copyQuality.cutoff', { khz: (result.cutoffHz / 1000).toFixed(1) })
      : '',
    t('collectionHealth.copyQuality.details')
  ]
    .filter(Boolean)
    .join('\n')
}
const qualityLabel = (track: CollectionHealthDuplicateTrack) => {
  const result = track.quality
  if (!result || track.qualityFailed) return t('collectionHealth.copyQuality.failed')
  const failed = result.checks.filter((c) => c.verdict === 'fail')
  return failed.length
    ? t('collectionHealth.copyQuality.suspicious', {
        kind: failed.map((c) => t('audioQuality.kind.' + c.kind)).join(' · ')
      })
    : t('collectionHealth.copyQuality.' + result.overall)
}
const openQuality = (track: CollectionHealthDuplicateTrack) => {
  if (track.qualityFailed) {
    if (!props.busy && !props.qualityRunning) {
      emits('scanQuality', [{ listRoot: track.listRoot, filePath: track.filePath }])
    }
    return
  }
  void detectAudioQualityForFile({ filePath: track.filePath, songTitle: displayName(track) })
}
const ignoredOpen = ref(false)
const filters = ['all', 'sure', 'likely', 'versions', 'undecided'] as const
const showHeld = ref(false)
const filter = ref<(typeof filters)[number]>('all')
const setFilter = (value: (typeof filters)[number]) => {
  showHeld.value = false
  filter.value = value
}

const confidenceLabel = (confidence: CollectionHealthDuplicateConfidence) => {
  if (confidence === 'sure') return t('collectionHealth.duplicates.sure')
  if (confidence === 'likely') return t('collectionHealth.duplicates.likely')
  return t('collectionHealth.duplicates.versions')
}

const filterLabel = (item: (typeof filters)[number]) =>
  item === 'all'
    ? t('collectionHealth.duplicates.filterAll')
    : item === 'undecided'
      ? t('collectionHealth.copyQuality.undecided')
      : confidenceLabel(item)

const confidenceHint = (group: CollectionHealthDuplicateGroup) => {
  if (group.confidence === 'sure') return t('collectionHealth.duplicates.sureHint')
  if (group.confidence === 'versions') return t('collectionHealth.duplicates.versionsHint')
  if (group.fingerprintVariant) return t('collectionHealth.copyQuality.variant')
  if (group.durationSpreadSeconds == null) return t('collectionHealth.duplicates.likelyUnknown')
  return t('collectionHealth.duplicates.likelyHint', {
    seconds: Math.max(1, Math.round(group.durationSpreadSeconds))
  })
}

const filePathKey = (value: string) =>
  normalizeFilePathForComparison(value, isCurrentRendererWindowsPathPlatform())

const keeperTrackOf = (group: CollectionHealthDuplicateGroup) => {
  const stored = props.keepers.get(group.groupId)
  if (stored) {
    const storedKey = filePathKey(stored)
    const manual = group.tracks.find((track) => filePathKey(track.filePath) === storedKey)
    if (manual) return manual
  }
  const index = recommendations.value.get(group.groupId)?.index
  return index == null ? undefined : group.tracks[index]
}
const keeperOf = (group: CollectionHealthDuplicateGroup) => keeperTrackOf(group)?.filePath || ''
const reviewHint = (group: CollectionHealthDuplicateGroup) =>
  props.qualityRunning
    ? t('collectionHealth.copyQuality.running')
    : props.busy
      ? t('collectionHealth.busy')
      : !keeperOf(group)
        ? t('collectionHealth.copyQuality.choose')
        : ''
const undecided = computed(() =>
  props.groups.filter((group) => recommendations.value.get(group.groupId)?.index == null)
)

const summaries = computed(
  () =>
    new Map(
      visibleGroups.value.map((group) => {
        const keep = keeperTrackOf(group)
        const plan = keep && planDuplicateCues([keep, ...group.tracks.filter((t) => t !== keep)])
        return [
          group.groupId,
          {
            count: plan ? plan.additions.length + plan.conflicts.length : 0,
            show: group.tracks.some(
              (t) => !t.cues || t.cues.hotCues.length || t.cues.memoryCues.length
            )
          }
        ]
      })
    )
)
const setKeeper = (group: CollectionHealthDuplicateGroup, filePath: string) => {
  if (props.busy) return
  props.keepers.set(group.groupId, filePath)
}

const displayName = (track: { title?: string; fileName: string }) => track.title || track.fileName

const rowKey = (track: { listRoot: string; filePath: string }) =>
  `${track.listRoot}\u0000${track.filePath}`

const formatSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  const mb = bytes / (1024 * 1024)
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}

const totalGroups = computed(() => props.groups.length)
const held = computed(() => {
  const paths = new Set(props.heldPaths.map(filePathKey))
  return props.groups.filter((g) =>
    g.tracks.some((track) => paths.has(filePathKey(track.filePath)))
  )
})
watch(
  () => held.value.length,
  (count) => {
    if (!count) showHeld.value = false
  }
)
const visibleGroups = computed(() =>
  showHeld.value && held.value.length
    ? held.value
    : filter.value === 'all'
      ? props.groups
      : filter.value === 'undecided'
        ? undecided.value
        : props.groups.filter((group) => group.confidence === filter.value)
)
const sureJobs = computed(() =>
  props.groups
    .filter((group) => group.confidence === 'sure' && group.tracks.length > 1 && keeperOf(group))
    .map((group) => ({ group, keepFilePath: keeperOf(group) }))
)
const mergeSureDisabledHint = computed(() => {
  if (props.qualityRunning) return t('collectionHealth.copyQuality.running')
  if (props.busy) return t('collectionHealth.busy')
  if (!sureJobs.value.length) return t('collectionHealth.cues.applyDisabledBatchEmpty')
  return ''
})
const filterCounts = computed(() => ({
  undecided: undecided.value.length,
  all: props.groups.length,
  sure: props.groups.filter((group) => group.confidence === 'sure').length,
  likely: props.groups.filter((group) => group.confidence === 'likely').length,
  versions: props.groups.filter((group) => group.confidence === 'versions').length
}))

const toTrackHit = (track: CollectionHealthDuplicateTrack): CollectionHealthTrackHit => ({
  kind: 'track',
  listRoot: track.listRoot,
  filePath: track.filePath,
  fileName: track.fileName,
  title: track.title,
  artist: track.artist,
  album: track.album,
  duration: track.duration,
  bitrate: track.bitrate,
  songListName: track.songListName,
  songListPath: track.songListPath,
  songListUuid: track.songListUuid
})
</script>

<template>
  <div class="duplicate-panel">
    <div v-if="totalGroups" class="duplicate-toolbar">
      <bubbleBoxTrigger
        v-if="targets.length || qualityRunning"
        tag="span"
        class="toolbar-action-anchor scan"
        :title="scanHint"
      >
        <button
          type="button"
          class="mini-button"
          :disabled="busy || qualityRunning || !targets.length"
          @click="emits('scanQuality', targets)"
        >
          {{
            qualityRunning
              ? t('collectionHealth.copyQuality.scanning')
              : t('collectionHealth.copyQuality.scanAll', { count: targets.length })
          }}
        </button>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger tag="span" class="toolbar-action-anchor" :title="mergeSureDisabledHint">
        <button
          type="button"
          class="mini-button accent"
          :disabled="busy || qualityRunning || !sureJobs.length"
          @click="emits('mergeSure', sureJobs)"
        >
          {{ t('collectionHealth.duplicates.mergeSure', { count: sureJobs.length }) }}
        </button>
      </bubbleBoxTrigger>
      <div class="filter-row">
        <button
          v-if="held.length"
          type="button"
          class="filter-chip"
          :class="{ active: showHeld }"
          :aria-pressed="showHeld"
          :disabled="busy"
          @click="showHeld = true"
        >
          {{ t('collectionHealth.cues.showHeld') }}
        </button>
        <button
          v-for="item in filters"
          :key="item"
          type="button"
          class="filter-chip"
          :class="{ active: !showHeld && filter === item }"
          :aria-pressed="!showHeld && filter === item"
          :disabled="busy"
          @click="setFilter(item)"
        >
          {{ filterLabel(item) }}
          {{ filterCounts[item] }}
        </button>
      </div>
    </div>
    <div v-if="!totalGroups" class="empty-state">
      {{ t('collectionHealth.duplicates.empty') }}
    </div>
    <div v-else-if="!visibleGroups.length" class="empty-state">
      {{ t('collectionHealth.duplicates.filterEmpty') }}
    </div>
    <OverlayScrollbarsComponent
      v-else
      class="duplicate-scroll"
      element="div"
      :options="{
        scrollbars: { autoHide: 'leave' as const, autoHideDelay: 50, clickScroll: true },
        overflow: { x: 'hidden', y: 'scroll' } as const
      }"
    >
      <div class="duplicate-list">
        <div v-for="group in visibleGroups" :key="group.groupId" class="duplicate-card">
          <div class="duplicate-card-header">
            <span class="confidence-chip" :class="group.confidence">
              {{ confidenceLabel(group.confidence) }}
            </span>
            <bubbleBoxTrigger
              tag="strong"
              class="duplicate-title"
              :title="displayName(group.tracks[0])"
              only-when-overflow
              >{{ displayName(group.tracks[0]) }}</bubbleBoxTrigger
            >
            <span class="duplicate-hint">{{ confidenceHint(group) }}</span>
          </div>

          <div class="duplicate-tracks">
            <div
              v-for="(track, index) in group.tracks"
              :key="rowKey(track)"
              class="duplicate-track"
              :class="{ keeper: keeperTrackOf(group) === track, 'is-busy': busy }"
              @click="setKeeper(group, track.filePath)"
            >
              <SingleRadioGroup
                class="keeper-radio"
                :model-value="keeperOf(group)"
                :name="'keeper-' + group.groupId"
                :disabled="busy"
                :options="[
                  {
                    value: track.filePath,
                    label: t('collectionHealth.cues.keepNamed', {
                      name: track.fileName,
                      path: track.songListPath
                    })
                  }
                ]"
                @update:model-value="setKeeper(group, $event)"
              >
                <template #option="{ opt }"
                  ><span class="keeper-label">{{ opt.label }}</span></template
                >
              </SingleRadioGroup>
              <div class="duplicate-info">
                <bubbleBoxTrigger
                  tag="div"
                  class="duplicate-name"
                  :title="track.filePath"
                  :max-width="380"
                >
                  {{ track.fileName }}
                </bubbleBoxTrigger>
                <div class="duplicate-sub">
                  <bubbleBoxTrigger
                    tag="span"
                    class="duplicate-artist"
                    :title="track.artist || t('collectionHealth.unknownArtist')"
                    :max-width="280"
                    only-when-overflow
                  >
                    {{ track.artist || t('collectionHealth.unknownArtist') }}
                  </bubbleBoxTrigger>
                  <span
                    v-if="recommendations.get(group.groupId)?.index === index"
                    class="recommended"
                    >{{
                      recommendations.get(group.groupId)?.reason === 'specs'
                        ? t('collectionHealth.copyQuality.bySpecs')
                        : t('collectionHealth.duplicates.recommended')
                    }}</span
                  >
                </div>
              </div>
              <CollectionHealthPlaylistCell :name="track.songListName" :path="track.songListPath" />
              <div class="duplicate-meta">
                <bubbleBoxTrigger
                  v-if="track.quality || track.qualityFailed"
                  tag="button"
                  type="button"
                  class="quality-label"
                  :class="track.qualityFailed ? 'failed' : track.quality?.overall"
                  :title="
                    track.qualityFailed && (qualityRunning || busy) ? scanHint : qualityHint(track)
                  "
                  :disabled="track.qualityFailed && (qualityRunning || busy)"
                  wrapper-tag="span"
                  :max-width="360"
                  @click.stop="openQuality(track)"
                  >{{ qualityLabel(track) }}</bubbleBoxTrigger
                >
                <div class="audio-spec">
                  <span v-if="track.bitrate" class="meta-chip">{{ track.bitrate }} kbps</span>
                  <span v-if="formatSize(track.size)" class="meta-chip">{{
                    formatSize(track.size)
                  }}</span>
                  <span v-if="track.duration" class="meta-duration">{{ track.duration }}</span>
                </div>
                <span v-if="summaries.get(group.groupId)?.show" class="cue-counts">{{
                  track.cues
                    ? t('collectionHealth.cues.counts', {
                        hot: track.cues.hotCues.length,
                        memory: track.cues.memoryCues.length
                      })
                    : t('collectionHealth.cues.unknown')
                }}</span>
              </div>
              <HealthTrackActions
                class="duplicate-actions"
                :ignore="group.tracks.length > 2"
                :disabled="busy || qualityRunning"
                @click.stop
                @locate="emits('locate', toTrackHit(track))"
                @edit="emits('edit', toTrackHit(track))"
                @ignore="emits('ignore', track)"
              />
            </div>
          </div>

          <div class="duplicate-footer">
            <div class="reason" :class="{ pending: !keeperOf(group) }">
              <span>{{
                t(
                  'collectionHealth.copyQuality.reason.' +
                    recommendations.get(group.groupId)?.reason
                )
              }}</span>
              <span v-if="keepers.has(group.groupId)" class="selection">{{
                t('collectionHealth.copyQuality.manual')
              }}</span>
              <span v-else-if="!keeperOf(group)">{{
                t('collectionHealth.copyQuality.choose')
              }}</span>
            </div>
            <bubbleBoxTrigger
              v-if="group.tracks.some((t) => !t.quality || t.qualityFailed)"
              tag="span"
              class="footer-action"
              :title="scanHint"
            >
              <button
                type="button"
                class="mini-button"
                :disabled="busy || qualityRunning"
                @click="emits('scanQuality', scanTargets([group]))"
              >
                {{ t('collectionHealth.copyQuality.scanGroup') }}
              </button>
            </bubbleBoxTrigger>
            <button
              type="button"
              class="mini-button muted"
              :disabled="busy || qualityRunning"
              @click="emits('mark', group)"
            >
              {{
                group.confidence === 'versions'
                  ? t('collectionHealth.duplicates.markVersions')
                  : t('collectionHealth.duplicates.markNotDuplicate')
              }}
            </button>
            <bubbleBoxTrigger tag="span" class="footer-action" :title="reviewHint(group)">
              <button
                type="button"
                class="mini-button review-group"
                :disabled="busy || qualityRunning || !keeperOf(group)"
                @click="emits('remove', group, keeperOf(group))"
              >
                {{
                  summaries.get(group.groupId)?.count
                    ? t('collectionHealth.cues.difference', {
                        count: summaries.get(group.groupId)?.count
                      })
                    : t('collectionHealth.cues.review')
                }}
              </button>
            </bubbleBoxTrigger>
          </div>
        </div>

        <div v-if="ignored.length" class="ignored-section">
          <button type="button" class="ignored-toggle" @click="ignoredOpen = !ignoredOpen">
            <span class="ignored-arrow" :class="{ open: ignoredOpen }">▸</span>
            {{ t('collectionHealth.ignoredCount', { count: ignored.length }) }}
          </button>
          <div v-if="ignoredOpen" class="ignored-list">
            <div v-for="hit in ignored" :key="rowKey(hit)" class="ignored-row">
              <div class="duplicate-info">
                <bubbleBoxTrigger
                  tag="div"
                  class="duplicate-name ignored-name"
                  :title="displayName(hit)"
                  :max-width="360"
                  only-when-overflow
                >
                  {{ displayName(hit) }}
                </bubbleBoxTrigger>
                <div class="duplicate-sub">
                  <bubbleBoxTrigger
                    tag="span"
                    class="duplicate-artist"
                    :title="hit.artist || t('collectionHealth.unknownArtist')"
                    :max-width="280"
                    only-when-overflow
                  >
                    {{ hit.artist || t('collectionHealth.unknownArtist') }}
                  </bubbleBoxTrigger>
                </div>
              </div>
              <CollectionHealthPlaylistCell :name="hit.songListName" :path="hit.songListPath" />
              <button
                type="button"
                class="mini-button"
                :disabled="busy || qualityRunning"
                @click="emits('restore', hit)"
              >
                {{ t('collectionHealth.restoreIgnore') }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </OverlayScrollbarsComponent>
  </div>
</template>

<style scoped lang="scss">
.duplicate-panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
}
.duplicate-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 10px;
  flex-wrap: wrap;
}
.filter-row {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.filter-chip {
  appearance: none;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text-secondary);
  font-family: inherit;
  font-size: 12px;
  border-radius: 999px;
  padding: 3px 8px;
  cursor: pointer;
  &.active {
    color: var(--text);
    border-color: var(--accent);
    background-color: var(--hover);
  }
  &:disabled {
    opacity: 0.45;
    cursor: default;
    pointer-events: none;
  }
}
.confidence-chip {
  flex-shrink: 0;
  font-size: 11px;
  border-radius: 8px;
  padding: 1px 7px;
  color: var(--text-secondary);
  background-color: var(--hover);
  &.sure {
    color: var(--success-text);
  }
  &.likely {
    color: color-mix(in srgb, var(--warning-text) 64%, var(--text-bright));
  }
}
.duplicate-scroll {
  flex: 1;
  min-height: 0;
}
.empty-state {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-weak);
  font-size: 13px;
  padding: 40px 0;
}
.duplicate-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-bottom: 8px;
}
.duplicate-card {
  border-top: 2px solid var(--divider);
  background: var(--bg-elev);
}
.duplicate-card-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 9px;
  padding: 10px 12px 8px;
}
.duplicate-title {
  order: -1;
  min-width: 0;
  max-width: 100%;
  font-size: 16px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 650;
}
.duplicate-hint {
  margin-left: auto;
  font-size: 12px;
  color: var(--text-secondary);
}
.duplicate-track {
  display: grid;
  grid-template-columns: 22px minmax(0, 1.3fr) minmax(0, 0.8fr) minmax(0, 1fr) max-content;
  gap: 12px;
  align-items: center;
  min-height: 48px;
  padding: 6px 12px;
  border-top: 1px solid var(--divider);
  cursor: pointer;
}
.duplicate-track.is-busy {
  cursor: default;
}
.duplicate-track:hover {
  background: var(--bg);
}
.duplicate-track.keeper {
  background: color-mix(in srgb, var(--accent) 7%, var(--bg-elev));
  box-shadow: inset 2px 0 var(--accent);
}
.duplicate-track .playlist-cell {
  width: auto;
}
.keeper-radio :deep(.radio) {
  padding-inline: 0;
  justify-content: center;
}
.keeper-radio :deep(.dot) {
  flex-shrink: 0;
}
.keeper-radio:focus-within {
  outline: 2px solid var(--accent);
}
.keeper-radio {
  flex-shrink: 0;
}
.keeper-label {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.duplicate-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.duplicate-name {
  font-size: 13px;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.duplicate-sub {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--text-secondary);
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
}
.duplicate-artist {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.recommended {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--accent-text);
  font-weight: 550;
}
.duplicate-meta {
  display: grid;
  gap: 3px;
  font-variant-numeric: tabular-nums;
}
.audio-spec {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  font-size: 12px;
  color: var(--text);
}
.cue-counts {
  font-size: 11px;
  color: var(--text-secondary);
}
.duplicate-actions {
  justify-self: end;
}
.duplicate-footer {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  padding: 8px 12px;
  border-top: 1px solid var(--divider);
}
.mini-button {
  appearance: none;
  border: 1px solid var(--border);
  background-color: var(--bg);
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  border-radius: 4px;
  padding: 3px 9px;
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
    color: var(--accent);
    border-color: var(--accent);
  }
  &.danger {
    color: var(--danger-text);
    border-color: var(--danger-text);
    &:hover:not(:disabled) {
      color: #ffffff;
      background-color: var(--danger-text);
      border-color: var(--danger-text);
    }
  }
}
.ignored-section {
  border-top: 1px solid var(--border);
  padding: 6px 2px 4px;
}
.ignored-toggle {
  appearance: none;
  border: none;
  background: none;
  color: var(--text-secondary);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  padding: 4px 0;
  display: flex;
  align-items: center;
  gap: 6px;
  &:hover {
    color: var(--text);
  }
}
.ignored-arrow {
  display: inline-block;
  transition: transform 0.15s ease;
  &.open {
    transform: rotate(90deg);
  }
}
.ignored-list {
  display: flex;
  flex-direction: column;
}
.ignored-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 0;
}
.ignored-name {
  color: var(--text-secondary);
}
.mini-button.review-group {
  border-color: transparent;
  color: var(--text);
  background: var(--hover);
  font-weight: 600;
}
.duplicate-footer {
  padding: 6px 12px;
}
.duplicate-toolbar .toolbar-action-anchor {
  order: 2;
  display: inline-flex;
}
.duplicate-toolbar .scan {
  order: 1;
  margin-left: auto;
}
.reason {
  flex: 1 1 220px;
  font-size: 12px;
  color: var(--text-secondary);
  display: flex;
  flex-wrap: wrap;
  gap: 2px 6px;
  &.pending {
    color: color-mix(in srgb, var(--warning-text) 64%, var(--text-bright));
  }
}
.selection {
  color: var(--accent-text);
}
.footer-action {
  display: inline-flex;
}
.quality-label {
  padding: 0;
  border: none;
  background: none;
  text-align: left;
  font: inherit;
  font-size: 12px;
  justify-self: start;
  cursor: pointer;
  color: color-mix(in srgb, var(--warning-text) 64%, var(--text-bright));
  &.looksOk {
    color: color-mix(in srgb, var(--success-text) 80%, var(--text-bright));
  }
  &.suspicious {
    color: color-mix(in srgb, var(--danger-text) 85%, var(--text-bright));
  }
  &:disabled {
    pointer-events: none;
    opacity: 0.55;
  }
  &:hover {
    text-decoration: underline;
  }
}
.quality-label:focus-visible,
.mini-button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.duplicate-toolbar .accent {
  background: var(--accent);
  color: white;
}
.filter-row {
  min-width: 0;
}
@media (max-width: 760px) {
  .duplicate-footer {
    flex-wrap: wrap;
  }
  .duplicate-hint {
    margin-left: 0;
  }
}
</style>
