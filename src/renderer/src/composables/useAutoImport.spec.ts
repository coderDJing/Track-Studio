// Run: pnpm exec vitest run src/renderer/src/composables/useAutoImport.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import {
  emptyAutoImportState,
  type AutoImportRequest,
  type AutoImportResponse,
  type AutoImportState
} from '@shared/autoImport'
import { flush, HostNode, renderer } from '../../../../tests/vueHost'
import { useAutoImport, useAutoImportHost } from './useAutoImport'

const { emit, confirm } = vi.hoisted(() => ({ emit: vi.fn(), confirm: vi.fn() }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/utils/mitt', () => ({ default: { emit } }))
vi.mock('@renderer/components/confirmDialog', () => ({ default: confirm }))

const invoke = vi.fn<(channel: string, input: AutoImportRequest) => Promise<AutoImportResponse>>()
const dispose = vi.fn()
const on = vi.fn(
  (_channel: string, _listener: (event: unknown, state: AutoImportState) => void) => dispose
)
const push = (state: AutoImportState) => on.mock.calls[0][1]({}, state)
const snapshot = (version: number, sessionId = 'session-a'): AutoImportState => ({
  ...emptyAutoImportState(),
  sessionId,
  version
})
const receipt = { id: 'batch', playlistId: 'list', imported: 2, duplicates: 1, failed: 0 }

function deferRequest() {
  let resolve!: (response: AutoImportResponse) => void
  const promise = new Promise<AutoImportResponse>((done) => {
    resolve = done
  })
  invoke.mockReturnValueOnce(promise)
  return resolve
}

let unmount: (() => void) | undefined
function mount(initialLibrary = 'library-a') {
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke, on } } })
  const library = ref(initialLibrary)
  const app = renderer.createApp({
    setup() {
      useAutoImportHost(() => library.value)
      return () => null
    }
  })
  app.mount(new HostNode('root'))
  unmount = () => {
    app.unmount()
    unmount = undefined
  }
  return { library, ...useAutoImport() }
}

