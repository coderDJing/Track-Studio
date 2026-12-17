import { onScopeDispose, watch } from 'vue'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import { RECORDING_LIBRARY_UUID } from '@shared/recordingLibrary'
import {
  createSongsAreaState,
  type ISongsAreaPaneRuntimeState,
  type SongsAreaPaneKey,
  type useRuntimeStore
} from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import {
  patchRuntimePlaybackTrackAttributes,
  subscribeTrackAttributesUpdated
} from '@renderer/utils/trackAttributesEdit'

export function useSpecialLibraryPanes(runtime: ReturnType<typeof useRuntimeStore>) {
  const unsubscribeTrackAttributes = subscribeTrackAttributesUpdated((updates) => {
    patchRuntimePlaybackTrackAttributes(runtime, updates)
  })
  onScopeDispose(unsubscribeTrackAttributes)
  const panels = runtime.songsAreaPanels
  let suspended: { single: ISongsAreaPaneRuntimeState; activePane: SongsAreaPaneKey } | null = null

  const open = (uuid: string) => {
    if (!suspended) {
      suspended = { single: panels.panes.single, activePane: panels.activePane }
    }
    // The mounted list owns its pane object. Give the temporary view its own state and view key.
    panels.panes.single = { ...createSongsAreaState(), songListUUID: uuid }
    panels.splitEnabled = false
    runtime.setSongsAreaActivePane('single')
  }

  watch(
    () => runtime.libraryAreaSelected,
    (library) => {
      if (library === 'ExternalPlaylist') open(EXTERNAL_PLAYLIST_UUID)
      else if (library === 'RecycleBin') open(RECYCLE_BIN_UUID)
      else if (library === 'RecordingLibrary') open(RECORDING_LIBRARY_UUID)
      else if (suspended) {
        panels.panes.single = suspended.single
        panels.splitEnabled = suspended.activePane !== 'single'
        runtime.setSongsAreaActivePane(suspended.activePane)
        suspended = null
      }
    },
    { immediate: true, flush: 'sync' }
  )

  const onRefresh = ({ mode }: { mode: string }) => {
    if (mode !== 'replace' || runtime.libraryAreaSelected !== 'ExternalPlaylist') return
    const pane = panels.panes.single
    if (
      pane.songListUUID !== EXTERNAL_PLAYLIST_UUID ||
      pane.searchQuery ||
      pane.compatibleKeyOnly ||
      pane.scrollTop ||
      pane.scrollLeft
    ) {
      open(EXTERNAL_PLAYLIST_UUID)
    }
  }
  emitter.on('external-playlist/refresh', onRefresh)
  onScopeDispose(() => emitter.off('external-playlist/refresh', onRefresh))
}
