<script setup lang="ts">
import { computed } from 'vue'
import SavedFilterEntries from './SavedFilterEntries.vue'
import { getDjSavedFilterOptions } from '../pioneerSongsArea/djSavedFilterSources'
import { useRuntimeStore } from '@renderer/stores/runtime'
import {
  getDjSavedFilterSourceKey,
  resolveDjSavedFilterLibrary,
  type SavedSongFilter
} from '@renderer/stores/savedSongFilters'
import { captureDjPlaylist } from '@renderer/utils/djPlaylist'
import {
  activateSongsAreaPane,
  replaceSongsAreaPaneSongList,
  resolveSongsAreaPaneForLibraryClick
} from '@renderer/utils/songsAreaSplit'
import emitter from '@renderer/utils/mitt'

const runtime = useRuntimeStore()
const browser = runtime.pioneerDeviceLibrary
const sourceLibrary = computed(() =>
  resolveDjSavedFilterLibrary(
    browser.selectedSourceKind,
    browser.selectedSourceKey === runtime.externalDjLibrary.selectedSourceKey
      ? runtime.externalDjLibrary.selectedKind
      : null
  )
)
const scopeOptions = computed(() => getDjSavedFilterOptions(browser.treeNodes))
const sourceKey = computed(() => getDjSavedFilterSourceKey(browser))

function openFilter(entry: SavedSongFilter) {
  if (
    browser.loading ||
    !sourceKey.value ||
    entry.sourceLibrary !== sourceLibrary.value ||
    entry.sourceKey !== sourceKey.value
  )
    return
  const pane = resolveSongsAreaPaneForLibraryClick(runtime)
  const state = runtime.songsAreaPanels.panes[pane]
  if (
    state.songListUUID === entry.id &&
    state.djPlaylist?.browser.selectedSourceKey === browser.selectedSourceKey
  ) {
    emitter.emit('dj-library:refresh-selected-playlist', {
      sourceKey: browser.selectedSourceKey,
      playlistId: 0
    })
  } else {
    replaceSongsAreaPaneSongList(runtime, pane, entry.id, captureDjPlaylist(runtime, 0))
  }
  browser.selectedPlaylistId = 0
  runtime.selectedPlaylistIds = []
  activateSongsAreaPane(runtime, pane)
}
</script>

<template>
  <SavedFilterEntries
    v-if="sourceLibrary && sourceKey"
    :key="`${sourceLibrary}:${sourceKey}`"
    :source-library="sourceLibrary"
    :source-key="sourceKey"
    :external-scope-options="browser.loading ? undefined : scopeOptions"
    :open-external-entry="openFilter"
  />
</template>
