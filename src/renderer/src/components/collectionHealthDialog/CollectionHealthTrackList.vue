<script setup lang="ts">
import { computed, ref } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { t } from '@renderer/utils/translate'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import HealthTrackActions from './HealthTrackActions.vue'
import CollectionHealthPlaylistCell from './CollectionHealthPlaylistCell.vue'
import type { CollectionHealthCheck, CollectionHealthTrackHit } from '@shared/collectionHealth'

const props = defineProps<{
  check: CollectionHealthCheck
  rows: CollectionHealthTrackHit[]
  ignored: CollectionHealthTrackHit[]
  showBitrate?: boolean
  showReason?: boolean
  showAutoFill?: boolean
  busy: boolean
}>()

const emits = defineEmits<{
  (e: 'ignore', hit: CollectionHealthTrackHit): void
  (e: 'restore', hit: CollectionHealthTrackHit): void
  (e: 'edit', hit: CollectionHealthTrackHit): void
  (e: 'remove', hit: CollectionHealthTrackHit): void
  (e: 'locate', hit: CollectionHealthTrackHit): void
  (e: 'autofill', hits: CollectionHealthTrackHit[]): void
}>()

const ignoredOpen = ref(false)

const displayName = (hit: CollectionHealthTrackHit) => hit.title || hit.fileName

const rowKey = (hit: CollectionHealthTrackHit) => `${hit.listRoot}\u0000${hit.filePath}`

const emptyText = computed(() => {
  if (props.check === 'lowBitrate') return t('collectionHealth.lowBitrate.empty')
  if (props.check === 'corrupt') return t('collectionHealth.corrupt.empty')
  if (props.check === 'noCover') return t('collectionHealth.noCover.empty')
  return t('collectionHealth.empty')
})

const reasonText = (hit: CollectionHealthTrackHit) => {
  if (!hit.corruptReason) return ''
  return t(`collectionHealth.corrupt.reasons.${hit.corruptReason}`)
}
</script>

<template>
  <div class="track-panel" :class="{ 'with-bitrate': showBitrate, 'with-reason': showReason }">
    <div v-if="!rows.length && !ignored.length" class="empty-state">
      {{ emptyText }}
    </div>
    <OverlayScrollbarsComponent
      v-else
      class="track-scroll"
      element="div"
      :options="{
        scrollbars: { autoHide: 'leave' as const, autoHideDelay: 50, clickScroll: true },
        overflow: { x: 'scroll', y: 'scroll' } as const
      }"
    >
      <div v-if="rows.length" class="track-list">
        <div class="track-columns" aria-hidden="true">
          <span>{{ t('collectionHealth.track') }}</span>
          <span>{{ t('collectionHealth.playlistLabel') }}</span>
          <span v-if="showBitrate">{{ t('collectionHealth.audio') }}</span>
          <span v-if="showReason">{{ t('collectionHealth.corrupt.reason') }}</span>
          <span>{{ t('collectionHealth.duration') }}</span>
          <span>{{ t('collectionHealth.actions') }}</span>
        </div>
        <div v-for="hit in rows" :key="rowKey(hit)" class="track-row">
          <div class="track-info">
            <bubbleBoxTrigger
              tag="div"
              class="track-title"
              :title="displayName(hit)"
              :max-width="360"
              only-when-overflow
            >
              {{ displayName(hit) }}
            </bubbleBoxTrigger>
            <div class="track-sub">
              <bubbleBoxTrigger
                tag="span"
                class="track-artist"
                :title="hit.artist || t('collectionHealth.unknownArtist')"
                :max-width="280"
                only-when-overflow
              >
                {{ hit.artist || t('collectionHealth.unknownArtist') }}
              </bubbleBoxTrigger>
              <span class="track-dot">·</span>
              <bubbleBoxTrigger
                tag="span"
                class="track-file"
                :title="hit.fileName"
                :max-width="360"
                only-when-overflow
              >
                {{ hit.fileName }}
              </bubbleBoxTrigger>
            </div>
          </div>
          <CollectionHealthPlaylistCell
            hide-label
            :name="hit.songListName"
            :path="hit.songListPath"
          />
          <div v-if="showBitrate" class="track-meta">
            <span v-if="showBitrate && hit.bitrate" class="bitrate-chip">
              {{ t('collectionHealth.lowBitrate.bitrateValue', { kbps: hit.bitrate }) }}
            </span>
          </div>
          <div v-if="showReason" class="track-meta">
            <span v-if="hit.corruptReason" class="reason-chip">{{ reasonText(hit) }}</span>
          </div>
          <span class="duration">{{ hit.duration || '—' }}</span>
          <HealthTrackActions
            :preview-cover="showAutoFill"
            :disabled="busy"
            ignore
            remove
            @preview="emits('autofill', [hit])"
            @locate="emits('locate', hit)"
            @edit="emits('edit', hit)"
            @ignore="emits('ignore', hit)"
            @remove="emits('remove', hit)"
          />
        </div>
      </div>

      <div v-if="ignored.length" class="ignored-section">
        <button type="button" class="ignored-toggle" @click="ignoredOpen = !ignoredOpen">
          <span class="ignored-arrow" :class="{ open: ignoredOpen }">▸</span>
          {{ t('collectionHealth.ignoredCount', { count: ignored.length }) }}
        </button>
        <div v-if="ignoredOpen" class="ignored-list">
          <div v-for="hit in ignored" :key="rowKey(hit)" class="ignored-row">
            <div class="track-info">
              <bubbleBoxTrigger
                tag="div"
                class="track-title ignored-title"
                :title="displayName(hit)"
                :max-width="360"
                only-when-overflow
              >
                {{ displayName(hit) }}
              </bubbleBoxTrigger>
            </div>
            <CollectionHealthPlaylistCell :name="hit.songListName" :path="hit.songListPath" />
            <button
              type="button"
              class="mini-button"
              :disabled="busy"
              @click="emits('restore', hit)"
            >
              {{ t('collectionHealth.restoreIgnore') }}
            </button>
          </div>
        </div>
      </div>
    </OverlayScrollbarsComponent>
  </div>
