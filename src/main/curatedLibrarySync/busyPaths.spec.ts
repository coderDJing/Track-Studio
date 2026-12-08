// Run: pnpm exec vitest run src/main/curatedLibrarySync/busyPaths.spec.ts
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  queuedAnalysis: new Set<string>(),
  cancelKeyAnalysisForPaths: vi.fn(async (paths: string[] | string) => {
    const list = Array.isArray(paths) ? paths : [paths]
    for (const item of list) mocks.queuedAnalysis.delete(item)
  }),
  notifyPlaybackStateChange: vi.fn(),
  foregroundBusy: new Set<string>(),
  clearPlaybackForegroundForPaths: vi.fn((paths: readonly string[]) => {
    for (const item of paths) mocks.foregroundBusy.delete(item)
  }),
  recordingActive: false,
  setDeckState: vi.fn((..._args: unknown[]) => ({
    auditionSuspended: false,
    top: { playingAudible: false, playing: false },
    bottom: { playingAudible: false, playing: false },
    output: {}
  })),
  broadcastSnapshot: vi.fn()
}))

vi.mock('../window/mainWindow', () => ({
  default: {
    instance: {
      isDestroyed: () => false,
      webContents: { send: (...args: unknown[]) => mocks.send(...args) }
    }
  }
}))

vi.mock('../services/keyAnalysisQueue', () => ({
  isKeyAnalysisPathQueued: (filePath: string) => mocks.queuedAnalysis.has(filePath),
  cancelKeyAnalysisForPaths: (paths: string[] | string) => mocks.cancelKeyAnalysisForPaths(paths),
  notifyPlaybackStateChange: (playing: boolean) => mocks.notifyPlaybackStateChange(playing)
}))

vi.mock('../services/playbackForegroundActivity', () => ({
  isAbsPathInPlaybackForeground: (filePath: string) => mocks.foregroundBusy.has(filePath),
  clearPlaybackForegroundForPaths: (paths: readonly string[]) =>
    mocks.clearPlaybackForegroundForPaths(paths)
}))

vi.mock('../ipc/horizontalBrowseTransportBridge', () => ({
  horizontalBrowseTransportBridge: {
    setDeckState: (...args: unknown[]) => mocks.setDeckState(...args)
  },
  isHorizontalBrowseTransportRecordingActive: () => mocks.recordingActive
}))

vi.mock('../ipc/horizontalBrowseTransportSnapshotBroadcaster', () => ({
  broadcastHorizontalBrowseTransportSnapshot: (snapshot: unknown) =>
    mocks.broadcastSnapshot(snapshot)
}))

import {
  clearHorizontalBrowseLoadedPaths,
  isPathBusyForRemoteMutation,
  releaseBusyPathsForRemoteMutation,
  rememberHorizontalBrowseLoadedPath
} from './busyPaths'

describe('busyPaths release', () => {
  beforeEach(() => {
    clearHorizontalBrowseLoadedPaths()
    mocks.queuedAnalysis.clear()
    mocks.foregroundBusy.clear()
    mocks.recordingActive = false
    mocks.send.mockClear()
    mocks.cancelKeyAnalysisForPaths.mockClear()
    mocks.notifyPlaybackStateChange.mockClear()
    mocks.clearPlaybackForegroundForPaths.mockClear()
    mocks.setDeckState.mockClear()
    mocks.broadcastSnapshot.mockClear()
  })

  it('cancels queued analysis, ejects matching dual-deck track, and clears foreground state', async () => {
    const trackPath = 'D:/music/set-track.mp3'
    mocks.queuedAnalysis.add(trackPath)
    mocks.foregroundBusy.add(trackPath)
    rememberHorizontalBrowseLoadedPath('top', trackPath)

    expect(isPathBusyForRemoteMutation(trackPath)).toBe(true)

    await releaseBusyPathsForRemoteMutation([trackPath])

    expect(mocks.cancelKeyAnalysisForPaths).toHaveBeenCalledWith([trackPath])
    expect(mocks.send).toHaveBeenCalledWith('playback:release-tracks', { paths: [trackPath] })
    expect(mocks.setDeckState).toHaveBeenCalledWith(
      'top',
      expect.any(Number),
      expect.objectContaining({ playing: false, durationSec: 0 })
    )
    expect(mocks.broadcastSnapshot).toHaveBeenCalledTimes(1)
    expect(mocks.clearPlaybackForegroundForPaths).toHaveBeenCalledWith([trackPath])
    expect(isPathBusyForRemoteMutation(trackPath)).toBe(false)
  })

  it('keeps dual-deck track busy when dual-deck recording is active', async () => {
    const trackPath = 'D:/music/recording-track.mp3'
    mocks.recordingActive = true
    rememberHorizontalBrowseLoadedPath('bottom', trackPath)

    await releaseBusyPathsForRemoteMutation([trackPath])

    expect(mocks.send).not.toHaveBeenCalled()
    expect(mocks.setDeckState).not.toHaveBeenCalled()
    expect(isPathBusyForRemoteMutation(trackPath)).toBe(true)
  })
})
