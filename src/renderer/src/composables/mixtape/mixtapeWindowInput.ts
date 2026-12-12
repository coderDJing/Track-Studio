import { transportKeys } from './mixtapeShortcuts'

type ValueRef<T> = {
  value: T
}

type MixtapeWindowInputContext = {
  trackContextMenuVisible: ValueRef<boolean>
  beatAlignDialogVisible: ValueRef<boolean>
  transportPreloading: ValueRef<boolean>
  transportPlaying: ValueRef<boolean>
  transportDecoding: ValueRef<boolean>
  outputDialogVisible: ValueRef<boolean>
  chapterDialogVisible: ValueRef<boolean>
  outputRunning: ValueRef<boolean>
  autoGainDialogVisible: ValueRef<boolean>
  closeTrackContextMenu: () => void
  handleTransportStop: () => void
  skipTimelineBars: (bars: number) => void
  handleTransportPlayFromStart: () => void
}

const timelineControlSelector =
  'button, input, textarea, select, a, [contenteditable=true], [role=slider], [role=button], .sample-volume-editor'

export const createMixtapeWindowInputHandlers = (ctx: MixtapeWindowInputContext) => {
  const {
    trackContextMenuVisible,
    beatAlignDialogVisible,
    transportPreloading,
    transportPlaying,
    transportDecoding,
    outputDialogVisible,
    chapterDialogVisible,
    outputRunning,
    autoGainDialogVisible,
    closeTrackContextMenu,
    handleTransportStop,
    skipTimelineBars,
    handleTransportPlayFromStart
  } = ctx

  const handleGlobalPointerDown = (event: PointerEvent) => {
    const target = event.target instanceof Element ? event.target : null
    const timeline = target?.closest<HTMLElement>('.timeline')
    if (event.button === 0 && timeline && !target?.closest(timelineControlSelector)) {
      timeline.focus({ preventScroll: true })
    }
    if (!trackContextMenuVisible.value) return
    if (target?.closest('.mixtape-track-menu')) return
    closeTrackContextMenu()
  }

  const isEditableEventTarget = (target: EventTarget | null) => {
    const element = target as HTMLElement | null
    if (!element) return false
    if (element.isContentEditable) return true
    const tag = element.tagName?.toLowerCase() || ''
    return tag === 'input' || tag === 'textarea' || tag === 'select'
  }

  const handleWindowKeydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return
    if (event.isComposing) return
    if (event.key === 'Escape' && trackContextMenuVisible.value) {
      event.preventDefault()
      closeTrackContextMenu()
      return
    }
    const arrow = event.key === 'ArrowLeft' || event.key === 'ArrowRight'
    if (arrow) {
      const target = event.target instanceof Element ? event.target : null
      if (
        !target?.closest('.timeline') ||
        target.closest(timelineControlSelector) ||
        trackContextMenuVisible.value ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        document.querySelector('[aria-modal="true"]')
      )
        return
    }
    if (!arrow && event.code !== transportKeys.play && event.key !== ' ') return
    const padSpace =
      event.code === transportKeys.play &&
      event.target instanceof Element &&
      event.target.matches('input[data-trial-mix],input[data-live-fx]')
    if (!padSpace && isEditableEventTarget(event.target)) return
    if (event.repeat) {
      event.preventDefault()
      return
    }
    if (
      beatAlignDialogVisible.value ||
      transportPreloading.value ||
      outputDialogVisible.value ||
      chapterDialogVisible.value ||
      outputRunning.value ||
      autoGainDialogVisible.value
    )
      return

    event.preventDefault()
    if (arrow) {
      skipTimelineBars((event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 8 : 1))
      return
    }
    if (transportPlaying.value || transportDecoding.value) {
      handleTransportStop()
      return
    }
    handleTransportPlayFromStart()
  }

  return {
    handleGlobalPointerDown,
    handleWindowKeydown
  }
}
