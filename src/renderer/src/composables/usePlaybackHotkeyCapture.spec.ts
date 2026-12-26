// Run: pnpm exec vitest run src/renderer/src/composables/usePlaybackHotkeyCapture.spec.ts
import { ref } from 'vue'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import { usePlayerHotkeys } from '@renderer/pages/modules/songPlayer/usePlayerHotkeys'
import { useHorizontalBrowseHotkeys } from './horizontalBrowse/useHorizontalBrowseHotkeys'
import { HostNode, renderer } from '../../../../tests/vueHost'

vi.mock('hotkeys-js', () => ({ default: Object.assign(vi.fn(), { unbind: vi.fn() }) }))

class FocusTarget extends EventTarget {
  constructor(
    private selectors: string[],
    private parent?: FocusTarget
  ) {
    super()
  }

  getAttribute(name: string) {
    return this.selectors.includes('[' + name + '="vertical"]') ? 'vertical' : null
  }

  matches(selector: string) {
    return selector.split(',').some((part) => this.selectors.includes(part.trim()))
  }

  closest(selector: string): FocusTarget | null {
    return this.matches(selector) ? this : (this.parent?.closest(selector) ?? null)
  }
}

const nativeArea = new FocusTarget(['[data-native-space-activation]'])
const button = new FocusTarget(['button'], nativeArea)
const search = new FocusTarget(['input'], nativeArea)
const slider = new FocusTarget(['[role="slider"]'])
const cart = new FocusTarget(['[role="listbox"]', '[data-playback-list]'], nativeArea)

function mountHotkeys() {
  const events = new EventTarget()
  vi.stubGlobal('window', events)
  vi.stubGlobal('Element', FocusTarget)
  vi.stubGlobal('HTMLElement', FocusTarget)
  const runtime = useRuntimeStore(createPinia())
  runtime.mainWindowBrowseMode = 'horizontal'
  runtime.hotkeysScopesHeap = ['windowGlobal']
  const browser = {
    togglePlayPause: vi.fn(),
    togglePlaybackRange: vi.fn(),
    volumeUp: vi.fn(),
    volumeDown: vi.fn(),
    seekToPercent: vi.fn(),
    fastForward: vi.fn(),
    fastBackward: vi.fn(),
    jumpSection: vi.fn(),
    previousSong: vi.fn(),
    nextSong: vi.fn(),
    delSong: vi.fn(),
    moveToListLibrary: vi.fn(),
    quickMoveToCurated: vi.fn(),
    moveToLikeLibrary: vi.fn()
  }
  const state = {
    waveformShow: ref(true),
    selectSongListDialogShow: ref(false),
    songsAreaSelectedCount: ref(0),
    activeMenuUUID: ref(''),
    hotkeysEnabled: ref(true)
  }
  const actions = {
    onJumpEditBeats: vi.fn(),
    onNavigateEditSong: vi.fn(),
    onTogglePlayPause: vi.fn(),
    onToggleTransportSync: vi.fn(),
    onCueKeyDown: vi.fn(() => true),
    onCueKeyUp: vi.fn(),
    onHotCueSlot: vi.fn(),
    onJumpBar: vi.fn(),
    onJumpPhrase: vi.fn(),
    onMoveToFilter: vi.fn(),
    onMoveToCurated: vi.fn(),
    onDelete: vi.fn(),
    onNudgeCrossfader: vi.fn(),
    onResetCrossfader: vi.fn()
  }
  const app = renderer.createApp({
    setup() {
      usePlayerHotkeys(browser, state, runtime)
      useHorizontalBrowseHotkeys({ runtime, ...actions })
      return () => null
    }
  })
  app.mount(new HostNode('root'))
  const fire = (
    type: string,
    target: FocusTarget,
    code = '',
    init: Partial<KeyboardEvent> = {}
  ) => {
    const { timeStamp, ...fields } = init
    const event = Object.assign(new Event(type, { cancelable: true }), { code, ...fields })
    if (timeStamp !== undefined) Object.defineProperty(event, 'timeStamp', { value: timeStamp })
    Object.defineProperty(event, 'target', { value: target })
    events.dispatchEvent(event)
    return event.defaultPrevented
  }
  const tabTo = (target: FocusTarget) => {
    fire('keydown', search, 'Tab')
    fire('focusin', target)
    fire('keyup', target, 'Tab')
  }
  return { runtime, browser, state, actions, fire, tabTo, unmount: () => app.unmount() }
}

