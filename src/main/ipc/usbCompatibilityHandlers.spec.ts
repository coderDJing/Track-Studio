// pnpm exec vitest run src/main/ipc/usbCompatibilityHandlers.spec.ts
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, writeFile, rm, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { registerUsbCompatibilityHandlers } from './usbCompatibilityHandlers'
import type { Catalog } from '../../shared/usbCompatibilityCatalog'
import { audioFacts, needsDemux } from '../services/usbCompatibility/audio'

class Sender extends EventEmitter {
  constructor(readonly id: number) {
    super()
  }
  send = vi.fn()
  isDestroyed = () => false
}
type Handler = (e: { sender: Sender }, payload: unknown) => unknown
const fake = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  local: '',
  store: { databaseDir: '' },
  identity: 'drive',
  uuid: 'uuid',
  inspect: vi.fn<(_req: unknown, signal: AbortSignal) => Promise<Catalog>>(),
  resolve: vi.fn()
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (name: string, handler: Handler) => fake.handlers.set(name, handler) },
  app: { getPath: () => fake.local }
}))
vi.mock('../store', () => ({ default: fake.store }))
vi.mock('../services/pioneerDeviceLibrary/deviceDetection', () => ({
  readPioneerVolumeFormat: async () => 'FAT32'
}))
vi.mock('../services/pioneerDeviceLibrary/usbIdentity', () => ({
  readPioneerUsbUuid: async () => fake.uuid
}))
vi.mock('../services/pioneerDeviceLibrary/usbWrite', () => ({
  readUsbRootIdentity: async (root: string) => ({ root, deviceIdentity: fake.identity }),
  withPioneerUsbRead: (_root: string, fn: () => Promise<unknown>) => fn()
}))
vi.mock('../services/pioneerDeviceLibrary/compatibility', () => ({
  inspectCatalog: fake.inspect,
  resolveCatalogTracks: fake.resolve
}))
vi.mock('../services/audioTimeBasisOffset', () => ({
  resolveBundledFfprobePath: () => {
    throw Error('unexpected probe')
  }
}))

