// pnpm exec vitest run studioScratchAudio
import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { readStudioTrackBlocks, readStudioFxRanges } from '@shared/mixtapeStudioTransitionFx'
import {
  validScratchPattern,
  scratchMoves,
  scratchPosition,
  readScratch,
  scratchPatterns
} from '@shared/mixtapeScratch'
import { externalSampleAudio } from './externalSampleAudio'
import { scratchProgram } from './studioScratchAudio'

const rate = 8000
const channels = [1, -0.5].map((k) =>
  Float32Array.from({ length: rate * 8 }, (_, i) => (k * i) / (8 * rate))
)
const buffer = {
  length: rate * 8,
  duration: 8,
  sampleRate: rate,
  numberOfChannels: 2,
  getChannelData: (c: number) => channels[c]
}
function program(pattern: string, incoming = false, mix = 1, easing = 0) {
  const sample = externalSampleAudio(
    {
      id: 'scr',
      trackId: '',
      kind: 'full',
      sourceStartSec: 2,
      sourceEndSec: 6,
      startSec: 10,
      gainDb: 0,
      externalSource: { filePath: 'C:/test.wav', durationSec: 8 },
      studioFxRanges: { scratch: { start: 3, end: 4, scratch: { pattern, incoming, easing }, mix } }
    },
    false,
    () => true
  )!.sample
  return scratchProgram(sample, buffer, sample.studioFx![0])!
}
type Processor = new (opts: { processorOptions: { programs: ReturnType<typeof program>[] } }) => {
  process: (
    input: Float32Array[][],
    output: Float32Array[][],
    params: Record<string, Float32Array>
  ) => boolean
}
let ProcessorClass: Processor
runInNewContext(readFileSync('src/renderer/src/workers/mixtapeScratch.worklet.js', 'utf8'), {
  sampleRate: rate,
  currentTime: 0,
  AudioWorkletProcessor: class {
    port = {}
  },
  registerProcessor(name: string, ctor: Processor) {
    if (name === 'mixtape-scratch') ProcessorClass = ctor
  }
})
function render(p: ReturnType<typeof program>, start = 11) {
  const node = new ProcessorClass({ processorOptions: { programs: [p] } })
  const dry = new Float32Array(rate).fill(0.125)
  const bus = [new Float32Array(rate), new Float32Array(rate)]
  node.process([[dry, dry]], [bus], {
    active: Float32Array.of(1),
    timelineOrigin: Float32Array.of(start)
  })
  return bus
}
it('normalizes scratch settings only on scratch blocks and guards the pattern language', () => {
  for (const p of scratchPatterns) expect(validScratchPattern(p.pattern)).toBe(true)
  for (const p of ['EA..q', '', 'S', 'AAA.', 'A'.repeat(33), '.B', 'A '.repeat(64)])
    expect(validScratchPattern(p)).toBe(false)
  const setting = readScratch({ pattern: 'Ba.R<', easing: 0.2, incoming: true })
  const base = { id: 's', effect: 'scratch', startBeat: 0, endBeat: 2, scratch: setting }
  expect(readStudioTrackBlocks([base])[0]).toEqual(base)
  expect(readStudioTrackBlocks([{ ...base, effect: 'gate' }])[0].scratch).toBeUndefined()
  expect(
    readStudioFxRanges({ scratch: { start: 0, end: 1, scratch: setting } }).scratch?.scratch
  ).toEqual(setting)
})
it('divides notes into beats, interpolating eased strokes but keeping releases linear', () => {
  const { length, moves } = scratchMoves('Qa.R<')
  expect(length).toBe(2)
  expect(moves[1]).toMatchObject({ silent: true, from: 1, to: 0, at: 0.5, end: 1 })
  expect(scratchPosition(moves[0], 0.25, 1)).toBeCloseTo(0.15625)
  expect(scratchPosition(moves[2], 0.25, 1)).toBeCloseTo(0.125)
  expect(moves[3].to).toBe(0)
})
it('plays the correct stereo material at both anchors and leaves dry samples outside the block', () => {
  const p = program('EA')
  expect(p.start).toBe(11)
  expect(p.end).toBe(12)
  const [l, r] = render(p)
  expect(l[1000]).toBeCloseTo((3 + 0.0625) / 8)
  expect(r[1000]).toBeCloseTo(-l[1000] / 2)
  expect(l[1000]).toBeCloseTo(l[3000])
  expect(render(program('EA', true))[0][1000]).toBeCloseTo((4 + 0.0625) / 8)
  expect(render(p, 10)[0][7000]).toBe(0.125)
  expect(render(p, 12)[0][3000]).toBe(0.125)
  expect(render(program('EA', false, 0))[0][900]).toBe(0.125)
})
it('cuts lowercase strokes, reverses releases, and reproduces a seek in mid-pattern', () => {
  const p = program('Ea.R<')
  const [l] = render(p)
  expect(l[3000]).toBe(0)
  expect(l[5000]).toBeCloseTo((3 + 0.125) / 8)
  expect(l[5000]).toBeCloseTo(l[7000])
  expect(render(p, 11.5)[0][3000]).toEqual(l[7000])
  expect(render(program('QA', false, 1, 1))[0][500]).toBeLessThan(render(program('QA'))[0][500])
})
