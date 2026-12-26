import { isCloudListActive, localPlayerActionsAllowed } from '@renderer/utils/activeSongListContext'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { onMounted, onUnmounted, Ref, ref } from 'vue'
import hotkeys, { KeyHandler } from 'hotkeys-js'
import type { SongsAreaPaneKey } from '@renderer/stores/runtime'
import { useRuntimeStore } from '@renderer/stores/runtime'
import {
  consumePlaybackKey,
  hasWindowPlaybackScope,
  isPlaybackInputTarget,
  usePlaybackHotkeyCapture
} from '@renderer/composables/usePlaybackHotkeyCapture'
import emitter from '@renderer/utils/mitt'
import { isExternalDjPlaybackSource } from '@renderer/utils/externalDjPlaybackSource'
import { isEditablePioneerUsbSong } from '@renderer/utils/pioneerUsbEditing'
import { isQqDownloadsPlayback } from '@shared/qqMusic'
import { resolveSeekPercentHotkeyRatio } from '@shared/playerSeekHotkeyRatio'
import type { ISongInfo } from '../../../../../types/globals'

// 使用 ReturnType 获取 useRuntimeStore 的返回类型，模拟 Store 类型
type RuntimeStoreType = ReturnType<typeof useRuntimeStore>

// 定义传递给 Composable 的参数类型
interface PlayerActions {
  fastForward: () => void
  fastBackward: () => void
  jumpSection: (direction: -1 | 1) => void
  nextSong: () => void
  previousSong: () => void
  delSong: () => void | Promise<unknown> // 支持返回 Promise 以精确维持删除防重入锁
  moveToListLibrary: () => void
  moveToLikeLibrary: () => void
  quickMoveToCurated?: () => void
  seekToPercent: (percent: number) => void
  volumeUp: () => void
  volumeDown: () => void
  togglePlayPause: () => void
  togglePlaybackRange: () => void
}

interface PlayerState {
  waveformShow: Ref<boolean>
  selectSongListDialogShow: Ref<boolean>
  songsAreaSelectedCount: Readonly<Ref<number>> // 从 runtime store 获取
  activeMenuUUID: { value: string } // 从 runtime store 获取，允许修改
  hotkeysEnabled?: Readonly<Ref<boolean>>
}

type PreviewStatePayload = {
  filePath?: string
  active?: boolean
  song?: ISongInfo | null
  sourceLibraryName?: string
  sourceSongListUUID?: string
  sourcePane?: SongsAreaPaneKey | ''
}

type PreviewMoveRequestPayload = {
  song: ISongInfo
  sourceLibraryName: string
  sourceSongListUUID: string
  sourcePane: SongsAreaPaneKey | ''
  targetLibraryName: 'FilterLibrary' | 'CuratedLibrary'
}

