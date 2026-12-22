import mainWindow from '../window/mainWindow'
import { reportCaughtError } from '../caughtError'
import { TransportBindingLoadError } from './horizontalBrowseTransportBridge'
import {
  HORIZONTAL_BROWSE_TRANSPORT_SNAPSHOT_EVENT,
  type HorizontalBrowseTransportSnapshot
} from '@shared/horizontalBrowseTransport'

const SNAPSHOT_BROADCAST_INTERVAL_MS = 250

let snapshotBroadcasterTimer: ReturnType<typeof setInterval> | null = null
let lastBroadcastWasActive = false

const hasActiveTransportState = (snapshot: HorizontalBrowseTransportSnapshot) =>
  [snapshot.top, snapshot.bottom].some(
    (deck) => deck.loaded || deck.decoding || deck.playing || deck.syncEnabled
  )

export const broadcastHorizontalBrowseTransportSnapshot = (
  snapshot: HorizontalBrowseTransportSnapshot
) => {
  const targetWindow = mainWindow.instance
  if (!targetWindow || targetWindow.isDestroyed()) return
  const capturedSnapshot: HorizontalBrowseTransportSnapshot = {
    ...snapshot,
    capturedAtEpochMs: Date.now()
  }
  try {
    targetWindow.webContents.send(HORIZONTAL_BROWSE_TRANSPORT_SNAPSHOT_EVENT, capturedSnapshot)
  } catch (error) {
    if (!targetWindow.isDestroyed() && !targetWindow.webContents.isDestroyed()) {
      reportCaughtError('horizontal-browse-transport:send', error)
    }
  }
}

export const startHorizontalBrowseTransportSnapshotBroadcaster = (
  getSnapshot: () => HorizontalBrowseTransportSnapshot
) => {
  if (snapshotBroadcasterTimer) return
  snapshotBroadcasterTimer = setInterval(() => {
    try {
      const snapshot = getSnapshot()
      const active = hasActiveTransportState(snapshot)
      if (!active && !lastBroadcastWasActive) return
      lastBroadcastWasActive = active
      broadcastHorizontalBrowseTransportSnapshot(snapshot)
    } catch (error) {
      if (error instanceof TransportBindingLoadError) {
        // 加载失败已由 bridge 记录，停止轮询同一个无法加载的二进制。
        stopHorizontalBrowseTransportSnapshotBroadcaster()
      } else {
        reportCaughtError('horizontal-browse-transport:snapshot', error)
      }
    }
  }, SNAPSHOT_BROADCAST_INTERVAL_MS)
}

export const stopHorizontalBrowseTransportSnapshotBroadcaster = () => {
  if (!snapshotBroadcasterTimer) return
  clearInterval(snapshotBroadcasterTimer)
  snapshotBroadcasterTimer = null
  lastBroadcastWasActive = false
}