</template>

<style scoped lang="scss">
.track-panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
}
.track-scroll {
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 5px;
}
.track-list {
  display: grid;
  grid-template-columns: var(--track-columns);
  column-gap: clamp(6px, 1.4vw, 14px);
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
.track-panel {
  --track-columns: minmax(96px, 2fr) minmax(64px, 1fr) max-content max-content;
}
.track-panel.with-bitrate,
.track-panel.with-reason {
  --track-columns: minmax(96px, 2fr) minmax(64px, 1fr) max-content max-content max-content;
}
.reason-chip {
  font-size: 12px;
  padding: 1px 8px;
  border-radius: 9px;
  color: var(--danger-text);
  background-color: color-mix(in srgb, var(--danger-text) 10%, transparent);
}
.track-columns,
.track-row {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
  align-items: center;
  padding: 9px 12px;
}
.track-columns {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--bg);
  font-size: 11px;
  color: var(--text-secondary);
  border-bottom: 1px solid var(--divider);
}
.track-columns > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.track-columns > :last-child {
  text-align: end;
}
.track-row {
  min-height: 49px;
}
.track-row:not(:last-child) {
  border-bottom: 1px solid var(--divider);
}
.track-row:hover {
  background: color-mix(in srgb, var(--hover) 40%, transparent);
}
.track-row .playlist-cell {
  width: auto;
  min-width: 0;
}
.track-row .duration {
  text-align: start;
  font-variant-numeric: tabular-nums;
}
.track-row .track-title {
  font-weight: 600;
}
.track-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.track-title {
  font-size: 13px;
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.track-sub {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 12px;
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
}
.track-artist,
.track-file {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.track-file {
  color: var(--text-weak);
}
.track-dot {
  color: var(--text-weak);
  flex-shrink: 0;
}
.track-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.bitrate-chip {
  font-size: 12px;
  padding: 1px 8px;
  border-radius: 9px;
  color: var(--warning-text);
  background-color: color-mix(in srgb, var(--warning-text) 10%, transparent);
}
.duration {
  font-size: 12px;
  color: var(--text-weak);
  min-width: 36px;
  text-align: right;
}
.mini-button {
  appearance: none;
  border: 1px solid var(--border);
  background-color: var(--bg);
  color: var(--text);
  font-family: inherit;
  font-size: 12px;
  border-radius: 4px;
  padding: 3px 8px;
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
}
.ignored-section {
  border-top: 1px solid var(--border);
  padding: 6px 10px 10px;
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
  gap: 12px;
  padding: 5px 0;
  border-top: 1px dashed var(--divider);
}
.ignored-title {
  color: var(--text-secondary);
}
</style>
