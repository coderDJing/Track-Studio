// pnpm exec vitest run src/main/ipc/usbCleanupHandlers.spec.ts
import { EventEmitter } from 'node:events'
import path from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  UsbCleanupItem,
  UsbCleanupProgress,
  UsbCleanupReport
} from '../../shared/pioneerUsbCleanup'
import { registerUsbCleanupHandlers } from './usbCleanupHandlers'

class Sender extends EventEmitter {
  readonly send = vi.fn()
  private destroyed = false
  constructor(readonly id: number) {
    super()
  }
  isDestroyed() {
    return this.destroyed
  }
  close() {
    this.destroyed = true
    this.emit('destroyed')
  }
}

type Handler = (event: { sender: Sender }, value: unknown) => unknown
type Progress = (update: Omit<UsbCleanupProgress, 'runId'>) => void
type DiskState = {
  root: string
  uuid: string
  report: UsbCleanupReport
  index: Map<string, UsbCleanupItem>
  hashes: Map<string, string | null>
}

const usb = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  drive: vi.fn<(root: string) => Promise<{ root: string; deviceIdentity: string }>>(),
  stat: vi.fn<() => Promise<{ dev: number }>>(),
  uuid: vi.fn<() => Promise<string>>(),
  inspect:
    vi.fn<
      (root: string, uuid: string, signal: AbortSignal, update: Progress) => Promise<DiskState>
    >(),
  apply: vi.fn<() => Promise<boolean>>(),
  previewArtwork: vi.fn(),
  applyArtwork: vi.fn(),
  previewMedia: vi.fn(),
  applyMedia: vi.fn(),
  pick: vi.fn(),
  preview: vi.fn<() => { token: string }>(),
  waveform: vi.fn<() => Promise<string>>(),
  add: vi.fn(),
  resolve: vi.fn(),
  verify: vi.fn(),
  editor: vi.fn(),
  guard: vi.fn()
}))

vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: (sender: Sender) => sender },
  dialog: { showOpenDialog: usb.pick },
  ipcMain: { handle: (key: string, handler: Handler) => usb.handlers.set(key, handler) }
}))
vi.mock('../services/pioneerDeviceLibrary/usbCleanupArtwork', () => ({
  UsbArtworkRepair: class {
    canPreview = (id: string) => id === 'art'
    preview = usb.previewArtwork
    apply = usb.applyArtwork
  }
}))
vi.mock('../services/pioneerDeviceLibrary/usbMediaRepair', () => ({
  UsbMediaRepair: class {
    preview = usb.previewMedia
    apply = usb.applyMedia
  }
}))
vi.mock('node:fs/promises', () => ({ default: { stat: usb.stat } }))
vi.mock('../services/libraryMerge/runtime', () => ({ assertLibraryMergeMutationAllowed: vi.fn() }))
vi.mock('../services/pioneerDeviceLibrary/usbIdentity', () => ({ readPioneerUsbUuid: usb.uuid }))
vi.mock('../services/pioneerDeviceLibrary/usbSongEditing', () => ({
  waitForPioneerUsbEdits: vi.fn()
}))
vi.mock('../services/pioneerDeviceLibrary/usbWrite', () => {
  const execute = (_root: string, task: () => Promise<unknown>) => task()
  return {
    readUsbRootIdentity: usb.drive,
    assertUsbRoot: usb.drive,
    assertEditorClosed: usb.editor,
    withPioneerUsbExclusive: execute,
    withPioneerUsbRead: execute
  }
})
vi.mock('../services/pioneerDeviceLibrary/usbLocalRecovery', () => ({
  usbRecovery: () => ({ guard: usb.guard })
}))
vi.mock('../services/pioneerDeviceLibrary/usbWriteFiles', () => ({
  assertUsbFileContainment: vi.fn(),
  resolveUsbFile: (root: string, relative: string) => root + '/' + relative
}))
vi.mock('../services/pioneerDeviceLibrary/usbCleanup', () => ({
  inspectCleanup: usb.inspect,
  cleanupPreview: usb.preview,
  applyCleanup: usb.apply,
  verifyCleanupSelection: usb.verify,
  selectedCleanupItems: (state: DiskState, ids: string[]) => ids.map((id) => state.index.get(id))
}))
vi.mock('../services/pioneerDeviceLibrary/usbCleanupPlaylist', () => ({
  addCleanupTracks: usb.add,
  resolveCleanupSongs: usb.resolve
}))
vi.mock('../services/pioneerDeviceLibrary/usbCleanupWaveform', () => ({
  readCleanupWaveform: usb.waveform
}))

