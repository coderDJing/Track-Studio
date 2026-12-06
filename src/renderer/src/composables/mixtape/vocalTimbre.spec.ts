import { expect, it } from 'vitest'
import { createVocalAnalysis } from '@shared/mixtapeVocalTimbre'

const rate = 44100
const make = (synth: number, hat: number, sung = 0) => {
  const left = Float32Array.from({ length: 4096 }, (_, i) => {
    const t = (i * 2 * Math.PI) / rate
    return (
      synth * (Math.sin(507 * t) + 0.4 * Math.sin(1014 * t)) +
      hat * (Math.sin(2870 * t) + 0.6 * Math.sin(4475 * t)) +
      sung * (Math.sin(196 * t) + 0.7 * Math.sin(784 * t) + 0.4 * Math.sin(1960 * t))
    )
  })
  const right = left.map((v) => -v)
  return {
    sampleRate: rate,
    numberOfChannels: 2,
    getChannelData: (ch: number) => (ch ? right : left)
  }
}
const silent = make(0, 0)
const melody = make(0.6, 0),
  drums = make(0, 0.35)
const read = createVocalAnalysis()
const times = [0.032, 0.048, 0.064]
it('rejects quiet copies of melody, drums, or both in one vocal frame', () => {
  for (const [m, d] of [
    [0.15, 0],
    [0, 0.035],
    [0.12, 0.035]
  ]) {
    const vocal = make(m, d)
    expect(read({ vocal, inst: silent, drums: silent }, times)).toBeGreaterThan(0.02)
    expect(read({ vocal, inst: melody, drums }, times)).toBeLessThan(0.001)
  }
})
it('preserves distinct quiet vocal harmonics under much louder accompaniment and mixed bleed', () => {
  const clean = read({ vocal: make(0, 0, 0.035), inst: silent, drums: silent }, times)
  const measured = read({ vocal: make(0.075, 0.04, 0.035), inst: melody, drums }, times)
  expect(measured).toBeGreaterThan(clean * 0.9)
  expect(measured).toBeLessThan(clean * 1.12)
})
it('does not gate an equally loud unison or divide by duplicate reference spectra', () => {
  const vocal = make(0.4, 0)
  const clean = read({ vocal, inst: silent, drums: silent }, times)
  expect(read({ vocal, inst: melody, drums: melody }, times)).toBeCloseTo(clean, 4)
  expect(read({ vocal: make(0.06, 0), inst: melody, drums: melody }, times)).toBeLessThan(0.001)
})
