// @vitest-environment ./tests/vueClientEnvironment.ts
// Run: pnpm exec vitest run src/renderer/src/pages/modules/songPlayer/ScreeningUndoNotice.spec.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h, nextTick, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { HostNode, nodes, renderer, teleportBody, text } from '../../../../../../tests/vueHost'
import { useRuntimeStore } from '@renderer/stores/runtime'
import ScreeningUndoNotice from './ScreeningUndoNotice.vue'

vi.mock('@renderer/utils/translate', () => ({
  t: (key: string, values?: { name: string }) => values?.name ?? key
}))

function mountNotice() {
  vi.useFakeTimers()
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('Element', HostNode)
  vi.stubGlobal('HTMLElement', HostNode)
  setActivePinia(createPinia())
  const runtime = useRuntimeStore()
  runtime.hotkeysScopesHeap = ['windowGlobal']
  const entry = ref<InstanceType<typeof ScreeningUndoNotice>['$props']['entry']>(null)
  const undo = vi.fn()
  const app = renderer.createApp({
    render: () => h(ScreeningUndoNotice, { entry: entry.value, onUndo: undo })
  })
  app.mount(new HostNode('root'))
  return { runtime, entry, undo, app }
}

let ui: ReturnType<typeof mountNotice>
beforeEach(() => {
  ui = mountNotice()
})
afterEach(() => {
  ui.app.unmount()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function press(init: Partial<KeyboardEvent> = {}, target = new HostNode('body')) {
  const event = Object.assign(new Event('keydown', { cancelable: true }), {
    code: 'KeyZ',
    ctrlKey: true,
    ...init
  })
  Object.defineProperty(event, 'target', { value: target })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

it('文件操作未结束时允许排队，提示消失后仍可按键撤销，长按不连发', async () => {
  expect(press()).toBe(false)
  ui.entry.value = { token: '' }
  await nextTick()
  expect(text(teleportBody)).toBe('')
  expect(press()).toBe(true)
  press({ repeat: true })
  expect(ui.undo).toHaveBeenCalledOnce()
  ui.entry.value = { token: 'done', playlistName: 'Peak' }
  await nextTick()
  expect(text(teleportBody)).toContain('Peak')
  expect(text(teleportBody)).toContain('Ctrl+Z')
  await vi.advanceTimersByTimeAsync(5999)
  expect(text(teleportBody)).toContain('Peak')
  await vi.advanceTimersByTimeAsync(1)
  expect(text(teleportBody)).toBe('')
  expect(press({ repeat: true })).toBe(true)
  expect(press()).toBe(true)
  expect(ui.undo).toHaveBeenCalledTimes(2)
  ui.entry.value = null
  await nextTick()
  expect(press()).toBe(false)
})

it('下一笔操作失败时不重放旧提示，旧记录仍可撤销', async () => {
  const first = { token: 'done', playlistName: 'Peak' }
  ui.entry.value = first
  await nextTick()
  expect(text(teleportBody)).toContain('Peak')
  ui.entry.value = { token: '' }
  await nextTick()
  ui.entry.value = first
  await nextTick()
  expect(text(teleportBody)).toBe('')
  expect(press()).toBe(true)
  expect(ui.undo).toHaveBeenCalledOnce()
})

it('新记录替换提示，悬停和焦点都移开才重新计时，可用按钮撤销', async () => {
  ui.entry.value = { token: 'first' }
  await nextTick()
  expect(text(teleportBody)).toContain('player.screeningRecycled')
  await vi.advanceTimersByTimeAsync(5500)
  ui.entry.value = { token: 'second', retained: true }
  await nextTick()
  await vi.advanceTimersByTimeAsync(5500)
  expect(text(teleportBody)).toContain('player.screeningRetained')
  const button = nodes(teleportBody).find((node) => node.type === 'button')!
  const fire = (event: string) => (button.parent!.props[event] as () => void)()
  fire('onMouseenter')
  await nextTick()
  await vi.advanceTimersByTimeAsync(7000)
  fire('onFocusin')
  fire('onMouseleave')
  await nextTick()
  await vi.advanceTimersByTimeAsync(7000)
  expect(text(teleportBody)).toContain('player.screeningRetained')
  ;(button.props.onClick as () => void)()
  expect(ui.undo).toHaveBeenCalledOnce()
  fire('onFocusout')
  await nextTick()
  await vi.advanceTimersByTimeAsync(6000)
  expect(text(teleportBody)).toBe('')
})

it('macOS 显示并响应 Cmd+Z，撤销过程中不重复触发', async () => {
  ui.runtime.setting.platform = 'darwin'
  ui.entry.value = { token: 'done' }
  await nextTick()
  expect(text(teleportBody)).toContain('Cmd+Z')
  expect(press()).toBe(false)
  const command = { ctrlKey: false, metaKey: true }
  expect(press(command)).toBe(true)
  ui.entry.value.busy = true
  await nextTick()
  expect(press(command)).toBe(false)
  expect(ui.undo).toHaveBeenCalledOnce()
})

it('输入、对话框、菜单、双轨、音频编辑和迷你窗口不接管撤销', async () => {
  const { entry, runtime, undo } = ui
  entry.value = { token: 'done' }
  await nextTick()
  for (const type of [
    'input',
    'textarea',
    'select',
    'dialog',
    '[role="menu"]',
    '[role="textbox"]'
  ]) {
    expect(press({}, new HostNode(type))).toBe(false)
  }
  for (const init of [
    { altKey: true },
    { shiftKey: true },
    { ctrlKey: false },
    { metaKey: true },
    { isComposing: true },
    { keyCode: 229 },
    { code: 'KeyY' }
  ])
    expect(press(init)).toBe(false)
  runtime.openConfirmDialogCount = 1
  expect(press()).toBe(false)
  runtime.openConfirmDialogCount = 0
  runtime.hotkeysScopesHeap.push('setAutoOrderDialog')
  expect(press()).toBe(false)
  runtime.hotkeysScopesHeap.pop()
  runtime.activeMenuUUID = 'menu'
  expect(press()).toBe(false)
  runtime.activeMenuUUID = ''
  runtime.mainWindowBrowseMode = 'horizontal'
  expect(press()).toBe(false)
  runtime.mainWindowBrowseMode = 'edit'
  expect(press()).toBe(false)
  runtime.mainWindowBrowseMode = 'browser'
  runtime.miniPlayerSession.open = true
  expect(press()).toBe(false)
  expect(undo).not.toHaveBeenCalled()
})
