<script setup lang="ts">
import { computed, ref } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { t } from '@renderer/utils/translate'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import HealthTrackActions from './HealthTrackActions.vue'
import CollectionHealthPlaylistCell from './CollectionHealthPlaylistCell.vue'
import type {
  CollectionHealthAlbumGroup,
  CollectionHealthAlbumVariant,
  CollectionHealthTrackHit
} from '@shared/collectionHealth'

const props = defineProps<{
  groups: CollectionHealthAlbumGroup[]
  ignored: CollectionHealthTrackHit[]
  busy: boolean
}>()

const emits = defineEmits<{
  (e: 'unify', group: CollectionHealthAlbumGroup, variant: CollectionHealthAlbumVariant): void
  (e: 'ignore', group: CollectionHealthAlbumGroup, variant: CollectionHealthAlbumVariant): void
  (e: 'edit', hit: CollectionHealthTrackHit): void
  (e: 'remove', hit: CollectionHealthTrackHit): void
  (e: 'locate', hit: CollectionHealthTrackHit): void
  (e: 'restore', hit: CollectionHealthTrackHit): void
}>()

const expanded = ref(new Set<string>())
const ignoredOpen = ref(false)

const variantKey = (group: CollectionHealthAlbumGroup, variant: CollectionHealthAlbumVariant) =>
  `${group.groupKey}\u0000${variant.album}`

const toggleVariant = (
  group: CollectionHealthAlbumGroup,
  variant: CollectionHealthAlbumVariant
) => {
  const key = variantKey(group, variant)
  const next = new Set(expanded.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  expanded.value = next
}

const isExpanded = (group: CollectionHealthAlbumGroup, variant: CollectionHealthAlbumVariant) =>
  expanded.value.has(variantKey(group, variant))

const displayName = (hit: CollectionHealthTrackHit) => hit.title || hit.fileName
const displayAlbum = (album: string) =>
  album.replace(/^\s+|\s+$/gu, (whitespace) =>
    Array.from(whitespace, (char) => (char === '\t' ? '⇥' : '␠')).join('')
  ) || t('collectionHealth.album.emptyAlbum')

const variantArtistsText = (variant: CollectionHealthAlbumVariant) =>
  variant.artists.length ? variant.artists.join(' / ') : t('collectionHealth.unknownArtist')

const rowKey = (hit: CollectionHealthTrackHit) => `${hit.listRoot}\u0000${hit.filePath}`

const totalHits = computed(() => props.groups.length)
</script>

<template>
  <div class="album-panel">
    <div v-if="!totalHits && !ignored.length" class="empty-state">
      {{ t('collectionHealth.album.empty') }}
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
              :title="group.displayName"
              :max-width="420"
              only-when-overflow
            >
              {{ group.displayName }}
            </bubbleBoxTrigger>
            <span class="album-count">
              {{ t('collectionHealth.album.trackCount', { count: group.trackCount }) }}
            </span>
          </div>

          <div class="variant-list">
            <div v-for="variant in group.variants" :key="variant.album" class="variant-block">
              <div class="variant-row">
                <button
                  type="button"
                  class="variant-toggle"
                  :aria-expanded="isExpanded(group, variant)"
                  @click="toggleVariant(group, variant)"
                >
                  <span class="variant-arrow" :class="{ open: isExpanded(group, variant) }">▸</span>
                  <bubbleBoxTrigger
                    tag="span"
                    class="variant-name"
                    :title="displayAlbum(variant.album)"
                    :max-width="380"
                    only-when-overflow
                  >
                    {{ displayAlbum(variant.album) }}
                  </bubbleBoxTrigger>
                  <span class="variant-count">{{
                    t('collectionHealth.album.trackCount', { count: variant.count })
                  }}</span>
                </button>
                <bubbleBoxTrigger
                  tag="span"
                  class="variant-artists"
                  :title="variantArtistsText(variant)"
                  :max-width="320"
                  only-when-overflow
                >
                  {{ variantArtistsText(variant) }}
                </bubbleBoxTrigger>
                <div class="variant-actions">
                  <button
                    v-if="group.variants.length > 1"
                    type="button"
                    class="mini-button primary"
                    :disabled="busy"
                    @click="emits('unify', group, variant)"
                  >
                    {{ t('collectionHealth.album.unifyToThis') }}
                  </button>
                  <button
                    type="button"
                    class="mini-button muted"
                    :disabled="busy"
                    @click="emits('ignore', group, variant)"
                  >
                    {{ t('collectionHealth.album.ignoreVariant', { count: variant.count }) }}
                  </button>
                </div>
              </div>

              <div v-if="isExpanded(group, variant)" class="variant-tracks">
                <div v-for="hit in variant.tracks" :key="rowKey(hit)" class="variant-track-row">
                  <div class="variant-track-info">
                    <bubbleBoxTrigger
                      tag="div"
                      class="variant-track-title"
                      :title="displayName(hit)"
                      :max-width="360"
                      only-when-overflow
                    >
                      {{ displayName(hit) }}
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
                    remove
                    :disabled="busy"
                    @locate="emits('locate', hit)"
                    @edit="emits('edit', hit)"
                    @remove="emits('remove', hit)"
                  />
                </div>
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
                  :title="displayAlbum(hit.album ?? '')"
                  :max-width="320"
                  only-when-overflow
                >
                  {{ displayAlbum(hit.album ?? '') }}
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
.album-card-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  background-color: var(--bg-elev);
  border-bottom: 1px solid var(--divider);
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
.album-count {
  font-size: 12px;
  color: var(--text-weak);
  flex-shrink: 0;
}
.variant-list {
  display: flex;
  flex-direction: column;
}
.variant-block {
  & + & {
    border-top: 1px solid var(--divider);
  }
}
.variant-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  &:hover {
    background-color: var(--hover);
  }
}
.variant-toggle {
  appearance: none;
  border: none;
  background: none;
  color: inherit;
  font-family: inherit;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1.5;
  padding: 0;
  cursor: pointer;
  font-size: 13px;
}
.variant-arrow {
  display: inline-block;
  color: var(--text-weak);
  transition: transform 0.15s ease;
  flex-shrink: 0;
  &.open {
    transform: rotate(90deg);
  }
}
.variant-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
}
.variant-count {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--text-secondary);
  background-color: var(--hover);
  border-radius: 8px;
  padding: 0 7px;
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
.variant-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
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
  &.primary {
    border-color: var(--accent);
    color: var(--accent);
    &:hover:not(:disabled) {
      color: #ffffff;
    }
  }
  &.muted {
    color: var(--text-secondary);
    border-color: transparent;
    background: transparent;
  }
}
.variant-tracks {
  padding: 2px 12px 8px 28px;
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
  color: var(--text-weak);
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
.variant-tracks {
  margin: 0 14px 10px 24px;
  border-inline-start: 2px solid var(--divider);
  background: var(--bg);
}
.variant-track-row .playlist-cell {
  max-width: 38%;
  flex-shrink: 1;
}
@media (max-width: 680px) {
  .variant-row {
    flex-wrap: wrap;
    gap: 6px;
  }
  .variant-actions {
    justify-content: flex-end;
    flex-basis: 100%;
  }
}
</style>
