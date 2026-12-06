import { expect, it } from 'vitest'
import { buildMixCueSheet } from './mixtapeCueSheet'

it('uses actual WAV name, 75 fps, stable simultaneous entries and safe tags', () => {
  const text = buildMixCueSheet('Set (1).wav', [
    { title: 'B', entrySec: 65.52, artist: 'DJ' },
    { title: 'A', entrySec: 1 },
    { title: 'C"\n', entrySec: 65.521 },
    { title: 'Silent', entrySec: null }
  ])
  expect(text).toContain('FILE "Set (1).wav" WAVE')
  expect(text).toContain('INDEX 01 00:00:00')
  expect(text).toContain('INDEX 01 01:05:39')
  expect(text).toContain('TITLE "B / C′"')
  expect(text).not.toContain('Silent')
  expect(text.match(/TRACK/g)).toHaveLength(2)
})