const rootPath = path.resolve('mock-USB')
const request = { rootPath, usbUuid: 'volume-1', runId: 'same-renderer-run-name' }
const selection = { ...request, ids: ['audio'] }
const audio: UsbCleanupItem = { id: 'audio', kind: 'orphan', path: 'Contents/a.mp3', bytes: 1024 }
const prefix = 'pioneer-device-library:cleanup-'
let sender: Sender
let other: Sender

function state(complete = true): DiskState {
  return {
    root: rootPath,
    uuid: request.usbUuid,
    report: { items: [audio], complete, totalBytes: 16384, freeBytes: 8192 },
    index: new Map([[audio.id, audio]]),
    hashes: new Map()
  }
}

async function invoke(owner: Sender, action: string, value: unknown) {
  const handler = usb.handlers.get(prefix + action)
  if (!handler) throw new Error('未注册 ' + action)
  return handler({ sender: owner }, value)
}

function gate() {
  let release!: () => void
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  return { release, ready }
}

const rejected = { ok: false, error: expect.any(String) }
const scan = (owner = sender) => invoke(owner, 'scan', request)
const prepare = (owner = sender) => invoke(owner, 'prepare', selection)
const apply = (token: string, owner = sender) =>
  invoke(owner, 'apply', { runId: request.runId, token })

beforeAll(() => registerUsbCleanupHandlers())
beforeEach(() => {
  vi.resetAllMocks()
  sender = new Sender(10)
  other = new Sender(11)
  usb.drive.mockResolvedValue({ root: rootPath, deviceIdentity: 'device-1' })
  usb.stat.mockResolvedValue({ dev: 7 })
  usb.uuid.mockResolvedValue(request.usbUuid)
  usb.inspect.mockResolvedValue(state())
  usb.preview.mockReturnValue({ token: 'plan' })
  usb.apply.mockResolvedValue(true)
  usb.waveform.mockResolvedValue('preview')
  usb.verify.mockResolvedValue({ fresh: state(), items: [audio] })
})
afterEach(() => {
  sender.close()
  other.close()
  vi.useRealTimers()
})