export function usePlayerHotkeys(
  actions: PlayerActions,
  state: PlayerState,
  runtime: RuntimeStoreType // 传递 runtime store 实例
) {
  // 将 showDelConfirm 的管理移到内部，因为它是快捷键触发的副作用
  const internalShowDelConfirm = ref(false)
  const previewMoveTarget = ref<{
    filePath: string
    song: ISongInfo
    sourceLibraryName: string
    sourceSongListUUID: string
    sourcePane: SongsAreaPaneKey | ''
  } | null>(null)
  const isReadOnlyPlaybackSource = () =>
    Boolean(runtime.playingData.playingSong?.qqMusicOrigin) ||
    isExternalDjPlaybackSource(
      runtime.playingData.playingSongListUUID,
      runtime.playingData.playingSong
    )
  const clearPreviewMoveTarget = (filePath?: string) => {
    if (!filePath) {
      previewMoveTarget.value = null
      return
    }
    if (sameRendererFilePath(previewMoveTarget.value?.filePath, filePath)) {
      previewMoveTarget.value = null
    }
  }
  const handleWaveformPreviewState = (payload?: PreviewStatePayload) => {
    const filePath = String(payload?.filePath || '').trim()
    if (!payload?.active) {
      clearPreviewMoveTarget(filePath)
      return
    }
    const song = payload?.song
    const sourceLibraryName = String(payload?.sourceLibraryName || '').trim()
    const sourceSongListUUID = String(payload?.sourceSongListUUID || '').trim()
    const sourcePane = payload?.sourcePane
    if (!song?.filePath || !sourceLibraryName || !sourceSongListUUID) {
      clearPreviewMoveTarget(filePath)
      return
    }
    previewMoveTarget.value = {
      filePath: String(song.filePath || '').trim(),
      song: { ...song },
      sourceLibraryName,
      sourceSongListUUID,
      sourcePane:
        sourcePane === 'single' || sourcePane === 'left' || sourcePane === 'right' ? sourcePane : ''
    }
  }
  const isPreviewMoveActive = () => !isCloudListActive() && previewMoveTarget.value !== null
  const areHotkeysEnabled = () => state.hotkeysEnabled?.value !== false
  const emitPreviewMoveRequest = (targetLibraryName: 'FilterLibrary' | 'CuratedLibrary') => {
    const target = previewMoveTarget.value
    if (!target || !localPlayerActionsAllowed(runtime.playingData.playingSong)) return false
    const payload: PreviewMoveRequestPayload = {
      song: { ...target.song },
      sourceLibraryName: target.sourceLibraryName,
      sourceSongListUUID: target.sourceSongListUUID,
      sourcePane: target.sourcePane,
      targetLibraryName
    }
    emitter.emit('preview-transfer:open-dialog', payload)
    return true
  }

  const volumeAction = (event: KeyboardEvent) => {
    if (event.code === 'Equal' || event.key === '+') return actions.volumeUp
    if (!event.shiftKey && (event.code === 'Minus' || event.key === '-')) return actions.volumeDown
    return null
  }

  // 这些按键在捕获阶段分发，避免按钮的按住快进、滑块的方向键等先于播放器执行。
  const handlePlayback = (event: KeyboardEvent) => {
    if (event.altKey || state.selectSongListDialogShow.value) return
    const volume = volumeAction(event)
    if (volume) {
      consumePlaybackKey(event)
      if (areHotkeysEnabled() && !isPreviewMoveActive()) volume()
      return
    }
    const code = /^[a-z]$/i.test(event.key) ? 'Key' + event.key.toUpperCase() : event.code
    let action: () => void
    let repeat = false
    switch (event.shiftKey ? `Shift+${code}` : code) {
      case 'Space':
        action = actions.togglePlayPause
        break
      case 'Shift+KeyD':
      case 'Shift+ArrowRight':
        action = () => actions.jumpSection(1)
        break
      case 'Shift+KeyE':
        if (
          !actions.quickMoveToCurated ||
          isPlaybackInputTarget(event.target) ||
          !localPlayerActionsAllowed(runtime.playingData.playingSong)
        )
          return
        action = actions.quickMoveToCurated
        break
      case 'Shift+KeyA':
      case 'Shift+ArrowLeft':
        action = () => actions.jumpSection(-1)
        break
      case 'KeyD':
      case 'ArrowRight':
        action = actions.fastForward
        repeat = true
        break
      case 'KeyA':
      case 'ArrowLeft':
        action = actions.fastBackward
        repeat = true
        break
      case 'KeyW':
      case 'ArrowUp':
        action = actions.previousSong
        break
      case 'KeyS':
      case 'ArrowDown':
        action = actions.nextSong
        break
      case 'KeyR':
        action = actions.togglePlaybackRange
        break
      default: {
        if (event.shiftKey && event.code !== 'Backquote') return
        if (code.startsWith('Numpad') && !/^[0-9]$/.test(event.key)) return
        const ratio = resolveSeekPercentHotkeyRatio(event)
        if (ratio === null) return
        action = () => actions.seekToPercent(ratio)
        repeat = true
      }
    }
    consumePlaybackKey(event)
    if (
      (event.repeat && !repeat) ||
      !areHotkeysEnabled() ||
      !state.waveformShow.value ||
      isPreviewMoveActive()
    )
      return
    action()
  }

  usePlaybackHotkeyCapture(runtime, {
    // 三种模式共用主窗口音量，其他播放键只允许当前模式处理。
    accepts: (event) => runtime.mainWindowBrowseMode === 'browser' || !!volumeAction(event),
    onKeyDown: handlePlayback
  })

  const setupHotkeys = () => {
    const scope = 'windowGlobal'
    const skipLibraryAction = (event: KeyboardEvent) =>
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      runtime.mainWindowBrowseMode !== 'browser' ||
      !hasWindowPlaybackScope(runtime) ||
      state.selectSongListDialogShow.value ||
      isPlaybackInputTarget(event.target)

    const deleteHandler: KeyHandler = (event, handler) => {
      if (skipLibraryAction(event)) return
      if (!localPlayerActionsAllowed(runtime.playingData.playingSong)) {
        event.preventDefault()
        return
      }
      event.preventDefault()
      if (
        event.repeat ||
        !areHotkeysEnabled() ||
        !state.waveformShow.value ||
        isPreviewMoveActive()
      ) {
        return
      }
      // 检查是否是 Delete 键触发，并且歌曲列表区有选中的歌曲
      if (
        handler.key === 'delete' &&
        runtime.focusArea === 'songsArea' &&
        runtime.libraryAreaSelected === 'PioneerDeviceLibrary'
      )
        return
      if (handler.key === 'delete' && state.songsAreaSelectedCount.value > 0) {
        return // 如果列表区有选中，则此快捷键不响应，让列表区的删除逻辑处理
      }
      if (
        isReadOnlyPlaybackSource() &&
        !isQqDownloadsPlayback(
          runtime.playingData.playingSongListUUID,
          runtime.playingData.playingSong
        ) &&
        !isEditablePioneerUsbSong(runtime.playingData.playingSong)
      ) {
        return
      }
      // 防止重复触发确认框
      if (internalShowDelConfirm.value) {
        return
      }

      // 重置活动菜单（如果需要）
      state.activeMenuUUID.value = ''

      internalShowDelConfirm.value = true // 标记开始处理
      void Promise.resolve(actions.delSong()).finally(() => {
        // 兜底：触发一次歌单内容变更事件，确保徽标数量刷新
        try {
          const uid = runtime.playingData?.playingSongListUUID
          if (uid) {
            emitter.emit('playlistContentChanged', { uuids: [uid] })
          }
        } catch {}
        internalShowDelConfirm.value = false
      })
    }
    hotkeys('f,delete', scope, deleteHandler)

    hotkeys('q', scope, (event) => {
      if (skipLibraryAction(event)) return
      event.preventDefault()
      if (event.repeat) return
      if (isCloudListActive()) {
        if (areHotkeysEnabled()) actions.moveToListLibrary()
        return
      }
      if (!areHotkeysEnabled() || (!state.waveformShow.value && !isPreviewMoveActive())) {
        return
      }
      if (emitPreviewMoveRequest('FilterLibrary')) {
        return
      }
      if (!state.waveformShow.value) return
      actions.moveToListLibrary()
    })

    hotkeys('e', scope, (event) => {
      if (event.shiftKey || skipLibraryAction(event)) return
      event.preventDefault()
      if (event.repeat) return
      if (isCloudListActive()) {
        if (areHotkeysEnabled()) actions.moveToLikeLibrary()
        return
      }
      if (!areHotkeysEnabled() || (!state.waveformShow.value && !isPreviewMoveActive())) {
        return
      }
      if (emitPreviewMoveRequest('CuratedLibrary')) {
        return
      }
      if (!state.waveformShow.value) return
      actions.moveToLikeLibrary()
    })
  }

  const cleanupHotkeys = () => {
    hotkeys.unbind('f,delete', 'windowGlobal')
    hotkeys.unbind('q', 'windowGlobal')
    hotkeys.unbind('e', 'windowGlobal')
  }

  onMounted(() => {
    setupHotkeys()
    emitter.on('waveform-preview:state', handleWaveformPreviewState)
  })

  onUnmounted(() => {
    cleanupHotkeys()
    emitter.off('waveform-preview:state', handleWaveformPreviewState)
  })
}
