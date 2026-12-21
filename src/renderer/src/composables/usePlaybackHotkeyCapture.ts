import { onMounted, onUnmounted } from 'vue'
import type { useRuntimeStore } from '@renderer/stores/runtime'

type Runtime = ReturnType<typeof useRuntimeStore>

const LOCAL_KEYBOARD_TARGETS = [
  'textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"]',
  'dialog, [role="dialog"], [role="alertdialog"], [role="menu"], .base-select__floating',
  '[data-horizontal-browse-next-track], [data-horizontal-browse-popover]'
].join(', ')

const SPACE_CONTROLS = [
  'button, [role="button"], input[type="checkbox"]',
  '[role="treeitem"], [role="columnheader"], [role="tab"]'
].join(', ')

export const hasWindowPlaybackScope = (runtime: Runtime) =>
  !runtime.confirmShow &&
  !runtime.selectSongListDialogShow &&
  runtime.hotkeysScopesHeap.at(-1) === 'windowGlobal'

// 移歌、删除等操作始终让给输入控件。播放键可以在部分非文本控件上使用。
export function isPlaybackInputTarget(target: EventTarget | null, playback = false) {
  if (!(target instanceof Element)) return false
  if (target instanceof HTMLElement && target.isContentEditable) return true
  if (target.closest(LOCAL_KEYBOARD_TARGETS)) return true
  const control = target.closest('input, [role="combobox"], [role="listbox"], [role="slider"]')
  if (!control) return false
  if (!playback) return true
  if (control.matches('[role="slider"], [data-playback-list]')) return false
  if (control.matches('.base-select[aria-expanded="false"]')) return false
  return !(
    control.matches('input[type="checkbox"], input[type="range"]') &&
    control.closest('[data-native-space-activation]')
  )
}

export function consumePlaybackKey(event: KeyboardEvent) {
  event.preventDefault()
  event.stopPropagation()
}

type PlaybackHotkeyCapture = {
  accepts: (event: KeyboardEvent) => boolean
  onKeyDown: (event: KeyboardEvent) => void
  onKeyUp?: (event: KeyboardEvent) => void
  onBlur?: () => void
  onInputFocus?: () => void
}

export function usePlaybackHotkeyCapture(runtime: Runtime, handlers: PlaybackHotkeyCapture) {
  let keyboardFocusPending = false
  let keyboardFocusTarget: EventTarget | null = null
  let playbackSpaceHeld = false

  // 点击或弹窗还原的焦点不等于用户用 Tab 主动选中了这个控件。
  const clearKeyboardFocus = () => {
    keyboardFocusPending = false
    keyboardFocusTarget = null
  }
  const handleFocusIn = (event: FocusEvent) => {
    keyboardFocusTarget = keyboardFocusPending ? event.target : null
    keyboardFocusPending = false
    if (handlers.onInputFocus && isPlaybackInputTarget(event.target)) handlers.onInputFocus()
  }

  const controlOwnsKey = (event: KeyboardEvent) => {
    const target = event.target
    if (isPlaybackInputTarget(target, true)) return true
    if (!(target instanceof Element)) return false
    const keyboardFocused = target === keyboardFocusTarget
    if (keyboardFocused && target.closest('[role="combobox"]')) return true
    if (event.code === 'Space') {
      return keyboardFocused && !event.shiftKey && !!target.closest(SPACE_CONTROLS)
    }
    if (event.code === 'Home' || event.code === 'End') {
      if (target.closest('[role="tablist"], [role="treeitem"]')) keyboardFocusPending = true
      return false
    }
    if (event.code.startsWith('Arrow')) {
      const vertical = event.code === 'ArrowUp' || event.code === 'ArrowDown'
      // 可上下选曲的列表保留方向键，标题栏里的按钮不继承列表的按键。
      if (
        vertical &&
        (target.matches('[data-playback-list]') || target.closest('[role="listbox"]'))
      )
        return true
      if (!keyboardFocused) return false
      if (target.closest('[role="slider"], input[type="range"]')) return true
      const tabs = target.closest('[role="tablist"]')
      if (
        target.closest('[role="treeitem"]') ||
        (tabs && vertical === (tabs.getAttribute('aria-orientation') === 'vertical'))
      ) {
        // 树和标签栏会在方向键事件中将焦点移到相邻项。
        keyboardFocusPending = true
        return true
      }
    }
    return false
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    // 长按期间即使切换 Shift 或焦点，松开仍归首次按下时处理空格的一方。
    if (event.code === 'Space' && event.repeat) {
      if (playbackSpaceHeld) consumePlaybackKey(event)
      return
    }
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
    if (event.ctrlKey || event.metaKey || !hasWindowPlaybackScope(runtime)) return
    if (event.code === 'Tab') {
      keyboardFocusPending = true
      return
    }
    if (!handlers.accepts(event) || controlOwnsKey(event)) return
    handlers.onKeyDown(event)
    if (event.code === 'Space' && event.defaultPrevented) playbackSpaceHeld = true
  }

  const handleKeyUp = (event: KeyboardEvent) => {
    keyboardFocusPending = false
    if (event.code === 'Space' && playbackSpaceHeld) {
      playbackSpaceHeld = false
      consumePlaybackKey(event)
      return
    }
    handlers.onKeyUp?.(event)
  }

  const handleBlur = () => {
    clearKeyboardFocus()
    playbackSpaceHeld = false
    handlers.onBlur?.()
  }

  onMounted(() => {
    window.addEventListener('pointerdown', clearKeyboardFocus, true)
    window.addEventListener('focusin', handleFocusIn, true)
    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('keyup', handleKeyUp, true)
    window.addEventListener('blur', handleBlur)
  })

  onUnmounted(() => {
    handleBlur()
    window.removeEventListener('pointerdown', clearKeyboardFocus, true)
    window.removeEventListener('focusin', handleFocusIn, true)
    window.removeEventListener('keydown', handleKeyDown, true)
    window.removeEventListener('keyup', handleKeyUp, true)
    window.removeEventListener('blur', handleBlur)
  })
}