describe('U 盘清理 IPC 会话', () => {
  it('自动修复只接收当前窗口的单次令牌，忽略调用方提交的文件路径', async () => {
    const req = { runId: request.runId, token: 'ok', path: '../bad' }
    usb.previewMedia.mockResolvedValue({ token: 'ok' })
    usb.applyMedia.mockImplementation(async (_token, _signal, guard) => {
      await guard()
      return { renamed: 1, created: 2 }
    })
    usb.inspect.mockResolvedValueOnce(state(false))
    await scan()
    expect(await invoke(sender, 'media-preview', req)).toEqual(rejected)
    await scan()
    await scan(other)
    expect(await invoke(sender, 'media-apply', req)).toEqual(rejected)
    expect(await invoke(sender, 'media-preview', req)).toEqual({
      ok: true,
      result: { token: 'ok' }
    })
    expect(await invoke(other, 'media-apply', req)).toEqual(rejected)
    expect(await invoke(sender, 'media-apply', req)).toEqual({
      ok: true,
      result: { renamed: 1, created: 2 }
    })
    expect(usb.applyMedia).toHaveBeenCalledWith(
      'ok',
      expect.any(AbortSignal),
      expect.any(Function),
      expect.any(Function)
    )
    expect(await invoke(sender, 'media-apply', req)).toEqual(rejected)
    expect(usb.applyMedia).toHaveBeenCalledOnce()
  })

  it('没有安全修复项、换盘或停止核对时均不允许发布', async () => {
    const req = { runId: request.runId, token: 'ok' }
    await scan()
    usb.previewMedia.mockResolvedValueOnce({ token: '' }).mockResolvedValue({ token: 'ok' })
    await invoke(sender, 'media-preview', req)
    expect(await invoke(sender, 'media-apply', req)).toEqual(rejected)
    await invoke(sender, 'media-preview', req)
    usb.drive.mockResolvedValueOnce({ root: rootPath, deviceIdentity: 'another' })
    expect(await invoke(sender, 'media-apply', req)).toEqual(rejected)
    await scan()
    const started = gate(),
      stopped = gate()
    usb.previewMedia.mockImplementationOnce(async () => {
      started.release()
      await stopped.ready
      return { token: 'ok' }
    })
    const pending = invoke(sender, 'media-preview', req)
    await started.ready
    expect(await prepare()).toEqual(rejected)
    await invoke(sender, 'cancel', request.runId)
    stopped.release()
    expect(await pending).toEqual(rejected)
    expect(await invoke(sender, 'media-apply', req)).toEqual(rejected)
    expect(usb.applyMedia).not.toHaveBeenCalled()
  })

  it('只能使用当前窗口的完整扫描和主进程选择的图片，修复成功后令牌失效', async () => {
    const preview = { runId: request.runId, id: 'art', file: 'fake.jpg' }
    const write = { runId: request.runId, selections: [{ id: 'art', token: 'preview' }] }
    usb.inspect.mockResolvedValueOnce(state(false))
    await scan()
    expect(await invoke(sender, 'artwork-preview', preview)).toEqual(rejected)
    await scan()
    expect(await invoke(sender, 'artwork-apply', write)).toEqual(rejected)
    expect(await invoke(sender, 'artwork-preview', { ...preview, id: 'audio' })).toEqual(rejected)
    usb.previewArtwork.mockResolvedValue({ status: 'ready', token: 'preview' })
    await invoke(sender, 'artwork-preview', preview)
    expect(usb.previewArtwork).toHaveBeenCalledWith('art', expect.any(AbortSignal), undefined)
    const pick = { ...preview, chooseFile: true }
    usb.pick.mockResolvedValueOnce({ canceled: true, filePaths: [] })
    expect(await invoke(sender, 'artwork-preview', pick)).toEqual({ ok: true, result: null })
    usb.pick.mockResolvedValueOnce({ canceled: false, filePaths: ['local.png'] })
    await invoke(sender, 'artwork-preview', pick)
    expect(usb.previewArtwork).toHaveBeenLastCalledWith('art', expect.any(AbortSignal), 'local.png')
    await scan(other)
    expect(await invoke(other, 'artwork-apply', write)).toEqual(rejected)
    usb.applyArtwork.mockResolvedValue({ groups: 1, files: 2 })
    expect(await invoke(sender, 'artwork-apply', write)).toEqual({
      ok: true,
      result: { groups: 1, files: 2 }
    })
    expect(await invoke(sender, 'artwork-apply', write)).toEqual(rejected)
    expect(usb.applyArtwork).toHaveBeenCalledTimes(1)
    expect(usb.apply).not.toHaveBeenCalled()
  })

  it('预览后更换设备或取消扫描时均拒绝补图', async () => {
    const preview = { runId: request.runId, id: 'art' }
    const write = { runId: request.runId, selections: [{ id: 'art', token: 'preview' }] }
    await scan()
    await invoke(sender, 'artwork-preview', preview)
    await invoke(sender, 'cancel', request.runId)
    expect(await invoke(sender, 'artwork-apply', write)).toEqual(rejected)
    await scan()
    await invoke(sender, 'artwork-preview', preview)
    usb.uuid.mockResolvedValueOnce('changed')
    expect(await invoke(sender, 'artwork-apply', write)).toEqual(rejected)
    expect(usb.applyArtwork).not.toHaveBeenCalled()
  })

  it('用窗口身份隔离同名扫描、取消与确认令牌', async () => {
    usb.preview.mockReturnValueOnce({ token: 'first' }).mockReturnValueOnce({ token: 'second' })
    expect(await scan()).toMatchObject({ ok: true })
    expect(await prepare()).toEqual({ ok: true, result: { token: 'first' } })
    expect(await prepare(other)).toEqual(rejected)
    expect(await invoke(other, 'waveform', { ...request, id: 'audio' })).toEqual(rejected)
    await invoke(other, 'cancel', request.runId)
    await scan(other)
    expect(await prepare(other)).toEqual({ ok: true, result: { token: 'second' } })
    expect(await apply('first', other)).toEqual(rejected)
    expect(await apply('second')).toEqual(rejected)
    expect(usb.apply).not.toHaveBeenCalled()
    expect(await apply('first')).toEqual({ ok: true, result: true })
    expect(await apply('second', other)).toEqual({ ok: true, result: true })
    expect(usb.apply).toHaveBeenCalledTimes(2)
  })

  it('扫描中只读已显示音频，取消后丢弃迟到的进度和结果', async () => {
    const started = gate(),
      finish = gate()
    const update = { phase: 'files' as const, items: [audio], checked: 1 }
    usb.inspect.mockImplementationOnce(async (_root, _uuid, _signal, progress) => {
      progress(update)
      started.release()
      await finish.ready
      progress({ ...update, checked: 2 })
      return state()
    })
    const pending = scan()
    await started.ready
    const signal = usb.inspect.mock.calls[0][2]
    expect(sender.send).toHaveBeenCalledWith(prefix + 'progress', {
      ...update,
      runId: request.runId
    })
    expect(other.send).not.toHaveBeenCalled()
    expect(await invoke(sender, 'waveform', { ...request, id: audio.id })).toEqual({
      ok: true,
      result: 'preview'
    })
    expect(await invoke(sender, 'waveform', { ...request, id: 'unseen' })).toEqual(rejected)
    expect(await prepare()).toEqual(rejected)
    expect(await invoke(sender, 'add', selection)).toEqual(rejected)
    expect(await invoke(sender, 'resolve', selection)).toEqual(rejected)
    expect(await apply('plan')).toEqual(rejected)
    await invoke(sender, 'cancel', 'wrong-run')
    expect(signal.aborted).toBe(false)
    await invoke(sender, 'cancel', request.runId)
    expect(signal.aborted).toBe(true)
    finish.release()
    expect(await pending).toEqual(rejected)
    expect(sender.send).toHaveBeenCalledTimes(1)
    expect(sender.listenerCount('destroyed')).toBe(0)
    expect(await prepare()).toEqual(rejected)
    expect(usb.preview).not.toHaveBeenCalled()
    expect(usb.add).not.toHaveBeenCalled()
    expect(usb.resolve).not.toHaveBeenCalled()
  })

  it('扫描完成但存在未读项目时禁用清理和入库操作', async () => {
    usb.inspect.mockResolvedValueOnce(state(false))
    expect(await scan()).toMatchObject({ ok: true, result: { complete: false } })
    expect(await prepare()).toEqual(rejected)
    expect(await invoke(sender, 'add', selection)).toEqual(rejected)
    expect(await invoke(sender, 'resolve', selection)).toEqual(rejected)
    expect(usb.verify).not.toHaveBeenCalled()
    expect(usb.apply).not.toHaveBeenCalled()
  })

  it('丢弃过期或被新确认单取代的令牌', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    usb.preview.mockReturnValueOnce({ token: 'old' }).mockReturnValueOnce({ token: 'new' })
    await scan()
    await prepare()
    await prepare()
    expect(await apply('old')).toEqual(rejected)
    vi.setSystemTime(Date.now() + 10 * 60 * 1000 + 1)
    expect(await apply('new')).toEqual(rejected)
    expect(usb.apply).not.toHaveBeenCalled()
  })

  it('同一令牌提交中及提交后均不能重放，提交中不能替换会话', async () => {
    const started = gate(),
      finish = gate()
    usb.apply.mockImplementationOnce(async () => {
      started.release()
      await finish.ready
      return true
    })
    await scan()
    await prepare()
    const pending = apply('plan')
    await started.ready
    expect(await apply('plan')).toEqual(rejected)
    expect(await scan()).toEqual(rejected)
    expect(await prepare()).toEqual(rejected)
    finish.release()
    expect(await pending).toEqual({ ok: true, result: true })
    expect(await apply('plan')).toEqual(rejected)
    expect(usb.apply).toHaveBeenCalledTimes(1)
    expect(sender.listenerCount('destroyed')).toBe(0)
  })

  it.each(['uuid', 'dev', 'deviceIdentity'])(
    '确认后 %s 改变时拒绝写入，换回原盘后也需重新扫描',
    async (change) => {
      await scan()
      await prepare()
      if (change === 'uuid') usb.uuid.mockResolvedValueOnce('other')
      else if (change === 'dev') usb.stat.mockResolvedValueOnce({ dev: 9 })
      else usb.drive.mockResolvedValueOnce({ root: rootPath, deviceIdentity: 'device-2' })
      expect(await apply('plan')).toEqual(rejected)
      expect(await apply('plan')).toEqual(rejected)
      expect(usb.apply).not.toHaveBeenCalled()
    }
  )

  it('写入失败也会销毁当前会话和令牌', async () => {
    usb.apply.mockRejectedValueOnce(new Error('write interrupted'))
    await scan()
    await prepare()
    expect(await apply('plan')).toEqual({ ok: false, error: 'write interrupted' })
    expect(await apply('plan')).toEqual(rejected)
    expect(await prepare()).toEqual(rejected)
    expect(usb.apply).toHaveBeenCalledTimes(1)
    expect(sender.listenerCount('destroyed')).toBe(0)
  })

  it('扫描被新一轮替换及窗口销毁时清理确认单和监听器', async () => {
    await scan()
    await prepare()
    const firstSignal = usb.inspect.mock.calls[0][2]
    await scan()
    expect(firstSignal.aborted).toBe(true)
    expect(await apply('plan')).toEqual(rejected)
    expect(sender.listenerCount('destroyed')).toBe(1)
    await prepare()
    sender.close()
    expect(sender.listenerCount('destroyed')).toBe(0)
    expect(await apply('plan')).toEqual(rejected)
    expect(usb.apply).not.toHaveBeenCalled()
  })

  it('复核设备期间取消不会发布迟到的确认单', async () => {
    await scan()
    const started = gate(),
      finish = gate()
    usb.stat.mockImplementationOnce(async () => {
      started.release()
      await finish.ready
      return { dev: 7 }
    })
    const pending = prepare()
    await started.ready
    await invoke(sender, 'cancel', request.runId)
    finish.release()
    expect(await pending).toEqual(rejected)
    expect(usb.preview).not.toHaveBeenCalled()
  })

  it('读取波形期间换盘不返回旧盘波形', async () => {
    await scan()
    usb.waveform.mockImplementationOnce(async () => {
      usb.uuid.mockResolvedValue('swapped')
      return 'detached preview'
    })
    expect(await invoke(sender, 'waveform', { ...request, id: audio.id })).toEqual(rejected)
  })
})
