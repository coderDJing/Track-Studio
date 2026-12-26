import { registerDeckReset } from '../orderAudition'
import { onMounted, onUnmounted } from 'vue'
import type { Handler } from 'mitt'
import emitter from '@renderer/utils/mitt'
import { MAIN_WINDOW_PLAYBACK_SNAPSHOT_REQUEST_EVENT } from '@renderer/utils/mainWindowPlaybackHandoff'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { HorizontalBrowseDeckKey } from './horizontalBrowseNativeTransport'

type RuntimeStore = ReturnType<typeof useRuntimeStore>
type IpcListener = Parameters<typeof window.electron.ipcRenderer.on>[1]
type EmitterListener = Handler<unknown>

type UseHorizontalBrowseShellLifecycleOptions = {
  runtime: RuntimeStore
  startSnapshotSync: () => void
  stopSnapshotSync: () => void
  resetTransport: () => Promise<unknown>
  syncCrossfaderOnReset: () => void
  syncCurrentVolume: () => void
  markPlaybackHandoffReady: () => void
  startRenderSyncLoop: (onTick: (deck: HorizontalBrowseDeckKey) => void) => void
  stopRenderSyncLoop: () => void
  handleDeckLoopPlaybackTick: (deck: HorizontalBrowseDeckKey) => void
  stopAllDeckCuePreview: () => void
  stopAllDeckTempoNudge: () => void
  clearPlaybackHandoffRuntimeState: () => void
  clearDeckRecentInteractionTimer: (deck: HorizontalBrowseDeckKey) => void
  handleGlobalDragFinish: () => void
  handleWindowDeckCuePointerUp: (event: PointerEvent) => void
  disposeSongSync: () => void
  syncDeckDataToPlayingData: () => void
  clearAllDeckSongListSources: () => void
  handleMainWindowPlaybackSnapshotRequest: EmitterListener
  handleExternalDeckSongLoad: EmitterListener
  handleSongsRemoved: EmitterListener
  handleSharedGridBatchUpdated: EmitterListener
  handleSongGridBatchUpdated: IpcListener
  handleSongGridUpdated: IpcListener
  handleSongKeyUpdated: IpcListener
  handleSongStructureUpdated: IpcListener
  handleSongHotCuesUpdated: IpcListener
  handleSongMemoryCuesUpdated: IpcListener
}

export const useHorizontalBrowseShellLifecycle = (
  options: UseHorizontalBrowseShellLifecycleOptions
) => {
  onMounted(() => {
    options.startSnapshotSync()
    registerDeckReset(
      options.resetTransport().finally(() => {
        options.syncCrossfaderOnReset()
        options.syncCurrentVolume()
        options.markPlaybackHandoffReady()
      })
    )
    options.startRenderSyncLoop(options.handleDeckLoopPlaybackTick)
    window.addEventListener('drop', options.handleGlobalDragFinish, true)
    window.addEventListener('dragend', options.handleGlobalDragFinish, true)
    window.addEventListener('pointerup', options.handleWindowDeckCuePointerUp)
    window.addEventListener('pointercancel', options.handleWindowDeckCuePointerUp)
    window.addEventListener('blur', options.stopAllDeckCuePreview)
    emitter.on(
      MAIN_WINDOW_PLAYBACK_SNAPSHOT_REQUEST_EVENT,
      options.handleMainWindowPlaybackSnapshotRequest
    )
    emitter.on('horizontalBrowse/load-song', options.handleExternalDeckSongLoad)
    emitter.on('songsRemoved', options.handleSongsRemoved)
    emitter.on('horizontalBrowse/shared-grid-batch-updated', options.handleSharedGridBatchUpdated)
    window.electron.ipcRenderer.on('song-grid-batch-updated', options.handleSongGridBatchUpdated)
    window.electron.ipcRenderer.on('song-grid-updated', options.handleSongGridUpdated)
    window.electron.ipcRenderer.on('song-key-updated', options.handleSongKeyUpdated)
    window.electron.ipcRenderer.on('song-structure-updated', options.handleSongStructureUpdated)
    window.electron.ipcRenderer.on('song-hot-cues-updated', options.handleSongHotCuesUpdated)
    window.electron.ipcRenderer.on('song-memory-cues-updated', options.handleSongMemoryCuesUpdated)
  })

  onUnmounted(() => {
    options.stopAllDeckCuePreview()
    options.stopAllDeckTempoNudge()
    options.clearPlaybackHandoffRuntimeState()
    options.stopSnapshotSync()
    void options.resetTransport().catch((error) => {
      console.error('[horizontal-browse] reset transport failed on exit', error)
    })
    options.stopRenderSyncLoop()
    options.clearDeckRecentInteractionTimer('top')
    options.clearDeckRecentInteractionTimer('bottom')
    window.removeEventListener('drop', options.handleGlobalDragFinish, true)
    window.removeEventListener('dragend', options.handleGlobalDragFinish, true)
    window.removeEventListener('pointerup', options.handleWindowDeckCuePointerUp)
    window.removeEventListener('pointercancel', options.handleWindowDeckCuePointerUp)
    window.removeEventListener('blur', options.stopAllDeckCuePreview)
    options.disposeSongSync()
    emitter.off(
      MAIN_WINDOW_PLAYBACK_SNAPSHOT_REQUEST_EVENT,
      options.handleMainWindowPlaybackSnapshotRequest
    )
    emitter.off('horizontalBrowse/load-song', options.handleExternalDeckSongLoad)
    emitter.off('songsRemoved', options.handleSongsRemoved)
    emitter.off('horizontalBrowse/shared-grid-batch-updated', options.handleSharedGridBatchUpdated)
    window.electron.ipcRenderer.removeListener(
      'song-grid-batch-updated',
      options.handleSongGridBatchUpdated
    )
    window.electron.ipcRenderer.removeListener('song-grid-updated', options.handleSongGridUpdated)
    window.electron.ipcRenderer.removeListener('song-key-updated', options.handleSongKeyUpdated)
    window.electron.ipcRenderer.removeListener(
      'song-structure-updated',
      options.handleSongStructureUpdated
    )
    window.electron.ipcRenderer.removeListener(
      'song-hot-cues-updated',
      options.handleSongHotCuesUpdated
    )
    window.electron.ipcRenderer.removeListener(
      'song-memory-cues-updated',
      options.handleSongMemoryCuesUpdated
    )
    options.syncDeckDataToPlayingData()
    options.runtime.horizontalBrowseDecks.topSong = null
    options.runtime.horizontalBrowseDecks.bottomSong = null
    options.runtime.horizontalBrowseDecks.leaderDeck = null
    options.runtime.horizontalBrowseDecks.topPlaying = false
    options.runtime.horizontalBrowseDecks.bottomPlaying = false
    options.clearAllDeckSongListSources()
  })
}
