// Run: pnpm exec vitest run src/renderer/src/components/globalSongSearchDialog.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { flush, HostNode, nodes, renderer, text } from '../../../../tests/vueHost'
import GlobalSongSearchDialog from './globalSongSearchDialog.vue'

vi.mock('./bubbleBox.vue', () => ({ default: defineComponent({ render: () => null }) }))
vi.mock('hotkeys-js', () => ({ default: vi.fn() }))
vi.mock('@renderer/utils/utils', () => ({
  default: { setHotkeysScpoe: vi.fn(), delHotkeysScope: vi.fn() }
}))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/composables/useDialogTransition', () => ({
  useDialogTransition: () => ({
    dialogVisible: ref(true),
    closeWithAnimation: (done: () => void) => done()
  })
}))
vi.mock('overlayscrollbars-vue', () => ({
  OverlayScrollbarsComponent: defineComponent({
    setup(_, { slots, expose }) {
      expose({ osInstance: () => null })
      return () => h('div', slots.default?.())
    }
  })
}))

let unmount: (() => void) | undefined
afterEach(() => {
  unmount?.()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

type SearchResponse = { items: { title: string }[] }

function pendingSearch() {
  let resolve!: (response: SearchResponse) => void
  const promise = new Promise<SearchResponse>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function mountSearch() {
  vi.useFakeTimers()
  const query = vi.fn<(keyword: string) => Promise<SearchResponse>>()
  vi.stubGlobal('window', {
    electron: {
      process: { platform: 'darwin' },
      ipcRenderer: {
        invoke: (channel: string, payload?: { keyword: string }) =>
          channel === 'song-search:query' && payload ? query(payload.keyword) : Promise.resolve()
      }
    }
  })
  const onLocate = vi.fn()
  const onPlay = vi.fn()
  const root = new HostNode('root')
  const app = renderer.createApp(GlobalSongSearchDialog, { embedded: true, onLocate, onPlay })
  app.directive('dialog-drag', {})
  app.mount(root)
  unmount = () => app.unmount()
  const input = nodes(root).find((node) => node.type === 'input')!
  return {
    query,
    root,
    onLocate,
    onPlay,
    type(value: string) {
      input.value = value
      input.dispatch('input')
    },
    enter: (play = false) =>
      (input.props.onKeydown as (e: Partial<KeyboardEvent>) => void)({
        key: 'Enter',
        metaKey: play,
        preventDefault() {}
      })
  }
}

it('只允许定位和播放当前查询已返回的曲目', async () => {
  const search = mountSearch()
  const disabledActions = () =>
    nodes(search.root)
      .filter((node) => node.type === 'button' && node.props.onClick && 'disabled' in node.props)
      .map((node) => node.props.disabled)
  expect(disabledActions()).toEqual([true, true])
  search.query.mockResolvedValueOnce({ items: [{ title: 'Warmup' }] })
  search.type('Warmup')
  await vi.advanceTimersByTimeAsync(70)
  expect(disabledActions()).toEqual([false, false])
  const pending = pendingSearch()
  search.query.mockReturnValueOnce(pending.promise)
  search.type('Closing')
  search.enter()
  await vi.advanceTimersByTimeAsync(70)
  search.enter(true)
  expect(disabledActions()).toEqual([true, true])
  expect(search.onLocate).not.toHaveBeenCalled()
  expect(search.onPlay).not.toHaveBeenCalled()
  pending.resolve({ items: [{ title: 'Closing' }] })
  await flush()
  search.enter()
  search.enter(true)
  expect(search.onLocate).toHaveBeenCalledWith({ title: 'Closing' })
  expect(search.onPlay).toHaveBeenCalledWith({ title: 'Closing' })
})

it('清空时立即恢复空态，忽略迟到的结果', async () => {
  const search = mountSearch()
  const pending = pendingSearch()
  search.query.mockReturnValueOnce(pending.promise)
  search.type('Closing')
  await vi.advanceTimersByTimeAsync(70)
  search.type(' ')
  await flush()
  expect(text(search.root)).toContain('search.globalSongEmptyHint')
  pending.resolve({ items: [{ title: 'Closing' }] })
  await flush()
  search.enter()
  expect(search.onLocate).not.toHaveBeenCalled()
  expect(text(search.root)).not.toContain('common.loading')
})

it('按下结果行播放按钮的回车只播放该行', async () => {
  const search = mountSearch()
  search.query.mockResolvedValueOnce({ items: [{ title: 'First' }, { title: 'Second' }] })
  search.type('song')
  await vi.advanceTimersByTimeAsync(70)
  const buttons = nodes(search.root).filter((node) => node.props.class === 'play-btn')
  const stopPropagation = vi.fn()
  const preventDefault = vi.fn()
  ;(buttons[1].props.onKeydown as (event: Partial<KeyboardEvent>) => void)({
    key: 'Enter',
    stopPropagation,
    preventDefault
  })
  expect(stopPropagation).toHaveBeenCalled()
  expect(preventDefault).toHaveBeenCalled()
  expect(search.onPlay).toHaveBeenCalledExactlyOnceWith({ title: 'Second' })
  expect(search.onLocate).not.toHaveBeenCalled()
})

it('查询失败时显示错误，重试相同关键词后恢复正常空结果', async () => {
  const search = mountSearch()
  search.query.mockRejectedValueOnce(new Error('query failed')).mockResolvedValueOnce({ items: [] })
  search.type('song')
  await vi.advanceTimersByTimeAsync(70)
  search.enter()
  await flush()
  expect(text(search.root)).toContain('search.globalSongQueryFailed')
  expect(text(search.root)).not.toContain('search.globalSongNoResults')
  const retry = nodes(search.root).find(
    (node) => node.type === 'button' && text(node) === 'common.retry'
  )!
  ;(retry.props.onClick as () => void)()
  await vi.advanceTimersByTimeAsync(70)
  expect(search.query.mock.calls).toEqual([['song'], ['song']])
  expect(text(search.root)).toContain('search.globalSongNoResults')
  expect(text(search.root)).not.toContain('search.globalSongQueryFailed')
})