describe('主窗口播放快捷键与控件焦点', () => {
  let keys: ReturnType<typeof mountHotkeys>
  beforeEach(() => {
    keys = mountHotkeys()
  })

  afterEach(() => {
    keys.unmount()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const modes = ['browser', 'horizontal', 'edit'] as const

  it.each(modes)('%s 还原到自动排歌按钮的焦点不会触发二次点击，主动 Tab 仍可操作按钮', (mode) => {
    const { runtime, actions, browser, fire, tabTo } = keys
    runtime.mainWindowBrowseMode = mode
    tabTo(button)
    expect(fire('keydown', button, 'Space')).toBe(false)
    expect(fire('keyup', button, 'Space')).toBe(false)
    fire('pointerdown', button)
    runtime.hotkeysScopesHeap.push('setAutoOrderDialog')
    fire('focusin', new FocusTarget(['[role="dialog"]']))
    expect(fire('keydown', button, 'Space')).toBe(false)
    runtime.hotkeysScopesHeap.pop()
    fire('focusin', button)
    expect(fire('keydown', button, 'Space')).toBe(true)
    expect(fire('keydown', button, 'Space', { repeat: true })).toBe(true)
    expect(fire('keyup', button, 'Space')).toBe(true)
    expect(actions.onTogglePlayPause.mock.calls).toEqual(
      mode === 'browser' ? [] : [['top', expect.any(Number)]]
    )
    expect(browser.togglePlayPause).toHaveBeenCalledTimes(mode === 'browser' ? 1 : 0)
  })

  it('同一窗口切换模式时，方向、数字和音量键每次只触发当前功能', () => {
    const { runtime, actions, browser, fire } = keys
    for (const mode of modes) {
      runtime.mainWindowBrowseMode = mode
      fire('pointerdown', slider)
      for (const code of ['ArrowRight', 'KeyS', 'Digit3', 'Equal', 'Minus']) {
        expect(fire('keydown', slider, code)).toBe(true)
        fire('keyup', slider, code)
      }
    }
    expect(browser.fastForward).toHaveBeenCalledOnce()
    expect(browser.nextSong).toHaveBeenCalledOnce()
    expect(browser.seekToPercent.mock.calls).toEqual([[0.3]])
    expect(browser.volumeUp).toHaveBeenCalledTimes(3)
    expect(browser.volumeDown).toHaveBeenCalledTimes(3)
    expect(actions.onJumpBar.mock.calls).toEqual([['top', 1]])
    expect(actions.onNudgeCrossfader.mock.calls).toEqual([[-1]])
    expect(actions.onHotCueSlot.mock.calls).toEqual([
      ['top', 2],
      ['top', 2]
    ])
    expect(actions.onJumpEditBeats.mock.calls).toEqual([[1]])
    expect(actions.onNavigateEditSong.mock.calls).toEqual([[1]])
  })

  it.each(modes)('%s 鼠标选完下拉项恢复播放，Tab 到下拉框仍可用键盘选择', (mode) => {
    const { runtime, fire, tabTo } = keys
    runtime.mainWindowBrowseMode = mode
    const closed = new FocusTarget(['[role="combobox"]', '.base-select[aria-expanded="false"]'])
    tabTo(closed)
    expect(fire('keydown', closed, 'Space')).toBe(false)
    expect(fire('keydown', closed, 'ArrowDown')).toBe(false)
    expect(fire('keydown', closed, 'Equal')).toBe(false)
    fire('pointerdown', closed)
    expect(fire('keydown', closed, 'Space')).toBe(true)
    fire('keyup', closed, 'Space')
  })

  it('浏览器模式保留快进快退连发、切歌防连发、区间和进度键，禁用或选歌期间不触发', () => {
    const { runtime, browser, state, fire } = keys
    runtime.mainWindowBrowseMode = 'browser'
    for (const repeat of [false, true]) {
      for (const code of ['KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyR']) {
        fire('keydown', button, code, { repeat })
      }
    }
    fire('keydown', button, 'Backquote', { shiftKey: true })
    fire('keydown', button, 'Numpad0', { key: '0' })
    fire('keydown', button, 'Numpad0', { key: 'Insert' })
    expect(browser.fastBackward).toHaveBeenCalledTimes(4)
    expect(browser.fastForward).toHaveBeenCalledTimes(4)
    expect(browser.jumpSection).not.toHaveBeenCalled()
    expect(browser.previousSong).toHaveBeenCalledOnce()
    expect(browser.togglePlaybackRange).toHaveBeenCalledOnce()
    expect(browser.seekToPercent.mock.calls).toEqual([[0], [1]])
    state.hotkeysEnabled.value = false
    fire('keydown', button, 'Space')
    fire('keyup', button, 'Space')
    state.hotkeysEnabled.value = true
    state.selectSongListDialogShow.value = true
    expect(fire('keydown', button, 'Space')).toBe(false)
    expect(browser.togglePlayPause).not.toHaveBeenCalled()
  })

  it('浏览器模式 Shift 加 A、D 或左右键逐段跳转，长按不连跳，松开再按立即生效', () => {
    const { runtime, browser, fire } = keys
    runtime.mainWindowBrowseMode = 'browser'
    for (const code of ['KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight', 'ArrowRight']) {
      const init = { shiftKey: true, key: code.startsWith('Key') ? code.slice(3) : code }
      expect(fire('keydown', button, code, init)).toBe(true)
      expect(fire('keydown', button, code, { ...init, repeat: true })).toBe(true)
      fire('keyup', button, code, init)
    }
    expect(browser.jumpSection.mock.calls).toEqual([[-1], [1], [-1], [1], [1]])
    expect(browser.fastBackward).not.toHaveBeenCalled()
    expect(browser.fastForward).not.toHaveBeenCalled()
    for (const code of ['KeyW', 'KeyS', 'KeyR', 'Digit2', 'Space']) {
      expect(fire('keydown', button, code, { shiftKey: true })).toBe(false)
    }
  })

  it('输入、选歌、禁用、未加载波形或列表预听时不跳段', () => {
    const { runtime, state, browser, fire } = keys
    runtime.mainWindowBrowseMode = 'browser'
    const jump = (target = button) => fire('keydown', target, 'ArrowRight', { shiftKey: true })
    expect(jump(search)).toBe(false)
    state.selectSongListDialogShow.value = true
    expect(jump()).toBe(false)
    state.selectSongListDialogShow.value = false
    state.hotkeysEnabled.value = false
    jump()
    state.hotkeysEnabled.value = true
    state.waveformShow.value = false
    jump()
    state.waveformShow.value = true
    emitter.emit('waveform-preview:state', {
      active: true,
      song: { filePath: 'preview.mp3' },
      sourceLibraryName: 'FilterLibrary',
      sourceSongListUUID: 'preview-list'
    })
    jump()
    expect(browser.jumpSection).not.toHaveBeenCalled()
    emitter.emit('waveform-preview:state', { active: false })
    jump()
    expect(browser.jumpSection.mock.calls).toEqual([[1]])
  })

  it('浏览模式 Shift+E 只移动一次，输入、按住、预听和选歌期间不移动', () => {
    const { runtime, state, browser, fire, actions } = keys
    runtime.mainWindowBrowseMode = 'browser'
    const press = (target = button, init: Partial<KeyboardEvent> = {}) =>
      fire('keydown', target, 'KeyE', { shiftKey: true, key: 'E', ...init })
    expect(press()).toBe(true)
    press(button, { repeat: true })
    press(button, { shiftKey: false })
    press(button, { ctrlKey: true })
    press(button, { altKey: true })
    press(button, { isComposing: true })
    for (const control of [search, cart, slider]) expect(press(control)).toBe(false)
    state.selectSongListDialogShow.value = true
    press()
    state.selectSongListDialogShow.value = false
    state.hotkeysEnabled.value = false
    press()
    state.hotkeysEnabled.value = true
    state.waveformShow.value = false
    press()
    state.waveformShow.value = true
    emitter.emit('waveform-preview:state', {
      active: true,
      song: { filePath: 'preview.mp3' },
      sourceLibraryName: 'FilterLibrary',
      sourceSongListUUID: 'preview-list'
    })
    press()
    emitter.emit('waveform-preview:state', { active: false })
    runtime.mainWindowBrowseMode = 'horizontal'
    press()
    expect(actions.onMoveToCurated).toHaveBeenCalledWith('bottom')
    expect(browser.quickMoveToCurated).toHaveBeenCalledOnce()
  })

  it('双轨和编辑模式继续自行处理 Shift 组合键', () => {
    const { runtime, actions, browser, fire } = keys
    for (const mode of ['horizontal', 'edit'] as const) {
      runtime.mainWindowBrowseMode = mode
      fire('keydown', button, 'KeyA', { shiftKey: true })
      fire('keydown', button, 'ArrowRight', { shiftKey: true })
    }
    expect(browser.jumpSection).not.toHaveBeenCalled()
    expect(actions.onJumpBar.mock.calls).toEqual([
      ['bottom', -1],
      ['bottom', 1]
    ])
    expect(actions.onJumpEditBeats.mock.calls).toEqual([[-1], [1]])
  })

  it.each(modes)('%s 主动使用键盘浏览曲库树或排序时，方向键和空格留给当前控件', (mode) => {
    const { runtime, fire, tabTo } = keys
    runtime.mainWindowBrowseMode = mode
    const folder = new FocusTarget(['[role="treeitem"]'])
    const child = new FocusTarget([], folder)
    const column = new FocusTarget(['[role="columnheader"]'])
    tabTo(folder)
    expect(fire('keydown', folder, 'ArrowRight')).toBe(false)
    fire('focusin', child)
    fire('keyup', child, 'ArrowRight')
    expect(fire('keydown', child, 'Space')).toBe(false)
    tabTo(column)
    expect(fire('keydown', column, 'Space')).toBe(false)
    fire('pointerdown', column)
    expect(fire('keydown', column, 'Space')).toBe(true)
    fire('keyup', column, 'Space')
  })

  it.each(modes)('%s 可上下选曲的列表保留方向键，播放和标题栏快捷键仍可用', (mode) => {
    const { runtime, fire } = keys
    runtime.mainWindowBrowseMode = mode
    for (const list of [cart, new FocusTarget(['[data-playback-list]'])]) {
      expect(fire('keydown', list, 'ArrowDown')).toBe(false)
      expect(fire('keydown', list, 'KeyW')).toBe(true)
      fire('keyup', list, 'KeyW')
      expect(fire('keydown', list, 'Space')).toBe(true)
      fire('keyup', list, 'Space')
    }
    const headerButton = new FocusTarget(['button'], new FocusTarget(['[data-playback-list]']))
    expect(fire('keydown', headerButton, 'ArrowUp')).toBe(true)
    fire('keyup', headerButton, 'ArrowUp')
  })

  it('关闭自动排歌并还原焦点后，空格与 Shift+空格各只切换对应轨一次', () => {
    const { runtime, actions, fire, tabTo } = keys
    tabTo(button)
    expect(fire('keydown', button, 'Space')).toBe(false)
    expect(fire('keyup', button, 'Space')).toBe(false)
    runtime.hotkeysScopesHeap.push('setAutoOrderDialog')
    const panel = new FocusTarget(['[role="dialog"]'])
    fire('focusin', panel)
    expect(fire('keydown', panel, 'Space')).toBe(false)
    runtime.hotkeysScopesHeap.pop()
    fire('focusin', button)
    for (const shiftKey of [false, true]) {
      const timeStamp = shiftKey ? 1567.5 : 1240
      expect(fire('keydown', button, 'Space', { shiftKey, timeStamp })).toBe(true)
      expect(actions.onTogglePlayPause).toHaveBeenLastCalledWith(
        shiftKey ? 'bottom' : 'top',
        timeStamp
      )
      expect(fire('keydown', button, 'Space', { shiftKey, repeat: true })).toBe(true)
      expect(fire('keyup', button, 'Space')).toBe(true)
    }
    expect(actions.onTogglePlayPause.mock.calls).toEqual([
      ['top', 1240],
      ['bottom', 1567.5]
    ])
  })

  it('Tab 选中控件时保留空格激活和滑块方向键，再次点击同一控件后播放优先', () => {
    const { fire, tabTo, actions } = keys
    tabTo(button)
    expect(fire('keydown', button, 'Space', { shiftKey: true })).toBe(true)
    fire('keyup', button, 'Space')
    fire('pointerdown', button)
    expect(fire('keydown', button, 'Space')).toBe(true)
    fire('keyup', button, 'Space')
    expect(actions.onTogglePlayPause.mock.calls).toEqual([
      ['bottom', expect.any(Number)],
      ['top', expect.any(Number)]
    ])
    tabTo(slider)
    expect(fire('keydown', slider, 'ArrowLeft')).toBe(false)
    fire('pointerdown', slider)
    expect(fire('keydown', slider, 'ArrowLeft')).toBe(true)
    expect(actions.onJumpBar).toHaveBeenCalledWith('top', -1)
    expect(fire('keydown', cart, 'ArrowDown')).toBe(false)
  })

  it('按住空格期间切换 Shift，CUE 和第二轨播放各自收到配对的按下与松开', () => {
    const { fire, tabTo, actions } = keys
    tabTo(button)
    expect(fire('keydown', button, 'Space')).toBe(false)
    expect(fire('keydown', button, 'Space', { repeat: true, shiftKey: true })).toBe(false)
    expect(fire('keyup', button, 'Space', { shiftKey: true })).toBe(false)
    expect(fire('keydown', button, 'Space', { shiftKey: true })).toBe(true)
    expect(fire('keydown', button, 'Space', { repeat: true })).toBe(true)
    expect(fire('keyup', button, 'Space')).toBe(true)
    expect(actions.onTogglePlayPause.mock.calls).toEqual([['bottom', expect.any(Number)]])
  })

  it('曲库竖排标签上的左右键跳小节，普通按钮的 Enter 不受影响', () => {
    const { fire, actions } = keys
    const rail = new FocusTarget(['[role="tablist"]', '[aria-orientation="vertical"]'])
    const tab = new FocusTarget(['button', '[role="tab"]'], rail)
    keys.tabTo(tab)
    expect(fire('keydown', tab, 'ArrowUp')).toBe(false)
    fire('focusin', tab)
    fire('keyup', tab, 'ArrowUp')
    expect(fire('keydown', tab, 'Space')).toBe(false)
    fire('keydown', tab, 'ArrowRight', { shiftKey: true })
    expect(actions.onJumpBar).toHaveBeenCalledWith('bottom', 1)
    expect(fire('keydown', button, 'Enter')).toBe(false)
    expect(fire('keydown', new FocusTarget(['button']), 'Space')).toBe(true)
    expect(actions.onTogglePlayPause).toHaveBeenCalledWith('top', expect.any(Number))
  })

  it.each([
    ['推子或音量旋钮', slider],
    ['曲目篮', cart],
    ['标题栏复选框', new FocusTarget(['input', 'input[type="checkbox"]'], nativeArea)],
    ['录音进度条', new FocusTarget(['input', 'input[type="range"]'], nativeArea)]
  ] as const)('%s 点击后放行播放键，保持移歌和删除隔离', (_, target) => {
    const { fire, actions } = keys
    fire('pointerdown', target)
    fire('focusin', target)
    fire('keydown', target, 'Space')
    fire('keyup', target, 'Space')
    fire('keydown', target, 'KeyC', { shiftKey: true })
    fire('keyup', target, 'KeyC')
    fire('keydown', target, 'KeyX')
    fire('keydown', target, 'Digit3')
    fire('keydown', target, 'KeyA')
    fire('keydown', target, 'KeyD', { altKey: true, shiftKey: true })
    fire('keydown', target, 'KeyS', { shiftKey: true })
    expect(actions.onTogglePlayPause).toHaveBeenCalledWith('top', expect.any(Number))
    expect(actions.onCueKeyDown).toHaveBeenCalledWith('bottom')
    expect(actions.onCueKeyUp).toHaveBeenCalledWith('bottom')
    expect(actions.onToggleTransportSync).toHaveBeenCalledOnce()
    expect(actions.onHotCueSlot).toHaveBeenCalledWith('top', 2)
    expect(actions.onJumpBar).toHaveBeenCalledWith('top', -1)
    expect(actions.onJumpPhrase).toHaveBeenCalledWith('bottom', 1)
    expect(actions.onResetCrossfader).toHaveBeenCalledOnce()
    for (const code of ['KeyQ', 'KeyE', 'KeyF']) {
      expect(fire('keydown', target, code)).toBe(false)
    }
  })

  it.each(modes)('%s 输入、选择、菜单、弹窗和输入法组合期间都不控制播放', (mode) => {
    const { fire, runtime, actions, browser } = keys
    runtime.mainWindowBrowseMode = mode
    for (const selector of [
      'input',
      'textarea',
      'select',
      '[contenteditable="true"]',
      '[role="combobox"]',
      '[role="listbox"]',
      '[role="dialog"]',
      '[role="menu"]',
      '.base-select__floating',
      '[data-horizontal-browse-popover]',
      '[data-horizontal-browse-next-track]'
    ]) {
      const target = new FocusTarget(['button'], new FocusTarget([selector], nativeArea))
      for (const code of ['Space', 'KeyC', 'Digit2', 'ArrowUp', 'KeyD', 'KeyF', 'Equal']) {
        expect(fire('keydown', target, code), selector).toBe(false)
      }
    }
    for (const init of [
      { isComposing: true },
      { keyCode: 229 },
      { ctrlKey: true },
      { metaKey: true }
    ]) {
      expect(fire('keydown', button, 'Space', init)).toBe(false)
    }
    runtime.openConfirmDialogCount++
    expect(fire('keydown', button, 'Space')).toBe(false)
    runtime.openConfirmDialogCount--
    runtime.hotkeysScopesHeap.push('menu')
    expect(fire('keydown', button, 'Space')).toBe(false)
    runtime.hotkeysScopesHeap.pop()
    expect(browser.togglePlayPause).not.toHaveBeenCalled()
    expect(actions.onTogglePlayPause).not.toHaveBeenCalled()
  })

  it('按住推子快捷键切入搜索框会停止连发，离开输入框后不接管自动重复', () => {
    vi.useFakeTimers()
    const { fire, actions } = keys
    fire('keydown', button, 'KeyW')
    vi.advanceTimersByTime(200)
    expect(actions.onNudgeCrossfader).toHaveBeenCalledTimes(2)
    fire('focusin', search)
    vi.advanceTimersByTime(500)
    fire('focusin', button)
    fire('keydown', button, 'KeyW', { repeat: true })
    vi.advanceTimersByTime(500)
    expect(actions.onNudgeCrossfader).toHaveBeenCalledTimes(2)
  })
})
