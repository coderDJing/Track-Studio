import { expect, it, vi } from 'vitest'
import { createAudioPlaybackGate, createAudioSinkRouter, type AudioSink } from './audioSinkRouting'

function pending() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

it('serializes changes on one sink and waits for the newest selection after an older failure', async () => {
  const first = pending()
  const latest = pending()
  const sink = {
    setSinkId: vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(latest.promise)
  }
  const report = vi.fn()
  const routing = createAudioSinkRouter(() => sink, report)
  routing.select('headphones')
  const older = routing.sync()!
  await vi.waitFor(() => expect(sink.setSinkId).toHaveBeenCalledWith('headphones'))
  routing.select('speakers')
  const newer = routing.sync()!
  expect(sink.setSinkId).toHaveBeenCalledTimes(1)
  first.reject(new Error('headphones removed'))
  await vi.waitFor(() => expect(sink.setSinkId).toHaveBeenCalledWith('speakers'))
  expect(report).not.toHaveBeenCalled()
  latest.resolve()
  await Promise.all([older, newer])
  expect(report.mock.calls.every(([device]) => device === 'speakers')).toBe(true)
})

it('routes a replacement sink and defers playback until it is ready', async () => {
  const first = pending()
  const latest = pending()
  let sink = { setSinkId: vi.fn(() => first.promise) }
  const routing = createAudioSinkRouter(() => sink)
  const resume = vi.fn()
  const onBlocked = vi.fn()
  const gate = createAudioPlaybackGate(routing, onBlocked)
  routing.select('usb')
  expect(gate.wait(resume)).toBe(true)
  await vi.waitFor(() => expect(sink.setSinkId).toHaveBeenCalledOnce())
  sink = { setSinkId: vi.fn(() => latest.promise) }
  first.reject(new Error('old context closed'))
  await vi.waitFor(() => expect(sink.setSinkId).toHaveBeenCalledWith('usb'))
  expect(resume).not.toHaveBeenCalled()
  expect(onBlocked).not.toHaveBeenCalled()
  latest.resolve()
  await vi.waitFor(() => expect(resume).toHaveBeenCalledOnce())
})

it('revalidates an active device after hotplug and cancels delayed playback on pause', async () => {
  const initial = pending()
  const sink = {
    setSinkId: vi.fn().mockReturnValueOnce(initial.promise).mockResolvedValueOnce(undefined)
  }
  const routing = createAudioSinkRouter(() => sink)
  const resume = vi.fn()
  const gate = createAudioPlaybackGate(routing, vi.fn())
  routing.select('usb')
  gate.wait(resume)
  await vi.waitFor(() => expect(sink.setSinkId).toHaveBeenCalledOnce())
  const reconnecting = routing.reconnect()
  gate.cancel()
  initial.resolve()
  await reconnecting
  expect(sink.setSinkId.mock.calls).toEqual([['usb'], ['usb']])
  expect(resume).not.toHaveBeenCalled()
})

it('keeps the default usable without setSinkId and rejects a nondefault selection', async () => {
  const sink: AudioSink = {}
  const routing = createAudioSinkRouter(() => sink)
  routing.select('default')
  expect(routing.sync()).toBeUndefined()
  routing.select('usb')
  await expect(routing.sync()).rejects.toThrow('setSinkIdUnsupported')
})
