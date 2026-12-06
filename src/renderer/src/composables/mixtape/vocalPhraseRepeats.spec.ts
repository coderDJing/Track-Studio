import { describe, expect, it } from 'vitest'
import { createVocalAnalysis } from '@shared/mixtapeVocalTimbre'
import { vocalBarSignatures, vocalPhraseRepeats, type VocalBar } from './vocalPhraseRepeats'

describe('whole sung passages', () => {
  const rate = 16000
  const shapes: Float32Array[] = []
  const read = createVocalAnalysis(shapes)
  const silence = {
    sampleRate: rate,
    numberOfChannels: 1,
    getChannelData: () => new Float32Array(2048)
  }
  const sounds = Array.from({ length: 12 }, (_, note) => {
    const left = Float32Array.from(
      { length: 2048 },
      (_, i) => 0.2 * Math.sin((i * 2 * Math.PI * (160 * 2 ** (note / 3))) / rate)
    )
    const right = left.map((x) => -x)
    read(
      {
        vocal: {
          sampleRate: rate,
          numberOfChannels: 2,
          getChannelData: (ch) => (ch ? right : left)
        },
        inst: silence,
        drums: silence
      },
      [1024 / rate]
    )
    return shapes[shapes.length - 1]
  })
  const grid: VocalBar[] = [],
    peaks: number[] = [],
    spectra: Float32Array[] = []
  for (let bar = 0; bar < 50; bar++) {
    const section = Math.floor(bar / 10),
      local = bar % 10
    const bins = Array.from({ length: 16 }, (_, k) => {
      const n = local * 16 + k
      const motif = section >= 3 ? k : n
      const note =
        section === 1
          ? (5 + n * 7 + Math.floor(n / 13)) % 12
          : (motif * 3 + Math.floor(motif / 7) * 5) % 12
      spectra.push(sounds[note])
      peaks.push(local < 8 && k % 5 !== 3 ? (section === 2 ? 0.16 : 0.25) : 0)
      return peaks.length - 1
    })
    grid.push({
      start: bar * 2,
      end: (bar + 1) * 2,
      sourceMin: bar * 2,
      sourceMax: (bar + 1) * 2,
      bins
    })
  }
  it('recognizes a quieter, phase-inverted stereo phrase elsewhere and distinguishes different melodies with the same envelope', async () => {
    const result = await vocalPhraseRepeats(
      vocalBarSignatures(grid, peaks, spectra),
      8,
      () => false
    )
    expect(result.get(0)?.repeatAt).toBe(40)
    expect(result.get(40)?.repeatAt).toBe(0)
    expect(result.get(20)?.repeatAt).toBeUndefined()
    expect(result.get(60)?.loop).toBeGreaterThan(0.95)
    expect(result.get(60)?.repeatAt).toBeUndefined()
  })
  it('excludes timeline copies of the same source bars', async () => {
    const looped = grid.map((bar, i) =>
      i >= 20 && i < 28
        ? { ...bar, sourceMin: bar.sourceMin - 40, sourceMax: bar.sourceMax - 40 }
        : bar
    )
    const map = await vocalPhraseRepeats(vocalBarSignatures(looped, peaks, spectra), 8, () => false)
    expect(map.get(0)?.repeatAt).toBeUndefined()
  })
})
