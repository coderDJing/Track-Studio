<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { showTagPanel, tagPanelOpen } from '@renderer/composables/playerTags'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { getSavedFilterTrackKey } from '@renderer/stores/savedSongFilters'
import { icloudListPresentation } from '@renderer/utils/icloudListPresentation'
import { t } from '@renderer/utils/translate'
import SongListViewport from '@renderer/pages/modules/songsArea/SongListViewport.vue'
import bubbleBoxTrigger from './bubbleBoxTrigger.vue'
import SongListEnergyPanel from './SongListEnergyPanel.vue'
import SongListTagPanel from './SongListTagPanel.vue'
import SongListTrackInfo from './SongListTrackInfo.vue'

const props = defineProps<{ icloud?: boolean }>()
const runtime = useRuntimeStore()
const rail = useTemplateRef<HTMLElement>('rail')
const activePanel = ref<'info' | 'energy'>()
const tagsOpen = computed(() => !props.icloud && tagPanelOpen.value)
const infoOpen = computed(() => activePanel.value === 'info')
const energyOpen = computed(() => activePanel.value === 'energy')
const expanded = computed(() => tagsOpen.value || activePanel.value !== undefined)
const tagsLabel = computed(() => t(tagsOpen.value ? 'myTags.collapse' : 'myTags.expand'))
const infoLabel = computed(() =>
  t(infoOpen.value ? 'tracks.collapseTrackInfo' : 'tracks.trackInfo')
)
const energyLabel = computed(() =>
  t(energyOpen.value ? 'tracks.collapseEnergyPanel' : 'columns.columnMenuEnergy')
)
const panelTitle = computed(() => {
  if (tagsOpen.value) return t('myTags.title')
  return t(energyOpen.value ? 'columns.columnMenuEnergy' : 'tracks.trackInfo')
})

const selection = computed(() => {
  if (props.icloud) return icloudListPresentation.value
  return { selected: runtime.songsArea.selectedSongFilePath, songs: runtime.songsArea.songInfoArr }
})
const selectionCount = computed(() => selection.value?.selected.length ?? 0)
const playerSong = computed(() =>
  selectionCount.value === 0 && runtime.mainWindowBrowseMode === 'browser'
    ? (runtime.playingData.playingSong ?? undefined)
    : undefined
)
const inspectedSong = computed(() => {
  const list = selection.value
  return list?.selected.length === 1
    ? list.songs.find((song) => getSavedFilterTrackKey(song) === list.selected[0])
    : playerSong.value
})
const inspectedSongKey = computed(() =>
  inspectedSong.value ? getSavedFilterTrackKey(inspectedSong.value) : ''
)
const infoViewport = ref<HTMLElement | null>(null)
const energyViewport = ref<HTMLElement | null>(null)

watch(inspectedSongKey, () => {
  if (infoViewport.value) infoViewport.value.scrollTop = 0
  if (energyViewport.value) energyViewport.value.scrollTop = 0
})

watch(tagsOpen, (open) => {
  if (open) activePanel.value = undefined
})

function togglePanel(panel: 'info' | 'energy') {
  showTagPanel(false)
  activePanel.value = activePanel.value === panel ? undefined : panel
}

function focusTagsButton() {
  rail.value?.querySelector<HTMLButtonElement>('.tags-toggle')?.focus({ preventScroll: true })
}
</script>

<template>
  <aside
    class="side-panel"
    :class="{ expanded }"
    data-native-space-activation
    :aria-label="t('tracks.songListSidebar')"
  >
    <div ref="rail" class="rail">
      <bubbleBoxTrigger
        v-if="!icloud"
        tag="button"
        type="button"
        class="rail-button tags-toggle"
        :aria-expanded="tagsOpen"
        aria-controls="song-list-tags-body"
        :aria-label="tagsLabel"
        :title="tagsLabel"
        @click="showTagPanel(!tagsOpen)"
      >
        <svg viewBox="0 0 16 16" stroke-linejoin="round" aria-hidden="true">
          <path d="M2 2h5.5L14 8.5 8.5 14 2 7.5V2Z" />
          <circle cx="5" cy="5" r=".75" fill="currentColor" stroke="none" />
        </svg>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        tag="button"
        type="button"
        class="rail-button"
        :aria-expanded="infoOpen"
        aria-controls="song-list-track-info"
        :aria-label="infoLabel"
        :title="infoLabel"
        @click="togglePanel('info')"
      >
        <svg viewBox="0 0 16 16" stroke-linecap="round" aria-hidden="true">
          <circle cx="8" cy="8" r="6" />
          <path d="M8 7.5v3.25" />
          <circle cx="8" cy="5.25" r=".65" fill="currentColor" stroke="none" />
        </svg>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        tag="button"
        type="button"
        class="rail-button"
        :aria-expanded="energyOpen"
        aria-controls="song-list-energy"
        :aria-label="energyLabel"
        :title="energyLabel"
        @click="togglePanel('energy')"
      >
        <svg viewBox="0 0 16 16" stroke-linejoin="round" aria-hidden="true">
          <path d="M9 1.5 3.5 9h4L7 14.5 12.5 7h-4Z" />
        </svg>
      </bubbleBoxTrigger>
    </div>

    <div v-show="expanded" class="panel">
      <header class="songs-pane-header">
        <span class="songs-pane-header__title unselectable">{{ panelTitle }}</span>
      </header>
      <SongListTagPanel
        v-if="!icloud"
        :player-song="tagsOpen ? playerSong : undefined"
        @reveal="focusTagsButton"
      />
      <div v-show="infoOpen" id="song-list-track-info" class="details-body">
        <SongListViewport
          v-if="infoOpen"
          horizontal-overflow="hidden"
          keyboard-scrollable
          :region-label="t('tracks.trackInfo')"
          @viewport="(el) => (infoViewport = el)"
        >
          <SongListTrackInfo :song="inspectedSong" :selection-count="selectionCount" />
        </SongListViewport>
      </div>
      <div v-show="energyOpen" id="song-list-energy" class="details-body">
        <SongListViewport
          v-if="energyOpen"
          horizontal-overflow="hidden"
          keyboard-scrollable
          :region-label="t('columns.columnMenuEnergy')"
          @viewport="(el) => (energyViewport = el)"
        >
          <SongListEnergyPanel :song="inspectedSong" :selection-count="selectionCount" />
        </SongListViewport>
      </div>
    </div>
  </aside>
</template>

<style scoped lang="scss">
@use '../pages/modules/songsArea/SongListPaneChrome.scss';

.side-panel {
  box-sizing: border-box;
  flex: 0 0 28px;
  min-height: 0;
  min-width: 0;
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr) 27px;
  border-inline-start: 1px solid var(--divider);
  background: var(--bg-chrome);
  color: var(--text);
  font-size: 12px;

  &.expanded {
    flex-basis: clamp(230px, 23%, 286px);
  }
}

.rail {
  grid-area: 1 / 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding-block: 4px;
}

.rail-button {
  flex: none;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--text-weak);
  cursor: pointer;

  &:hover {
    background: var(--hover);
    color: var(--text);
  }

  &[aria-expanded='true'] {
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    color: var(--accent);
  }

  &:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }

  svg {
    width: 15px;
    height: 15px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.25;
  }
}

.panel {
  grid-area: 1 / 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-inline-end: 1px solid var(--divider);
}

.songs-pane-header {
  margin-top: 1px;
}

.details-body {
  flex: 1;
  min-height: 0;
}
</style>
