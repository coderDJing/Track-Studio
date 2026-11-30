import { ref, watch } from 'vue'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import {
  clonePlaybackHandoffSong,
  clonePlaybackHandoffSongList,
  type MainWindowBrowseMode
} from '@renderer/utils/mainWindowPlaybackHandoff'
import { useMainWindowPlaybackHandoff } from './useMainWindowPlaybackHandoff'

type RuntimeStore = ReturnType<typeof useRuntimeStore>

const normalizeMainWindowBrowseMode = (value: unknown): MainWindowBrowseMode =>
  value === 'horizontal' || value === 'edit' ? value : 'browser'

const resolveRuntimePlatform = (platform: unknown) =>
  platform === 'darwin' ? 'Mac' : platform === 'win32' ? 'Windows' : 'Unknown'

export const useMainWindowBrowseModeState = (
  runtime: RuntimeStore,
  ensureAnalysisRuntimeForHorizontalMode: () => Promise<boolean>
) => {
  runtime.platform = resolveRuntimePlatform(runtime.setting?.platform)
  runtime.mainWindowBrowseMode = normalizeMainWindowBrowseMode(
    runtime.setting?.mainWindowBrowseMode
  )
  watch(
    () => runtime.mainWindowBrowseMode,
    (mode) => {
      const normalizedMode = normalizeMainWindowBrowseMode(mode)
      if (runtime.mainWindowBrowseMode !== normalizedMode) {
        runtime.mainWindowBrowseMode = normalizedMode
        return
      }
      if (runtime.setting?.mainWindowBrowseMode !== normalizedMode) {
        runtime.setting.mainWindowBrowseMode = normalizedMode
      }
      window.electron.ipcRenderer.send('main-window-browse-mode-updated', normalizedMode)
    },
    { immediate: true }
  )

  const { prepareMainWindowPlaybackHandoff } = useMainWindowPlaybackHandoff()
  let modeRequestId = 0
  const isDeckModeSwitchPending = ref(false)

  const syncPlayingDataToTopDeck = () => {
    const { playingSong, playingSongListUUID, playingSongListData } = runtime.playingData
    if (playingSong) {
      runtime.horizontalBrowseDecks.topSong = clonePlaybackHandoffSong(playingSong)
    }
    if (playingSongListUUID) {
      runtime.horizontalBrowseDecks.topSongListUUID = playingSongListUUID
    }
    if (playingSongListData.length > 0) {
      runtime.horizontalBrowseDecks.topSongListData =
        clonePlaybackHandoffSongList(playingSongListData)
    }
  }

  const switchMainWindowBrowseMode = async (targetMode: MainWindowBrowseMode) => {
    if (runtime.librarySetupActive) return
    // 选回当前模式也要让还在等待组件检查或播放快照的请求失效。
    const requestId = ++modeRequestId
    const sourceMode = runtime.mainWindowBrowseMode
    isDeckModeSwitchPending.value = targetMode !== sourceMode && targetMode !== 'browser'
    if (targetMode === sourceMode) return

    const isCurrentRequest = () =>
      requestId === modeRequestId &&
      runtime.mainWindowBrowseMode === sourceMode &&
      !runtime.librarySetupActive

    try {
      if (targetMode !== 'browser' && !(await ensureAnalysisRuntimeForHorizontalMode())) return
      if (!isCurrentRequest()) return

      const handoff = await prepareMainWindowPlaybackHandoff(sourceMode, targetMode)
      if (!isCurrentRequest()) return

      runtime.mainWindowPlaybackHandoff = handoff
      if (targetMode !== 'browser') syncPlayingDataToTopDeck()
      runtime.mainWindowBrowseMode = targetMode
    } finally {
      if (requestId === modeRequestId) isDeckModeSwitchPending.value = false
    }
  }

  return { switchMainWindowBrowseMode, isDeckModeSwitchPending }
}
