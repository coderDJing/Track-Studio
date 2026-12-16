<script setup lang="ts">
import { computed, ref } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { t } from '@renderer/utils/translate'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import HealthTrackActions from './HealthTrackActions.vue'
import CollectionHealthPlaylistCell from './CollectionHealthPlaylistCell.vue'
import type {
  CollectionHealthIncompleteAlbum,
  CollectionHealthIncompleteAlbumTrack,
  CollectionHealthTrackHit
} from '@shared/collectionHealth'

const props = defineProps<{
  groups: CollectionHealthIncompleteAlbum[]
  ignored: CollectionHealthTrackHit[]
  busy: boolean
}>()

const emits = defineEmits<{
  (e: 'ignore', group: CollectionHealthIncompleteAlbum): void
  (e: 'edit', hit: CollectionHealthTrackHit): void
  (e: 'locate', hit: CollectionHealthTrackHit): void
  (e: 'restore', hit: CollectionHealthTrackHit): void
}>()

const expanded = ref(new Set<string>())
const ignoredOpen = ref(false)

const toggle = (groupKey: string) => {
  const next = new Set(expanded.value)
  if (next.has(groupKey)) next.delete(groupKey)
  else next.add(groupKey)
  expanded.value = next
}

const displayName = (hit: { title?: string; fileName: string }) => hit.title || hit.fileName
const rowKey = (hit: { listRoot: string; filePath: string }) =>
  `${hit.listRoot}\u0000${hit.filePath}`

const artistText = (group: CollectionHealthIncompleteAlbum) =>
  group.albumArtist || t('collectionHealth.unknownArtist')

const countText = (group: CollectionHealthIncompleteAlbum) => {
  const count = t('collectionHealth.incompleteAlbum.onHand', { count: group.trackCount })
  if (group.discNo === null) return count
  return `${count} · ${t('collectionHealth.incompleteAlbum.disc', { disc: group.discNo })}`
}

const missingText = (trackNo: number, title?: string) =>
  title
    ? t('collectionHealth.incompleteAlbum.missingNamed', { number: trackNo, title })
    : t('collectionHealth.incompleteAlbum.missingNumber', { number: trackNo })

const ownedText = (hit: CollectionHealthIncompleteAlbumTrack) => {
  const name = displayName(hit)
  return hit.trackNo ? `${hit.trackNo} · ${name}` : name
}

const totalHits = computed(() => props.groups.length)
</script>

<template>
  <div class="album-panel">
    <div v-if="!totalHits && !ignored.length" class="empty-state">
      {{ t('collectionHealth.incompleteAlbum.empty') }}
    </div>
    <OverlayScrollbarsComponent
      v-else
      class="album-scroll"
      element="div"
      :options="{
        scrollbars: { autoHide: 'leave' as const, autoHideDelay: 50, clickScroll: true },
        overflow: { x: 'hidden', y: 'scroll' } as const
      }"
    >
      <div class="album-list">
        <div v-for="group in groups" :key="group.groupKey" class="album-card">
          <div class="album-card-header">
            <bubbleBoxTrigger
              tag="div"
              class="album-name"
              :title="group.album"
              :max-width="420"
              only-when-overflow
            >
              {{ group.album }}
            </bubbleBoxTrigger>
            <span class="album-count">{{ countText(group) }}</span>
          </div>
          <div class="variant-row summary-row">
            <bubbleBoxTrigger
              tag="span"
              class="variant-artists"
              :title="artistText(group)"
              :max-width="320"
              only-when-overflow
            >
              {{ artistText(group) }}
            </bubbleBoxTrigger>
            <button
              type="button"
              class="mini-button muted"
              :disabled="busy || !group.tracks.length"
              @click="emits('ignore', group)"
            >
              {{
                t('collectionHealth.incompleteAlbum.ignoreAlbum', { count: group.tracks.length })
              }}
            </button>
          </div>
          <p v-if="group.shortfall > 0" class="shortfall">
            {{
              t('collectionHealth.incompleteAlbum.trackTotalShort', {
                total: group.trackTotal,
                count: (group.trackTotal ?? 0) - group.shortfall
              })
            }}
          </p>
          <div v-if="group.missing.length" class="missing-list">
            <div v-for="item in group.missing" :key="item.trackNo" class="missing-row">
              {{ missingText(item.trackNo, item.title) }}
            </div>
          </div>
          <div v-if="group.tracks.length" class="owned-block">
            <button
              type="button"
              class="variant-toggle"
              :aria-expanded="expanded.has(group.groupKey)"
              @click="toggle(group.groupKey)"
            >
              <span class="variant-arrow" :class="{ open: expanded.has(group.groupKey) }">▸</span>
              {{ t('collectionHealth.incompleteAlbum.owned') }}
            </button>
            <div v-if="expanded.has(group.groupKey)" class="variant-tracks">
              <div v-for="hit in group.tracks" :key="rowKey(hit)" class="variant-track-row">
                <div class="variant-track-info">
                  <bubbleBoxTrigger
                    tag="div"
                    class="variant-track-title"
                    :title="ownedText(hit)"
                    :max-width="360"
                    only-when-overflow
                  >
                    {{ ownedText(hit) }}
                  </bubbleBoxTrigger>
                  <bubbleBoxTrigger
                    tag="span"
                    class="variant-track-sub"
                    :title="hit.artist || t('collectionHealth.unknownArtist')"
                    :max-width="320"
                    only-when-overflow
                  >
                    {{ hit.artist || t('collectionHealth.unknownArtist') }}
                  </bubbleBoxTrigger>
                </div>
                <CollectionHealthPlaylistCell :name="hit.songListName" :path="hit.songListPath" />
                <HealthTrackActions
                  :disabled="busy"
                  @locate="emits('locate', hit)"
                  @edit="emits('edit', hit)"
                />
              </div>
            </div>
          </div>
        </div>

        <div v-if="ignored.length" class="ignored-section">
          <button type="button" class="ignored-toggle" @click="ignoredOpen = !ignoredOpen">
            <span class="ignored-arrow" :class="{ open: ignoredOpen }">▸</span>
            {{ t('collectionHealth.ignoredCount', { count: ignored.length }) }}
          </button>
          <div v-if="ignoredOpen" class="ignored-list">
            <div v-for="hit in ignored" :key="rowKey(hit)" class="ignored-row">
              <div class="variant-track-info">
                <bubbleBoxTrigger
                  tag="div"
                  class="variant-track-title ignored-title"
                  :title="displayName(hit)"
                  :max-width="360"
                  only-when-overflow
                >
                  {{ displayName(hit) }}
                </bubbleBoxTrigger>
                <bubbleBoxTrigger
                  tag="span"
                  class="variant-track-sub"
                  :title="hit.album || hit.fileName"
                  :max-width="320"
                  only-when-overflow
                >
                  {{ hit.album || hit.fileName }}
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
      </div>
    </OverlayScrollbarsComponent>
  </div>
