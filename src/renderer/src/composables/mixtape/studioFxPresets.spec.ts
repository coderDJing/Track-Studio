import { it, expect, vi, afterEach } from 'vitest'
import { readFxPresets, saveFxPreset, parseFxPresets } from './studioFxPresets'
afterEach(() => vi.unstubAllGlobals())
it('allows multiple names per effect, preserves timing and replaces only the matching name', () => {
  const map = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: map.get.bind(map), setItem: map.set.bind(map) })
  const settings = {
    beats: 16,
    range: {
      start: 0,
      end: 1,
      curve: [
        { at: 0, amount: 0, bend: -0.8, feedbackScale: 0.25 },
        { at: 1, amount: 1 }
      ],
      delay: { beats: 0.5, feedback: 0.75 }
    }
  }
  saveFxPreset('delay', ' Tail ', settings)
  saveFxPreset('delay', 'Wide', { beats: 8, range: { start: 0, end: 1 } })
  saveFxPreset('filter', 'Tail', { beats: 4, range: { start: 0, end: 1 } })
  expect(readFxPresets('delay').map((p) => p.name)).toEqual(['Wide', 'Tail'])
  expect(readFxPresets('delay')[1]).toEqual({ ...settings, name: 'Tail' })
  saveFxPreset('delay', 'Tail', { ...settings, beats: 32 })
  expect(readFxPresets('delay').map((p) => p.beats)).toEqual([32, 8])
  expect(saveFxPreset('delay', 'Wide')).toHaveLength(1)
  expect(readFxPresets('filter')[0].beats).toBe(4)
})
it('rejects corrupt entries before loading a preset into a mix', () => {
  expect(
    parseFxPresets('delay', [
      null,
      'a',
      { beats: NaN, name: 'broken' },
      { beats: 4, name: 'x', range: { start: 0, end: 1, curve: [] } }
    ])
  ).toEqual([])
})
