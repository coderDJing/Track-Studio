import { expect, it } from 'vitest'
import { bridgeOrder, compatibleKeys, harmonicBridges, pitchMatches } from './studioHarmonicBridge'
const songs = ['8A', '11A', '10A', '9A', '9A', '3B'].map((key, i) => ({
  key,
  id: String(i),
  bpm: i === 3 ? 160 : 120
}))
it('finds a short route in musical order, ranks smoother tempos first and preserves all IDs', () => {
  const routes = harmonicBridges(songs, '0', '1')
  expect(routes.map((r) => r.map((s) => s.id))).toEqual([
    ['4', '2'],
    ['3', '2']
  ])
  expect(bridgeOrder(songs, '0', '1', ['4', '2'])).toEqual(['0', '4', '2', '1', '3', '5'])
  expect(bridgeOrder(songs, '1', '2', ['0'])).toEqual(['1', '0', '2', '3', '4', '5'])
})
it('excludes locked and missing items and rejects stale positions and duplicate IDs', () => {
  const locked = songs.map((s) => ({ ...s, linked: s.id === '4', missing: s.id === '3' }))
  expect(harmonicBridges(locked, '0', '1')).toEqual([])
  expect(bridgeOrder(locked, '0', '1', ['4'])).toBeUndefined()
  expect(bridgeOrder(songs, '1', '0', ['4'])).toBeUndefined()
  expect(bridgeOrder(songs, '0', '1', ['2', '2'])).toBeUndefined()
  expect(harmonicBridges(songs, '2', '3')).toEqual([])
})
it('applies directional mood moves to routes and either pitch column', () => {
  const paths = harmonicBridges(songs, '0', '1', 'mood')
  expect(paths.length).toBeGreaterThan(0)
  expect(paths.every((p) => p.length === 1)).toBe(true)
  const incoming = pitchMatches({ key: '10A' }, '8A', 'mood', true)
  expect(incoming.find((s) => s.selected)?.move).toBe('energy')
  const outgoing = pitchMatches({ key: '10A' }, '8A', 'mood')
  expect(outgoing.find((s) => s.selected)?.move).toBe('distant')
})

it('wraps at 12, handles relative keys and compares actual transpositions', () => {
  expect(compatibleKeys('12B')).toEqual(['12B', '12A', '11B', '1B'])
  expect(compatibleKeys('1A')).toContain('12A')
  expect(compatibleKeys('')).toEqual([])
  expect(
    pitchMatches({ originalKey: '8A', pitchSemitones: 2 }, '10A').find((s) => s.selected)?.match
  ).toBe('same')
  expect(pitchMatches({ key: '8A' }, '10A').find((s) => s.shift === 0)?.match).toBe('distant')
})
