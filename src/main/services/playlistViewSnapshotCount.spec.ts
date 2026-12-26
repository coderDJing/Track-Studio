import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { computePlaylistIdentityDigest } from './playlistIdentitySignature'
import { setLibraryRelocateActive } from './libraryRelocate/activity'
import {
  beginPlaylistViewSnapshotMutationByRoot,
  drainPlaylistViewVerifications,
  guardPlaylistViewSnapshotSave,
  openPlaylistViewFast,
  schedulePlaylistViewVerification,
  startPlaylistViewSnapshotIdleVerification,
  stopPlaylistViewSnapshotIdleVerification
} from './playlistViewSnapshotService'

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  scan: vi.fn(),
  loadMeta: vi.fn(),
  listCandidates: vi.fn(),
  findUuids: vi.fn(),
  save: vi.fn(),
  send: vi.fn()
}))
vi.mock('../window/mainWindow', () => ({
  default: { instance: { isDestroyed: () => false, webContents: { send: mocks.send } } }
}))
vi.mock('./playlistScanPrepare', () => ({
  listPlaylistAudioFilesWithStat: async () => ({ skipped: 0, files: [] })
}))
vi.mock('./songListScanWorker', () => ({
  onDeferredWaveformAvailability: vi.fn(),
  scanSongListOffMainThread: mocks.scan
}))
vi.mock('../libraryCacheDb/playlistViewSnapshot', () => ({
  loadPlaylistViewSnapshot: mocks.load,
  normalizeSnapshotListRoot: (value: string) => value.replace(/\\/g, '/').toLowerCase(),
  loadPlaylistViewSnapshotMeta: mocks.loadMeta,
  findPlaylistViewSnapshotUuidsByRoot: mocks.findUuids,
  listPlaylistViewSnapshotVerificationCandidates: mocks.listCandidates,
  savePlaylistViewSnapshot: mocks.save,
  touchPlaylistViewSnapshotIdentity: vi.fn(),
  touchPlaylistViewSnapshotVerified: vi.fn(),
  updatePlaylistViewSnapshotMissingWaveformFilePaths: vi.fn()
}))

const listRoot = 'E:/FRKB_database/library/FilterLibrary/AI歌曲'
beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  mocks.load.mockReturnValue({
    items: Array.from({ length: 1001 }, (_, index) => ({ filePath: `${listRoot}/${index}.wav` })),
    itemCount: 1001,
    listRoot,
    revision: 286,
    identityDigest: 'old-1001-track-digest',
    missingWaveformFilePaths: [],
    verifiedAtMs: 1
  })
})

it('移动曲库时等待已有扫描，停止后续核对和定时读库，结束后恢复', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-relocate-verify-'))
  try {
    let finishScan!: () => void
    mocks.listCandidates.mockReturnValue([])
    mocks.loadMeta.mockReturnValue({ verifiedAtMs: 0 })
    mocks.scan.mockReturnValue(
      new Promise<void>((resolve) => {
        finishScan = resolve
      })
    )
    startPlaylistViewSnapshotIdleVerification()
    schedulePlaylistViewVerification({ songListUUID: 'in-flight', listRootAbs: root, delayMs: 0 })
    schedulePlaylistViewVerification({ songListUUID: 'queued', listRootAbs: root, delayMs: 1000 })
    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(() => expect(mocks.scan).toHaveBeenCalledOnce())
    setLibraryRelocateActive(true)
    const drained = vi.fn()
    const waiting = drainPlaylistViewVerifications().then(drained)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(drained).not.toHaveBeenCalled()
    expect(mocks.listCandidates).not.toHaveBeenCalled()
    expect(mocks.loadMeta).toHaveBeenCalledOnce()
    finishScan()
    await waiting
    setLibraryRelocateActive(false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.listCandidates).toHaveBeenCalledOnce()
  } finally {
    setLibraryRelocateActive(false)
    stopPlaylistViewSnapshotIdleVerification()
    await fs.rm(root, { recursive: true, force: true })
  }
})

it('refreshes reordered rows even when the disk identity matches a queued verification', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-track-order-snapshot-'))
  const songListUUID = 'reordered-list'
  const identityDigest = computePlaylistIdentityDigest([])
  const previous = [{ filePath: path.join(root, 'song.mp3'), playlistTrackNumber: 1 }]
  const items = [{ ...previous[0], playlistTrackNumber: 2 }]
  try {
    mocks.findUuids.mockReturnValue([songListUUID])
    mocks.loadMeta.mockReturnValue({ verifiedAtMs: 1, identityDigest })
    mocks.load.mockReturnValue({ items: previous, missingWaveformFilePaths: [] })
    mocks.scan.mockResolvedValue({
      scanData: items,
      identityDigest,
      perf: { skippedCount: 0, failedCount: 0 }
    })
    mocks.save.mockReturnValue(2)
    schedulePlaylistViewVerification({ songListUUID, listRootAbs: root, delayMs: 0 })
    const beforeMutation = guardPlaylistViewSnapshotSave(songListUUID)
    const release = beginPlaylistViewSnapshotMutationByRoot(root)
    const duringMutation = guardPlaylistViewSnapshotSave(songListUUID)
    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.scan).not.toHaveBeenCalled()
    release()
    expect(beforeMutation()).toBe(false)
    expect(duringMutation()).toBe(false)
    expect(guardPlaylistViewSnapshotSave(songListUUID)()).toBe(true)
    await vi.runAllTimersAsync()
    await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1))
    expect(mocks.scan).toHaveBeenCalledTimes(1)
    expect(mocks.send).toHaveBeenCalledWith(
      'playlist:view-refreshed',
      expect.objectContaining({ songListUUID, items, reason: 'content-stale' })
    )
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('playlist snapshot validity', () => {
  it('skips invalidated snapshots for cue rules even when the track count is unchanged', () => {
    const query = { songListUUID: 'cue-playlist', songListPath: listRoot, expectedTrackCount: 1001 }
    const stale = { ...mocks.load(), verifiedAtMs: 0 }
    mocks.load.mockReturnValueOnce(stale).mockReturnValueOnce(stale)
    expect(openPlaylistViewFast({ ...query, requireVerified: true }).hit).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    expect(openPlaylistViewFast(query).hit).toBe(true)
    expect(openPlaylistViewFast({ ...query, requireVerified: true }).hit).toBe(true)
  })

  it('rejects a 1001-item snapshot for a known 1916-track directory without duplicating scans', () => {
    const result = openPlaylistViewFast({
      songListUUID: 'conflicting-playlist',
      songListPath: listRoot,
      expectedTrackCount: 1916
    })
    expect(result.hit).toBe(false)
    expect(result.items).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
    expect(mocks.scan).not.toHaveBeenCalled()
  })

  it.each([1001, undefined])(
    'keeps the fast path when the count is compatible (%s)',
    (expectedTrackCount) => {
      const result = openPlaylistViewFast({
        songListUUID: `compatible-playlist-${expectedTrackCount}`,
        songListPath: listRoot,
        expectedTrackCount
      })
      expect(result.hit).toBe(true)
      expect(result.items).toHaveLength(1001)
      expect(vi.getTimerCount()).toBe(1)
      expect(mocks.scan).not.toHaveBeenCalled()
    }
  )
})
