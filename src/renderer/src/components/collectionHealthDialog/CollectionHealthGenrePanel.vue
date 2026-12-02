<script setup lang="ts">
import { reactive } from 'vue'
import { t } from '@renderer/utils/translate'
import type { CollectionHealthGenreGroup } from '@shared/collectionHealth'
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
  <div v-else class="genre-panel">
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
        <div v-for="variant in group.variants" :key="variant.genre" class="variant">
          <label>
            <input
              type="radio"
              :name="'genre-' + group.groupKey"
              :checked="selected(group).genre === variant.genre"
              :disabled="busy"
              @change="choices.set(group.groupKey, variant.genre)"
            />
            {{ variant.genre }}
          </label>
          <details @toggle="trackExpansion($event, openVariants, variant.genre)">
            <summary>
              {{ t('collectionHealth.album.trackCount', { count: variant.tracks.length }) }}
            </summary>
            <template v-if="openVariants.has(variant.genre)">
              <div v-for="track in variant.tracks" :key="track.filePath" class="track">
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
        </div>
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
  </div>
</template>

<style scoped lang="scss">
.genre-panel {
  overflow: auto;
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
.variant {
  display: flex;
  gap: 16px;
  align-items: baseline;
  padding: 6px 0;
  border-top: 1px solid var(--divider);
}
label {
  width: 40%;
  overflow-wrap: anywhere;
}
label,
summary,
button {
  cursor: pointer;
}
.variant > details {
  flex: 1;
  min-width: 0;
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
input {
  accent-color: var(--accent);
}
.apply {
  margin-top: 8px;
  padding: 5px 10px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  border-radius: 4px;
}
.apply:hover {
  background: var(--hover);
}
</style>
