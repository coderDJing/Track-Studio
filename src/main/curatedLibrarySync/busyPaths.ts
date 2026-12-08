import path from 'node:path'
import mainWindow from '../window/mainWindow'
import {
  cancelKeyAnalysisForPaths,
  isKeyAnalysisPathQueued,
  notifyPlaybackStateChange
} from '../services/keyAnalysisQueue'
import {
  clearPlaybackForegroundForPaths,
  isAbsPathInPlaybackForeground
} from '../services/playbackForegroundActivity'
import {
  horizontalBrowseTransportBridge,
  isHorizontalBrowseTransportRecordingActive
} from '../ipc/horizontalBrowseTransportBridge'
import { broadcastHorizontalBrowseTransportSnapshot } from '../ipc/horizontalBrowseTransportSnapshotBroadcaster'
import type {
  HorizontalBrowseDeckKey,
  HorizontalBrowseTransportSnapshot
} from '../../shared/horizontalBrowseTransport'

const horizontalBrowseLoadedPaths = new Map<HorizontalBrowseDeckKey, string>()

const normalizeAbs = (absPath: string): string => {
  const trimmed = String(absPath || '').trim()
  if (!trimmed) return ''
  const resolved = path.resolve(trimmed)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export const rememberHorizontalBrowseLoadedPath = (
  deck: HorizontalBrowseDeckKey,
  filePath: string | undefined
): void => {
  const normalized = String(filePath || '').trim()
  if (!normalized) {
    horizontalBrowseLoadedPaths.delete(deck)
    return
  }
  horizontalBrowseLoadedPaths.set(deck, normalized)
}

export const clearHorizontalBrowseLoadedPaths = (): void => {
  horizontalBrowseLoadedPaths.clear()
}

const isHorizontalBrowseBusyPath = (absPath: string): boolean => {
  const target = normalizeAbs(absPath)
  if (!target) return false
  for (const loaded of horizontalBrowseLoadedPaths.values()) {
    if (normalizeAbs(loaded) === target) return true
  }
  return false
}

export const isPathBusyForRemoteMutation = (absPath: string): boolean => {
  if (!absPath) return false
  if (isKeyAnalysisPathQueued(absPath)) return true
  if (isAbsPathInPlaybackForeground(absPath)) return true
  return isHorizontalBrowseBusyPath(absPath)
}

export const releaseBusyPathsForRemoteMutation = async (
  absPaths: readonly string[]
): Promise<void> => {
  const uniquePaths: string[] = []
  const seen = new Set<string>()
  for (const rawPath of absPaths) {
    const trimmed = String(rawPath || '').trim()
    const key = normalizeAbs(trimmed)
    if (!trimmed || !key || seen.has(key)) continue
    seen.add(key)
    uniquePaths.push(trimmed)
  }
  if (!uniquePaths.length) return

  const queuedAnalysisPaths = uniquePaths.filter((item) => isKeyAnalysisPathQueued(item))
  if (queuedAnalysisPaths.length) {
    await cancelKeyAnalysisForPaths(queuedAnalysisPaths)
  }

  const matchedDecks: HorizontalBrowseDeckKey[] = []
  for (const [deck, loaded] of horizontalBrowseLoadedPaths.entries()) {
    if (seen.has(normalizeAbs(loaded))) matchedDecks.push(deck)
  }

  const recordingActive = matchedDecks.length > 0 && isHorizontalBrowseTransportRecordingActive()
  const win = mainWindow.instance
  if (!recordingActive && win && !win.isDestroyed()) {
    try {
      win.webContents.send('playback:release-tracks', { paths: uniquePaths })
    } catch {}
  }

  if (matchedDecks.length > 0 && !recordingActive) {
    const nowMs = Date.now()
    let latestSnapshot: HorizontalBrowseTransportSnapshot | null = null
    for (const deck of matchedDecks) {
      horizontalBrowseLoadedPaths.delete(deck)
      try {
        latestSnapshot = horizontalBrowseTransportBridge.setDeckState(deck, nowMs, {
          durationSec: 0,
          currentSec: 0,
          lastObservedAtMs: nowMs,
          playing: false,
          playbackRate: 1,
          masterTempoEnabled: true
        })
      } catch {}
    }
    if (latestSnapshot) {
      notifyPlaybackStateChange(
        [latestSnapshot.top, latestSnapshot.bottom].some((d) => d.playingAudible || d.playing)
      )
      broadcastHorizontalBrowseTransportSnapshot(latestSnapshot)
    }
  }

  if (!recordingActive) {
    clearPlaybackForegroundForPaths(uniquePaths)
  }
}
