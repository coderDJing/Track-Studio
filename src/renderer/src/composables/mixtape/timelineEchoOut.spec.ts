import { expect, it, vi } from 'vitest'
import { echoTailEnd, readEchoOuts } from '@shared/mixtapeEchoOut'
import { connectEchoOutput, scheduleEchoGain } from './timelineEchoOut'
import type { TransportEntry } from './timelineTransportAudioData'
const range = { startSec: 6, endSec: 9, beatSec: 0.5 }
const gain = () => ({ setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() })
it('normalizes saved ranges and rejects overlapping, incomplete and malformed beats', () => {
  expect(readEchoOuts(undefined)).toEqual([])
  expect(
    readEchoOuts([
      { startSec: 0.2, endSec: 1, beatSec: 1 },
      { ...range, startSec: 6.0000001 },
      { ...range, startSec: 7, endSec: 8 },
      { ...range, startSec: 8, endSec: 10 },
      { ...range, beatSec: NaN }
    ])
  ).toEqual([range])
})
it('gates only the outgoing voice and restores it after the transition, including mid-tail seeks', () => {
  const param = gain()
  const entry = { echoOuts: [range], localStartSec: 2 } as TransportEntry
  scheduleEchoGain(entry, { gain: param } as unknown as GainNode, 12, 5)
  expect(param.setValueAtTime).toHaveBeenCalledWith(0, 12)
  expect(param.setValueAtTime).toHaveBeenCalledWith(0, 14)
  expect(param.linearRampToValueAtTime).toHaveBeenCalledWith(1, 14.003)
  const source = { connect: vi.fn() }
  const destination = {} as AudioNode
  expect(
    connectEchoOutput({} as TransportEntry, source as unknown as GainNode, destination)
  ).toBeUndefined()
  expect(source.connect).toHaveBeenCalledWith(destination)
})
it('starts a seeked echo at the correct amplitude and tapers its last frames', () => {
  const param = gain()
  scheduleEchoGain(
    { echoTap: { sourceId: 'a', level: 0.25 }, duration: 0.5 } as TransportEntry,
    { gain: param } as unknown as GainNode,
    4,
    0.1
  )
  expect(param.setValueAtTime).toHaveBeenCalledWith(0.25, 4)
  expect(param.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 4.4)
})

it('lets the wet tail ring past the end of the outgoing audio', () => {
  expect(echoTailEnd([{ startSec: 6, endSec: 6.25, beatSec: 0.5 }], 6.25)).toBe(7.5)
  expect(echoTailEnd([range], 3)).toBe(0)
})
