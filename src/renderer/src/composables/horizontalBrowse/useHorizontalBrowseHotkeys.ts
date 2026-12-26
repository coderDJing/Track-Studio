import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { onMounted, onUnmounted } from 'vue'
import type { SongsAreaPaneKey } from '@renderer/stores/runtime'
import type { HorizontalBrowseDeckKey } from '@renderer/composables/horizontalBrowse/horizontalBrowseNativeTransport'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import type { ISongInfo } from '../../../../types/globals'
import {
  consumePlaybackKey,
  hasWindowPlaybackScope,
  isPlaybackInputTarget,
  usePlaybackHotkeyCapture
} from '@renderer/composables/usePlaybackHotkeyCapture'

const CROSSFADER_KEY_REPEAT_DELAY_MS = 180
const CROSSFADER_KEY_REPEAT_INTERVAL_MS = 80

type CrossfaderDirection = -1 | 0 | 1

type UseHorizontalBrowseHotkeysParams = {
  runtime: ReturnType<typeof useRuntimeStore>
  onPlayerInteraction?: () => void
  onTogglePlayPause: (deck: HorizontalBrowseDeckKey, pressedAtMs: number) => void
  onToggleTransportSync: () => void
  onCueKeyDown: (deck: HorizontalBrowseDeckKey) => boolean
  onCueKeyUp: (deck: HorizontalBrowseDeckKey) => void
  onHotCueSlot: (deck: HorizontalBrowseDeckKey, slot: number) => void
  onJumpBar: (deck: HorizontalBrowseDeckKey, direction: -1 | 1) => void
  onJumpPhrase: (deck: HorizontalBrowseDeckKey, direction: -1 | 1) => void
  onJumpEditBeats?: (direction: -1 | 1) => void
  onMoveToFilter: (deck: HorizontalBrowseDeckKey) => void
  onMoveToCurated: (deck: HorizontalBrowseDeckKey) => void
  onDelete: (deck: HorizontalBrowseDeckKey) => void
  onNudgeCrossfader: (direction: -1 | 1) => void
  onResetCrossfader: () => void
  onNavigateEditSong?: (direction: -1 | 1) => void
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

const isHorizontalBrowsePhraseJumpHotkey = (event: KeyboardEvent) =>
  event.altKey && (event.code === 'KeyA' || event.code === 'KeyD')

export const resolveHorizontalBrowseHotCueSlotByCode = (code: string): number | null => {
  const matched = /^(?:Digit|Numpad)([1-8])$/.exec(String(code || ''))
  if (!matched) return null
  return Number(matched[1]) - 1
}

export const isHorizontalBrowseHotCueHotkey = (event: KeyboardEvent) => {
  if (event.altKey || event.ctrlKey || event.metaKey) return false
  if (resolveHorizontalBrowseHotCueSlotByCode(event.code) === null) return false
  // NumLock 开启时 Windows 会把 Shift+小键盘数字转成导航键，并可能先补发一次假的 Shift 松开，
  // 导致 shiftKey 丢失而落到上轨；带 Shift 的小键盘组合一律不作为 Hot Cue。
  if (event.shiftKey && event.code.startsWith('Numpad')) return false
  return true
}

const PLAYBACK_CODES = new Set([
  'Space',
  'KeyC',
  'KeyX',
  'KeyA',
  'KeyD',
  'KeyW',
  'KeyS',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown'
])

export const useHorizontalBrowseHotkeys = (params: UseHorizontalBrowseHotkeysParams) => {
  const activeCueDeckByCode = new Map<string, HorizontalBrowseDeckKey>()
  const activeCrossfaderKeys = new Set<string>()
  let previewMoveTarget: Omit<PreviewMoveRequestPayload, 'targetLibraryName'> | null = null
  let crossfaderDirection: CrossfaderDirection = 0
  let crossfaderRepeatTimer: ReturnType<typeof setTimeout> | null = null

  const isEditModeActive = () => params.runtime.mainWindowBrowseMode === 'edit'
  const isDeckMode = () => params.runtime.mainWindowBrowseMode !== 'browser'

  const clearCrossfaderRepeatTimer = () => {
    if (!crossfaderRepeatTimer) return
    clearTimeout(crossfaderRepeatTimer)
    crossfaderRepeatTimer = null
  }

  const clearCrossfaderKeyState = () => {
    activeCrossfaderKeys.clear()
    crossfaderDirection = 0
    clearCrossfaderRepeatTimer()
  }

  const resolveCrossfaderDirection = (): CrossfaderDirection => {
    const upActive = activeCrossfaderKeys.has('KeyW') || activeCrossfaderKeys.has('ArrowUp')
    const downActive = activeCrossfaderKeys.has('KeyS') || activeCrossfaderKeys.has('ArrowDown')
    if (upActive === downActive) return 0
    return upActive ? 1 : -1
  }

  const scheduleCrossfaderRepeat = () => {
    clearCrossfaderRepeatTimer()
    if (crossfaderDirection === 0) return
    crossfaderRepeatTimer = setTimeout(function repeat() {
      if (crossfaderDirection === 0) return
      if (
        params.runtime.mainWindowBrowseMode !== 'horizontal' ||
        !hasWindowPlaybackScope(params.runtime)
      ) {
        clearCrossfaderKeyState()
        return
      }
      params.onNudgeCrossfader(crossfaderDirection)
      crossfaderRepeatTimer = setTimeout(repeat, CROSSFADER_KEY_REPEAT_INTERVAL_MS)
    }, CROSSFADER_KEY_REPEAT_DELAY_MS)
  }

  const syncCrossfaderRepeat = (applyImmediateStep: boolean) => {
    const nextDirection = resolveCrossfaderDirection()
    if (nextDirection === crossfaderDirection) return
    clearCrossfaderRepeatTimer()
    crossfaderDirection = nextDirection
    if (nextDirection === 0) return
    if (applyImmediateStep) {
      params.onNudgeCrossfader(nextDirection)
    }
    scheduleCrossfaderRepeat()
  }

  const stopAllKeyboardCuePreview = () => {
    for (const deck of activeCueDeckByCode.values()) {
      params.onCueKeyUp(deck)
    }
    activeCueDeckByCode.clear()
  }

  const resolveDeckByShiftState = (event: KeyboardEvent): HorizontalBrowseDeckKey =>
    isEditModeActive() ? 'top' : event.shiftKey ? 'bottom' : 'top'

  const emitPreviewMoveRequest = (targetLibraryName: 'FilterLibrary' | 'CuratedLibrary') => {
    if (!previewMoveTarget) return
    emitter.emit('preview-transfer:open-dialog', {
      ...previewMoveTarget,
      targetLibraryName
    } satisfies PreviewMoveRequestPayload)
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    const code = event.code
    if (event.altKey && !isHorizontalBrowsePhraseJumpHotkey(event)) return
    const hotCueSlot = isHorizontalBrowseHotCueHotkey(event)
      ? resolveHorizontalBrowseHotCueSlotByCode(code)
      : null
    const playback = PLAYBACK_CODES.has(code) || hotCueSlot !== null
    if (!playback && code !== 'KeyQ' && code !== 'KeyE' && code !== 'KeyF') return
    if (!playback && isPlaybackInputTarget(event.target)) return
    if (code === 'KeyX') {
      if (params.runtime.mainWindowBrowseMode !== 'horizontal' || event.shiftKey) return
      consumePlaybackKey(event)
      if (event.repeat) return
      params.onPlayerInteraction?.()
      params.onToggleTransportSync()
      return
    }
    if (previewMoveTarget) {
      if (code === 'KeyQ') {
        consumePlaybackKey(event)
        if (event.repeat) return
        emitPreviewMoveRequest('FilterLibrary')
        return
      }
      if (code === 'KeyE') {
        consumePlaybackKey(event)
        if (event.repeat) return
        emitPreviewMoveRequest('CuratedLibrary')
        return
      }
      if (code === 'KeyF') {
        consumePlaybackKey(event)
        return
      }
    }
    if (playback || code === 'KeyF') params.onPlayerInteraction?.()
    const deck = resolveDeckByShiftState(event)

    if (isHorizontalBrowsePhraseJumpHotkey(event)) {
      consumePlaybackKey(event)
      if (event.repeat) return
      params.onJumpPhrase(deck, code === 'KeyA' ? -1 : 1)
      return
    }

    if (hotCueSlot !== null) {
      consumePlaybackKey(event)
      if (event.repeat) return
      params.onHotCueSlot(deck, hotCueSlot)
      return
    }

    if (code === 'Space') {
      consumePlaybackKey(event)
      // 波形加载时事件可能排队。用按键时间读取主轨时钟，避免处理时已经跨过半拍。
      params.onTogglePlayPause(deck, event.timeStamp)
      return
    }

    if (code === 'KeyC') {
      consumePlaybackKey(event)
      if (event.repeat || activeCueDeckByCode.has(code)) return
      if (params.onCueKeyDown(deck)) {
        activeCueDeckByCode.set(code, deck)
      }
      return
    }

    if (code === 'KeyA' || code === 'ArrowLeft') {
      consumePlaybackKey(event)
      if (event.repeat) return
      if (isEditModeActive()) {
        params.onJumpEditBeats?.(-1)
        return
      }
      params.onJumpBar(deck, -1)
      return
    }

    if (code === 'KeyD' || code === 'ArrowRight') {
      consumePlaybackKey(event)
      if (event.repeat) return
      if (isEditModeActive()) {
        params.onJumpEditBeats?.(1)
        return
      }
      params.onJumpBar(deck, 1)
      return
    }

    if (code === 'KeyW' || code === 'ArrowUp') {
      consumePlaybackKey(event)
      if (isEditModeActive()) {
        if (event.repeat) return
        params.onNavigateEditSong?.(-1)
        return
      }
      if (event.shiftKey) {
        clearCrossfaderKeyState()
        if (event.repeat) return
        params.onResetCrossfader()
        return
      }
      if (event.repeat || activeCrossfaderKeys.has(code)) return
      activeCrossfaderKeys.add(code)
      syncCrossfaderRepeat(true)
      return
    }

    if (code === 'KeyS' || code === 'ArrowDown') {
      consumePlaybackKey(event)
      if (isEditModeActive()) {
        if (event.repeat) return
        params.onNavigateEditSong?.(1)
        return
      }
      if (event.shiftKey) {
        clearCrossfaderKeyState()
        if (event.repeat) return
        params.onResetCrossfader()
        return
      }
      if (event.repeat || activeCrossfaderKeys.has(code)) return
      activeCrossfaderKeys.add(code)
      syncCrossfaderRepeat(true)
      return
    }

    if (code === 'KeyQ') {
      consumePlaybackKey(event)
      if (event.repeat) return
      params.onMoveToFilter(deck)
      return
    }

    if (code === 'KeyE') {
      consumePlaybackKey(event)
      if (event.repeat) return
      params.onMoveToCurated(deck)
      return
    }

    if (code === 'KeyF') {
      consumePlaybackKey(event)
      if (event.repeat) return
      params.onDelete(deck)
      return
    }
  }

  const handleKeyUp = (event: KeyboardEvent) => {
    const code = event.code

    if (code === 'KeyC') {
      const deck = activeCueDeckByCode.get(code)
      if (!deck) return
      activeCueDeckByCode.delete(code)
      params.onCueKeyUp(deck)
      return
    }

    if (!activeCrossfaderKeys.has(code)) return
    activeCrossfaderKeys.delete(code)
    syncCrossfaderRepeat(true)
  }

  const handleWindowBlur = () => {
    stopAllKeyboardCuePreview()
    clearCrossfaderKeyState()
  }

  const handleWaveformPreviewState = (payload?: PreviewStatePayload) => {
    if (
      payload?.active &&
      payload?.song?.filePath &&
      payload?.sourceLibraryName &&
      payload?.sourceSongListUUID
    ) {
      previewMoveTarget = {
        song: { ...payload.song },
        sourceLibraryName: String(payload.sourceLibraryName || '').trim(),
        sourceSongListUUID: String(payload.sourceSongListUUID || '').trim(),
        sourcePane:
          payload.sourcePane === 'single' ||
          payload.sourcePane === 'left' ||
          payload.sourcePane === 'right'
            ? payload.sourcePane
            : ''
      }
      return
    }
    const payloadFilePath = String(payload?.filePath || '').trim()
    if (
      !payloadFilePath ||
      sameRendererFilePath(previewMoveTarget?.song.filePath, payloadFilePath)
    ) {
      previewMoveTarget = null
    }
  }

  usePlaybackHotkeyCapture(params.runtime, {
    accepts: isDeckMode,
    onKeyDown: handleKeyDown,
    onKeyUp: handleKeyUp,
    onBlur: handleWindowBlur,
    onInputFocus: clearCrossfaderKeyState
  })

  onMounted(() => {
    emitter.on('waveform-preview:state', handleWaveformPreviewState)
  })

  onUnmounted(() => {
    emitter.off('waveform-preview:state', handleWaveformPreviewState)
  })
}
