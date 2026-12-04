import { expect, it } from 'vitest'
import { collectVirtualDjFadeSelection } from './virtualDjFade'
const sources = [
  { id: 'track:1', filePath: '/DJ/song.wav' },
  { id: 'clip:2', filePath: '/DJ/song.wav' }
]
it('requires exact project IDs and paths at write time', () => {
  for (const rows of [
    [sources[0]],
    [sources[0], sources[0]],
    [sources[0], { ...sources[1], filePath: '/DJ/moved.wav' }]
  ])
    expect(() => collectVirtualDjFadeSelection(sources, { rows })).toThrow('vdjStale')
})
it('coalesces matching points and skips only conflicting roles on repeated files', () => {
  const values = collectVirtualDjFadeSelection(sources, {
    rows: [
      { ...sources[0], fadeStart: 0, fadeEnd: 21 },
      { ...sources[1], fadeStart: 0, fadeEnd: 33 }
    ]
  })
  expect([...values.values()]).toEqual([
    { points: { fadeStart: 0 }, conflicts: new Set(['fadeEnd']) }
  ])
})