// A one-frame stereo PCM fixture. No decoder or real USB device required.
function wave(rate = 44100) {
  const b = Buffer.alloc(48)
  b.write('RIFF')
  b.writeUInt32LE(40, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(2, 22)
  b.writeUInt32LE(rate, 24)
  b.writeUInt32LE(rate * 4, 28)
  b.writeUInt16LE(4, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(4, 40)
  return b
}
const root = () => path.join(fake.local, 'device')
const sender = new Sender(1)
const invoke = (method: string, value: unknown, owner = sender) =>
  fake.handlers.get('pioneer-device-library:compatibility-' + method)!({ sender: owner }, value)
const scan = (force = false) =>
  invoke('scan', {
    rootPath: root(),
    libraryType: 'oneLibrary',
    usbUuid: 'uuid',
    runId: 'session',
    force
  })
const resolve = (ids = ['A'], owner = sender) => invoke('resolve', { runId: 'session', ids }, owner)
beforeAll(() => registerUsbCompatibilityHandlers())
beforeEach(async () => {
  vi.clearAllMocks()
  fake.local = await mkdtemp(path.join(tmpdir(), 'compatibility-spec-'))
  await mkdir(root())
  await writeFile(path.join(root(), 'song.wav'), wave())
  fake.store.databaseDir = fake.local
  fake.identity = 'drive'
  fake.uuid = 'uuid'
  fake.resolve.mockResolvedValue([])
  fake.inspect.mockImplementation(async () => ({
    playlists: [],
    libraries: ['oneLibrary'],
    differences: [],
    errors: [],
    tracks: [
      {
        id: 'A',
        title: 'A',
        artist: 'X',
        path: 'song.wav',
        entries: { oneLibrary: { trackId: 2 } }
      }
    ]
  }))
})
afterEach(async () => {
  sender.emit('destroyed')
  await rm(fake.local, { recursive: true, force: true })
})
it('probes actual PCM, reuses headers but always reads the library again and supports forced checks', async () => {
  const features = { codec: 'pcm', container: 'wav', bitDepth: 16, sampleRate: 44100, channels: 2 }
  expect(await scan()).toMatchObject({
    ok: true,
    result: { cached: 0, fileSystem: 'FAT32', audio: { A: { facts: features } } }
  })
  expect(sender.send).toHaveBeenCalledWith(
    'pioneer-device-library:compatibility-progress',
    expect.objectContaining({ phase: 'tracks', checked: 1, total: 1 })
  )
  expect(await scan()).toMatchObject({ result: { cached: 1 } })
  expect(await scan(true)).toMatchObject({ result: { cached: 0 } })
  expect(fake.inspect).toHaveBeenCalledTimes(3)
  expect(await readdir(root())).toEqual(['song.wav'])
  expect(await readFile(path.join(root(), 'song.wav'))).toEqual(wave())
})
it('requires an independent container check for AAC reported in an mp3', () => {
  const facts = audioFacts(
    {
      codec: 'AAC',
      container: 'ADTS/MPEG-4',
      sampleRate: 64000,
      numberOfChannels: 2,
      tagTypes: [],
      trackInfo: []
    },
    'song.mp3'
  )
  expect(needsDemux(facts)).toBe(true)
})
it('rejects other senders, stale files, out-of-scope IDs and inaccessible SET targets', async () => {
  await scan()
  expect(await resolve(['A'], new Sender(2))).toMatchObject({ ok: false })
  expect(await resolve(['B'])).toMatchObject({ ok: false })
  expect(await resolve(['A', 'A'])).toMatchObject({ ok: false })
  fake.store.databaseDir = root()
  expect(await resolve()).toMatchObject({ ok: false })
  fake.store.databaseDir = fake.local
  expect(await resolve()).toMatchObject({ ok: true })
  await writeFile(path.join(root(), 'song.wav'), Buffer.concat([wave(48000), Buffer.alloc(4)]))
  expect(await resolve()).toMatchObject({ ok: false })
  expect(fake.resolve).toHaveBeenCalledTimes(1)
  expect(await scan()).toMatchObject({
    result: { cached: 0, audio: { A: { facts: { sampleRate: 48000 } } } }
  })
})
it('rejects another disk at the same path and discards completed runs after closing', async () => {
  await scan()
  fake.identity = 'swapped'
  expect(await resolve()).toMatchObject({ ok: false })
  fake.identity = 'drive'
  fake.uuid = 'other'
  expect(await resolve()).toMatchObject({ ok: false })
  fake.uuid = 'uuid'
  sender.emit('destroyed')
  expect(await resolve()).toMatchObject({ ok: false })
  expect(fake.resolve).not.toHaveBeenCalled()
})
it('aborts an active read on cancellation and ignores late results', async () => {
  let started!: () => void
  const ready = new Promise<void>((done) => {
    started = done
  })
  fake.inspect.mockImplementationOnce(
    (_req, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        started()
      })
  )
  const active = scan()
  await ready
  invoke('cancel', 'session')
  expect(await active).toMatchObject({ ok: false, error: 'USB_CANCELLED' })
  expect(await resolve()).toMatchObject({ ok: false })
  expect(sender.listenerCount('destroyed')).toBe(0)
})
it('reports missing files independently and does not allow their import', async () => {
  await rm(path.join(root(), 'song.wav'))
  expect(await scan()).toMatchObject({ ok: true, result: { audio: { A: { issue: 'missing' } } } })
  expect(await resolve()).toMatchObject({ ok: false })
})
it('automatically stops pending catalog reads if a different USB appears on that drive', async () => {
  fake.inspect.mockImplementationOnce(
    (_req, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        fake.uuid = 'replacement'
      })
  )
  expect(await scan()).toMatchObject({ ok: false, error: 'USB_DEVICE_CHANGED' })
  expect(sender.listenerCount('destroyed')).toBe(0)
})
