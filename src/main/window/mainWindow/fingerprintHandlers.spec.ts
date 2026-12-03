// Run: pnpm exec vitest run src/main/window/mainWindow/fingerprintHandlers.spec.ts
import path from 'node:path'
import os from 'node:os'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import type { BrowserWindow } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'
import { registerFingerprintHandlers } from './fingerprintHandlers'
import store from '../../store'

const { on, handle, collect, analyze, save, checkMerge } = vi.hoisted(() => ({
  on: vi.fn(),
  handle: vi.fn(),
  collect: vi.fn(),
  analyze: vi.fn(),
  save: vi.fn(),
  checkMerge: vi.fn()
}))
vi.mock('electron', () => ({ ipcMain: { on, handle } }))
vi.mock('../../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../../utils', () => ({
  collectFilesWithExtensions: collect,
  getSongsAnalyseResult: analyze
}))
vi.mock('../../store', () => ({
  default: { databaseDir: '/db', settingConfig: { audioExt: ['.mp3'] }, songFingerprintList: [] }
}))
vi.mock('../../fingerprintStore', () => ({ default: { unionFingerprintListWithStats: save } }))
vi.mock('../../services/libraryMerge/runtime', () => ({
  assertLibraryMergeMutationAllowed: checkMerge
}))

const music = path.resolve('Music')
const song = (name: string) => path.join(music, `${name}.mp3`)
const standardMerge = { totalBefore: 3, totalAfter: 4, addedCount: 1, alreadyExistingCount: 0 }

beforeEach(() => {
  vi.resetAllMocks()
  store.settingConfig.fingerprintMode = 'pcm'
  collect.mockResolvedValue([song('valid')])
  analyze.mockResolvedValue({
    songsAnalyseResult: [{ sha256_Hash: 'hash' }],
    errorSongsAnalyseResult: []
  })
  save.mockResolvedValue(standardMerge)
})

const fixture = () => {
  const send = vi.fn()
  const sendProgress = vi.fn()
  registerFingerprintHandlers({
    sendProgress,
    getWindow: () =>
      ({
        isDestroyed: () => false,
        webContents: { send, isDestroyed: () => false }
      }) as unknown as BrowserWindow
  })
  return {
    send,
    sendProgress,
    run: on.mock.calls.find(([channel]) => channel === 'addSongFingerprint')![1],
    runSelection: handle.mock.calls.find(
      ([channel]) => channel === 'fingerprints:addExistingFromPaths'
    )![1],
    cancel: handle.mock.calls.find(([channel]) => channel === 'fingerprints:cancel')![1]
  }
}

it.each(['merge', 'database'])(
  'reports %s errors without leaving progress running',
  async (step) => {
    const { run, send, sendProgress } = fixture()
    if (step === 'merge')
      checkMerge.mockImplementation(() => {
        throw new Error(step)
      })
    if (step === 'database') save.mockRejectedValue(new Error(step))
    await run({}, [music])
    if (step === 'database') {
      const id = sendProgress.mock.lastCall?.[0].id
      expect(id).toMatch(/^fingerprints_/)
      expect(sendProgress).toHaveBeenLastCalledWith({ id, dismiss: true })
    } else {
      expect(sendProgress).not.toHaveBeenCalled()
    }
    expect(send).toHaveBeenCalledExactlyOnceWith('addSongFingerprintFinished', { error: step })
  }
)

it('pins the mode, scans shared paths once, and reports a partial scan', async () => {
  const { run, send, sendProgress } = fixture()
  const first = song('track')
  const copy = song('copy')
  const broken = path.join(music, 'unreadable')
  collect
    .mockResolvedValueOnce([first, copy])
    .mockResolvedValueOnce([first])
    .mockRejectedValueOnce(new Error('denied'))
  analyze.mockImplementation(async (paths: string[]) => {
    store.settingConfig.fingerprintMode = 'file'
    return {
      songsAnalyseResult: paths.map(() => ({ sha256_Hash: 'same' })),
      errorSongsAnalyseResult: []
    }
  })
  await run({}, [music, path.join(music, 'Set'), broken, music])
  expect(collect).toHaveBeenCalledTimes(3)
  expect(analyze).toHaveBeenCalledExactlyOnceWith([first, copy], expect.any(Function), 'pcm')
  expect(save).toHaveBeenCalledExactlyOnceWith(['same'], 'pcm', expect.any(Function))
  expect(sendProgress).toHaveBeenLastCalledWith({ id: expect.any(String), dismiss: true })
  expect(send).toHaveBeenCalledExactlyOnceWith(
    'addSongFingerprintFinished',
    expect.objectContaining({
      scannedCount: 2,
      duplicatesRemovedCount: 1,
      fingerprintAddedCount: 1,
      scanFailedCount: 1,
      fingerprintMode: 'pcm',
      issues: [{ stage: 'scan', path: broken, reason: 'denied' }]
    }),
    expect.any(String)
  )
})

it('keeps scanning in a batch, rejects a competing job, and cancels before writing', async () => {
  const { run, runSelection, cancel, send, sendProgress } = fixture()
  const paths = Array.from({ length: 40 }, (_, index) => song(String(index)))
  collect.mockResolvedValue(paths)
  analyze.mockImplementation(async (firstBatch: string[]) => {
    expect(firstBatch).toHaveLength(32)
    const progressId = sendProgress.mock.lastCall?.[0].id
    await expect(runSelection({}, { filePaths: paths })).rejects.toThrow('FINGERPRINT_TASK_RUNNING')
    cancel({}, 'stale-job-id')
    cancel({}, progressId)
    return { songsAnalyseResult: [{ sha256_Hash: 'hash' }], errorSongsAnalyseResult: [] }
  })
  await run({}, [music])
  expect(analyze).toHaveBeenCalledTimes(1)
  expect(save).not.toHaveBeenCalled()
  expect(send).toHaveBeenCalledExactlyOnceWith(
    'addSongFingerprintFinished',
    { cancelled: true },
    expect.any(String)
  )
  expect(sendProgress).toHaveBeenLastCalledWith({ id: expect.any(String), dismiss: true })
})

it('reports skipped selection entries independently of codec failures', async () => {
  const { runSelection, send } = fixture()
  const dir = await mkdtemp(path.join(os.tmpdir(), 'frkb-fingerprint-selection-'))
  try {
    const valid = path.join(dir, 'valid.mp3')
    const unreadableAudio = path.join(dir, 'broken.mp3')
    const missing = path.join(dir, 'missing.mp3')
    const mislabeledFolder = path.join(dir, 'folder.mp3')
    await Promise.all([
      mkdir(mislabeledFolder),
      writeFile(valid, ''),
      writeFile(unreadableAudio, '')
    ])
    analyze.mockResolvedValue({
      songsAnalyseResult: [{ sha256_Hash: 'hash' }],
      errorSongsAnalyseResult: [{ file_path: unreadableAudio, error: 'codec' }]
    })
    await runSelection({}, { filePaths: [valid, unreadableAudio, missing, mislabeledFolder] })
    expect(send).toHaveBeenCalledExactlyOnceWith(
      'fingerprints:addExistingFinished',
      expect.objectContaining({
        scannedCount: 2,
        skippedCount: 2,
        analyzeFailedCount: 1,
        issues: expect.arrayContaining([
          { stage: 'analysis', path: unreadableAudio, reason: 'codec' }
        ])
      }),
      expect.any(String)
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
