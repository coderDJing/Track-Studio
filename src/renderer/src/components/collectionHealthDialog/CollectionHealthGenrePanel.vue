<script setup lang="ts">
import { reactive } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { t } from '@renderer/utils/translate'
import type { CollectionHealthGenreGroup } from '@shared/collectionHealth'
import SingleRadioGroup from '../singleRadioGroup.vue'
import CollectionHealthPlaylistCell from './CollectionHealthPlaylistCell.vue'

defineProps<{ groups: CollectionHealthGenreGroup[]; busy: boolean }>()
const emit = defineEmits<{ apply: [group: CollectionHealthGenreGroup, genre: string] }>()
const openGroups = reactive(new Set<string>())
const openVariants = reactive(new Set<string>())
function trackExpansion(event: Event, expanded: Set<string>, key: string) {
  if ((event.currentTarget as HTMLDetailsElement).open) expanded.add(key)
  else expanded.delete(key)
}

const choices = reactive(new Map<string, string>())
const selected = (g: CollectionHealthGenreGroup) =>
  g.variants.find((v) => v.genre === choices.get(g.groupKey)) ?? g.variants[0]
</script>

<template>
  <div v-if="!groups.length" class="empty">{{ t('collectionHealth.genre.empty') }}</div>
  <OverlayScrollbarsComponent
    v-else
    class="genre-panel"
    element="div"
    :options="{
      scrollbars: { autoHide: 'leave' as const, autoHideDelay: 50, clickScroll: true },
      overflow: { x: 'hidden', y: 'scroll' } as const
    }"
  >
    <p>{{ t('collectionHealth.genre.hint') }}</p>
    <details
      v-for="group in groups"
      :key="group.groupKey"
      class="group"
      @toggle="trackExpansion($event, openGroups, group.groupKey)"
    >
      <summary class="group-heading">
        {{ group.variants[0].genre }}
        <small>{{ t('collectionHealth.album.trackCount', { count: group.trackCount }) }}</small>
      </summary>
      <template v-if="openGroups.has(group.groupKey)">
        <SingleRadioGroup
          class="genre-options"
          :name="'genre-' + group.groupKey"
          :options="group.variants.map(({ genre }) => ({ label: genre, value: genre }))"
          :model-value="selected(group).genre"
          :disabled="busy"
          @update:model-value="choices.set(group.groupKey, $event)"
        >
          <template #after-option="{ index }">
            <details
              class="variant-tracks"
              @toggle="trackExpansion($event, openVariants, group.variants[index].genre)"
            >
              <summary>
                {{
                  t('collectionHealth.album.trackCount', {
                    count: group.variants[index].tracks.length
                  })
                }}
              </summary>
              <template v-if="openVariants.has(group.variants[index].genre)">
                <div
                  v-for="track in group.variants[index].tracks"
                  :key="track.filePath"
                  class="track"
                >
                  <span>{{
                    [track.artist, track.title || track.fileName].filter(Boolean).join(' · ')
                  }}</span>
                  <CollectionHealthPlaylistCell
                    :name="track.songListName"
                    :path="track.songListPath"
                  />
                </div>
              </template>
            </details>
          </template>
        </SingleRadioGroup>
        <button
          type="button"
          class="apply"
          :disabled="busy"
          @click="emit('apply', group, selected(group).genre)"
        >
          {{
            t('collectionHealth.genre.apply', {
              count: group.trackCount - selected(group).tracks.length,
              genre: selected(group).genre
            })
          }}
        </button>
      </template>
    </details>
  </OverlayScrollbarsComponent>
</template>

<style scoped lang="scss">
.genre-panel {
  flex: 1;
  min-height: 0;
  color: var(--text);
}
.empty,
p,
small,
summary {
  color: var(--text-secondary);
}
.empty {
  margin: auto;
}
.group {
  background: var(--bg-elev);
  padding: 12px 14px;
  border-top: 1px solid var(--border);
  margin-bottom: 10px;
}
.group-heading {
  font-weight: 600;
  color: var(--text);
}
.group[open] > .group-heading {
  margin-bottom: 8px;
}
small {
  font-size: 12px;
  font-weight: normal;
  margin-left: 8px;
}
.genre-options {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
  align-items: start;
  gap: 0;
}
.genre-options :deep(.radio),
.variant-tracks {
  padding-block: 6px;
  border-top: 1px solid var(--divider);
}
.genre-options :deep(.radio) {
  border-radius: 0;
  overflow-wrap: anywhere;
}
.genre-options :deep(.dot) {
  flex-shrink: 0;
}
summary,
button {
  cursor: pointer;
}
.variant-tracks {
  min-width: 0;
  padding-inline-start: 16px;
}
.track :deep(.playlist-cell) {
  width: auto;
}
.track {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
  gap: 8px;
  padding: 4px 0;
  overflow-wrap: anywhere;
}
.apply {
  margin-top: 8px;
  padding: 5px 10px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  border-radius: 4px;
}
.apply:hover:not(:disabled) {
  background: var(--hover);
}
.apply:disabled {
  opacity: 0.45;
  cursor: default;
}
</style>