afterEach(() => {
  unmount?.()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

it('ignores stale replies and old-session pushes while switching libraries', async () => {
  const first = deferRequest()
  const second = deferRequest()
  const api = mount()
  api.library.value = 'library-b'
  await flush()
  expect(invoke).toHaveBeenCalledTimes(2)
  expect(invoke).toHaveBeenLastCalledWith('auto-import:request', { action: 'state' })

  const stale = { ...snapshot(80), receipt }
  first({ state: stale, error: 'offline' })
  push(stale)
  await flush()
  expect(api.loaded.value).toBe(false)
  expect(api.busy.value).toBe(true)
  expect(api.error.value).toBeUndefined()

  const current = snapshot(1, 'session-b')
  second({ state: current })
  await flush()
  push(stale)
  expect(api.state.value).toEqual(current)
  expect(api.loaded.value).toBe(true)
  expect(api.busy.value).toBe(false)
  expect(emit).not.toHaveBeenCalled()
})

it('replays the newest matching push after the initial reply identifies the session', async () => {
  const finish = deferRequest()
  const api = mount()
  const newest = { ...snapshot(4), receipt }
  push(newest)
  push(snapshot(2))
  push(snapshot(90, 'session-old'))
  expect(emit).not.toHaveBeenCalled()
  expect(api.loaded.value).toBe(false)
  finish({ state: snapshot(1) })
  await flush()
  expect(api.state.value).toEqual(newest)
  expect(emit).toHaveBeenCalledExactlyOnceWith('playlistContentChanged', { uuids: ['list'] })
})

it('drops late action errors after a switch and clears review state when the library closes', async () => {
  invoke.mockResolvedValueOnce({ state: snapshot(1) })
  const api = mount()
  await flush()
  const finish = deferRequest()
  const result = api.configure(api.state.value.config)
  const current = snapshot(2, 'session-b')
  invoke.mockResolvedValueOnce({ state: current })
  api.library.value = 'library-b'
  await flush()
  finish({ state: snapshot(90), error: 'overlap' })
  expect(await result).toBe(false)
  expect(api.state.value).toEqual(current)
  expect(api.error.value).toBeUndefined()
  expect(confirm).not.toHaveBeenCalled()

  api.openReview()
  invoke.mockResolvedValueOnce({ state: current, error: 'stale' })
  await api.act('ignore', ['id'])
  expect(api.error.value).toBe('stale')
  api.library.value = ''
  await flush()
  push({ ...snapshot(3, 'session-b'), receipt })
  expect(api.reviewing.value).toBe(false)
  expect(api.error.value).toBeUndefined()
  expect(api.loaded.value).toBe(false)
  expect(api.state.value).toEqual(emptyAutoImportState())
  expect(emit).not.toHaveBeenCalled()
})

it('shares one listener and disposes it and the library watcher even with a request in flight', async () => {
  const api = mount('')
  const consumer = useAutoImport()
  expect(invoke).not.toHaveBeenCalled()
  expect(on).toHaveBeenCalledExactlyOnceWith('auto-import:changed', expect.any(Function))
  const finish = deferRequest()
  api.library.value = 'library-a'
  await flush()
  expect(consumer.busy.value).toBe(true)
  unmount?.()
  api.library.value = 'library-b'
  finish({ state: { ...snapshot(1), receipt } })
  await flush()
  expect(dispose).toHaveBeenCalledOnce()
  expect(invoke).toHaveBeenCalledOnce()
  expect(consumer.busy.value).toBe(false)
  expect(consumer.loaded.value).toBe(false)
  expect(consumer.state.value).toEqual(emptyAutoImportState())
  expect(emit).not.toHaveBeenCalled()
})

it('keeps the newest version and notifies only once per receipt with imported tracks', async () => {
  invoke.mockResolvedValueOnce({ state: snapshot(1) })
  const api = mount()
  await flush()
  const finish = deferRequest()
  const result = api.act('import', ['id'])
  push({ ...snapshot(3), receipt })
  finish({ state: { ...snapshot(4), receipt } })
  expect(await result).toBe(true)
  push({ ...snapshot(5), receipt })
  push({ ...snapshot(5), receipt: { ...receipt, id: 'same-version' } })
  push({ ...snapshot(2), receipt: { ...receipt, id: 'old' } })
  expect(api.state.value.receipt).toEqual(receipt)
  push({ ...snapshot(6), receipt: { ...receipt, id: 'duplicates', imported: 0 } })
  expect(emit).toHaveBeenCalledExactlyOnceWith('playlistContentChanged', { uuids: ['list'] })
  push({ ...snapshot(7), receipt: { ...receipt, id: 'next', playlistId: 'other' } })
  expect(emit).toHaveBeenCalledTimes(2)
  expect(emit).toHaveBeenLastCalledWith('playlistContentChanged', { uuids: ['other'] })
})

it('blocks concurrent commands and allows a fresh action after saving', async () => {
  invoke.mockResolvedValueOnce({ state: snapshot(1) })
  const api = mount()
  await flush()
  const finish = deferRequest()
  const config = {
    ...api.state.value.config,
    enabled: true,
    folder: 'C:/Inbox',
    playlistId: 'list'
  }
  const saved = api.configure(config)
  expect(api.busy.value).toBe(true)
  expect(await api.configure(config)).toBe(false)
  expect(await api.act('import', ['first'])).toBe(false)
  await api.refresh()
  expect(invoke).toHaveBeenCalledTimes(2)
  expect(invoke).toHaveBeenLastCalledWith('auto-import:request', { action: 'configure', config })
  finish({ state: { ...snapshot(2), config } })
  expect(await saved).toBe(true)
  expect(api.busy.value).toBe(false)
  invoke.mockResolvedValueOnce({ state: snapshot(3) })
  expect(await api.act('ignore', ['first', 'second'])).toBe(true)
  expect(invoke).toHaveBeenLastCalledWith('auto-import:request', {
    action: 'ignore',
    ids: ['first', 'second']
  })
})

it('shows a translated error dialog outside review and keeps review errors inline', async () => {
  invoke.mockResolvedValueOnce({ state: snapshot(1) })
  const api = mount()
  await flush()
  invoke.mockResolvedValueOnce({ state: snapshot(2), error: 'overlap' })
  expect(await api.configure(api.state.value.config)).toBe(false)
  expect(api.error.value).toBe('overlap')
  expect(confirm).toHaveBeenCalledExactlyOnceWith({
    title: 'autoImport.title',
    content: ['autoImport.error.overlap'],
    confirmShow: false
  })
  api.openReview()
  expect(api.error.value).toBeUndefined()
  expect(api.reviewing.value).toBe(true)
  invoke.mockResolvedValueOnce({ state: snapshot(3), error: 'stale' })
  expect(await api.act('import', ['removed'])).toBe(false)
  expect(api.error.value).toBe('stale')
  expect(confirm).toHaveBeenCalledOnce()
  invoke.mockResolvedValueOnce({ state: snapshot(4) })
  await api.refresh()
  expect(api.error.value).toBeUndefined()
})

it('reports initial IPC failure without a dialog and can recover on refresh', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  invoke.mockRejectedValueOnce(new Error('offline'))
  const api = mount()
  await flush()
  expect(log).toHaveBeenCalledOnce()
  expect(api.busy.value).toBe(false)
  expect(api.loaded.value).toBe(true)
  expect(api.state.value.status).toBe('failed')
  expect(api.error.value).toBe('failed')
  expect(confirm).not.toHaveBeenCalled()

  push({ ...snapshot(90, 'session-old'), receipt })
  expect(emit).not.toHaveBeenCalled()
  const current = snapshot(1)
  invoke.mockResolvedValueOnce({ state: current })
  await api.refresh()
  expect(api.state.value).toEqual(current)
  expect(api.error.value).toBeUndefined()
})