</template>

<style scoped lang="scss">
.album-panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
}
.album-scroll {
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
.album-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-bottom: 8px;
}
.album-card {
  border-top: 2px solid var(--border);
  background-color: var(--bg-elev);
  overflow: hidden;
}
.album-card-header,
.summary-row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.album-card-header {
  padding: 12px 14px 4px;
}
.summary-row {
  padding: 0 14px 10px;
}
.album-name {
  font-size: 17px;
  font-weight: 600;
  color: var(--text);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.album-count,
.variant-artists,
.shortfall,
.missing-row,
.variant-track-sub {
  color: var(--text-weak);
}
.album-count {
  font-size: 12px;
  flex-shrink: 0;
}
.variant-artists {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.shortfall,
.missing-list {
  margin: 0 14px 8px;
}
.shortfall,
.missing-row {
  font-size: 12px;
  line-height: 1.5;
}
.missing-row {
  color: var(--text);
}
.owned-block {
  border-top: 1px solid var(--divider);
}
.variant-toggle,
.ignored-toggle,
.mini-button {
  appearance: none;
  font-family: inherit;
  cursor: pointer;
}
.variant-toggle,
.ignored-toggle {
  border: none;
  background: none;
  color: var(--text-secondary);
  display: flex;
  align-items: center;
  gap: 6px;
}
.variant-toggle {
  width: 100%;
  padding: 8px 14px;
  font-size: 12px;
  &:hover {
    color: var(--text);
    background-color: var(--hover);
  }
}
.variant-arrow,
.ignored-arrow {
  display: inline-block;
  color: var(--text-weak);
  transition: transform 0.15s ease;
  &.open {
    transform: rotate(90deg);
  }
}
.mini-button {
  border: 1px solid var(--border);
  background-color: var(--bg);
  color: var(--text);
  font-size: 12px;
  border-radius: 4px;
  padding: 3px 8px;
  flex-shrink: 0;
  &:hover:not(:disabled) {
    color: #ffffff;
    border-color: var(--accent);
    background-color: var(--accent);
  }
  &.muted {
    color: var(--text-secondary);
    border-color: transparent;
    background: transparent;
  }
  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
}
.variant-tracks {
  margin: 0 14px 10px 24px;
  padding: 2px 12px 8px 28px;
  border-inline-start: 2px solid var(--divider);
  background: var(--bg);
  display: flex;
  flex-direction: column;
}
.variant-track-row,
.ignored-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 0;
}
.variant-track-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.variant-track-title {
  font-size: 12px;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.variant-track-sub {
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ignored-title {
  color: var(--text-secondary);
}
.ignored-section {
  border-top: 1px solid var(--border);
  padding: 6px 2px 4px;
}
.ignored-toggle {
  font-size: 12px;
  padding: 4px 0;
  &:hover {
    color: var(--text);
  }
}
.variant-track-row .playlist-cell {
  max-width: 38%;
  flex-shrink: 1;
}
</style>
