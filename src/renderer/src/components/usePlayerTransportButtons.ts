import { computed, onUnmounted } from 'vue'
import { resolvePlaybackSeekStep } from '@shared/playbackSeek'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'

const REPEAT_DELAY_MS = 350
const REPEAT_INTERVAL_MS = 160

export function usePlayerTransportButtons(
  emits: (
    event: 'pause' | 'play' | 'fastForward' | 'fastBackward' | 'nextSong' | 'previousSong'
  ) => void
) {
  const runtime = useRuntimeStore()
  const fastBackwardLabel = computed(() => {
    const { unit, value } = resolvePlaybackSeekStep(runtime.setting, -1)
    const key = unit === 'bars' ? 'player.fastBackwardBars' : 'player.fastBackwardSeconds'
    return t(key, { count: value })
  })
  const fastForwardLabel = computed(() => {
    const { unit, value } = resolvePlaybackSeekStep(runtime.setting, 1)
    const key = unit === 'bars' ? 'player.fastForwardBars' : 'player.fastForwardSeconds'
    return t(key, { count: value })
  })

  const handlePause = () => {
    emits('pause')
  }

  const handlePlay = () => {
    emits('play')
  }

  let repeatDelayTimer: ReturnType<typeof setTimeout> | null = null
  let repeatIntervalTimer: ReturnType<typeof setInterval> | null = null
  let activePointerId: number | null = null
  let activeCaptureEl: HTMLElement | null = null

  const stopTransportRepeat = () => {
    if (repeatDelayTimer) {
      clearTimeout(repeatDelayTimer)
      repeatDelayTimer = null
    }
    if (repeatIntervalTimer) {
      clearInterval(repeatIntervalTimer)
      repeatIntervalTimer = null
    }
    if (activeCaptureEl && activePointerId !== null) {
      try {
        if (activeCaptureEl.hasPointerCapture?.(activePointerId)) {
          activeCaptureEl.releasePointerCapture(activePointerId)
        }
      } catch {}
    }
    activePointerId = null
    activeCaptureEl = null
    window.removeEventListener('pointerup', handlePointerEnd)
    window.removeEventListener('pointercancel', handlePointerEnd)
    window.removeEventListener('blur', stopTransportRepeat)
  }

  const handlePointerEnd = (event: PointerEvent) => {
    if (activePointerId !== null && event.pointerId !== activePointerId) return
    stopTransportRepeat()
  }

  const startTransportRepeat = (
    event: PointerEvent | undefined,
    action: 'fastForward' | 'fastBackward'
  ) => {
    if (event && (!event.isPrimary || event.button !== 0)) return
    stopTransportRepeat()
    emits(action)
    if (event) {
      activePointerId = event.pointerId
      const target = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
      if (target) {
        activeCaptureEl = target
        try {
          target.setPointerCapture?.(event.pointerId)
        } catch {}
      }
    }
    repeatDelayTimer = setTimeout(() => {
      repeatDelayTimer = null
      repeatIntervalTimer = setInterval(() => {
        emits(action)
      }, REPEAT_INTERVAL_MS)
    }, REPEAT_DELAY_MS)
    window.addEventListener('pointerup', handlePointerEnd)
    window.addEventListener('pointercancel', handlePointerEnd)
    window.addEventListener('blur', stopTransportRepeat)
  }

  const handleFastForward = (event?: PointerEvent) => {
    startTransportRepeat(event, 'fastForward')
  }

  const handleFastBackward = (event?: PointerEvent) => {
    startTransportRepeat(event, 'fastBackward')
  }

  const handleNextSong = () => {
    emits('nextSong')
  }

  const handlePreviousSong = () => {
    emits('previousSong')
  }

  onUnmounted(stopTransportRepeat)

  return {
    fastBackwardLabel,
    fastForwardLabel,
    handlePause,
    handlePlay,
    handleFastForward,
    handleFastBackward,
    stopTransportRepeat,
    handleNextSong,
    handlePreviousSong
  }
}
