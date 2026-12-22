// Run: pnpm exec vitest run src/main/ipc/horizontalBrowseTransportSnapshotBroadcaster.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import { log } from '../log'
import { TransportBindingLoadError } from './horizontalBrowseTransportBridge'
import {
  startHorizontalBrowseTransportSnapshotBroadcaster,
  stopHorizontalBrowseTransportSnapshotBroadcaster
} from './horizontalBrowseTransportSnapshotBroadcaster'

vi.mock('../window/mainWindow', () => ({ default: { instance: null } }))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
afterEach(() => {
  stopHorizontalBrowseTransportSnapshotBroadcaster()
  vi.clearAllMocks()
  vi.useRealTimers()
})

it('retries a transient snapshot error but stops polling an unloadable binary', () => {
  vi.useFakeTimers()
  const snapshot = vi.fn((): never => {
    throw new TransportBindingLoadError('rust_package unavailable')
  })
  snapshot.mockImplementationOnce(() => {
    throw new Error('transient')
  })
  startHorizontalBrowseTransportSnapshotBroadcaster(snapshot)
  vi.advanceTimersByTime(60_000)
  expect(snapshot).toHaveBeenCalledTimes(2)
  expect(log.error).toHaveBeenCalledExactlyOnceWith(
    '[horizontal-browse-transport:snapshot]',
    expect.stringContaining('transient')
  )
  expect(vi.getTimerCount()).toBe(0)
})

it('reports repeated native snapshot failures at most once per minute and keeps polling', () => {
  vi.useFakeTimers()
  const snapshot = vi.fn((): never => {
    throw new Error('native snapshot failed')
  })
  startHorizontalBrowseTransportSnapshotBroadcaster(snapshot)
  vi.advanceTimersByTime(60_000)
  expect(snapshot).toHaveBeenCalledTimes(240)
  expect(log.error).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(250)
  expect(log.error).toHaveBeenCalledTimes(2)
})
