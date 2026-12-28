// pnpm exec vitest run scripts/lib/songEnergyAuditControls.spec.ts
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as frontend from '../../src/main/workers/songEnergyMel'
import {
  analyzeSongEnergyV18ForBenchmark,
  analyzeSongEnergyWithModel,
  normalizeEnergyInputLevel
} from '../../src/main/workers/songEnergyModel'
import * as scoring from '../../src/shared/songEnergyScoring'
import { attenuateBass, bassAtOriginalGain, runEnergyControls } from './songEnergyAuditControls'

const rate = 32000
const grid = { bpm: 129, firstBeatMs: 35.779 }
const samplesPerBeat = (rate * 60) / grid.bpm

const pulseTrain = () => {
  const pcm = new Float32Array(Math.round(160 * samplesPerBeat))
  for (let i = 0; i < pcm.length; i += 1) {
    const t = i / rate
    const phase = (t - grid.firstBeatMs / 1000 + 60 / grid.bpm) % (60 / grid.bpm)
    pcm[i] =
      (0.1 + 0.65 * Math.exp(-phase * 25)) * Math.sin(2 * Math.PI * 60 * t) +
      0.03 * Math.sin(2 * Math.PI * 9000 * t)
  }
  return pcm
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('paired energy controls', () => {
  it('holds the original gain while extracting kick evidence from raw filtered samples', () => {
    const extract = vi.spyOn(frontend, 'extractSongEnergyFeatureSequence')
    const pcm = pulseTrain().subarray(0, rate * 10)
    const filtered = attenuateBass(pcm)
    expect(bassAtOriginalGain(pcm, filtered, grid)).toEqual(expect.any(Number))
    const [{ normalizedSamples, rawSamples }] = extract.mock.calls[0]
    expect(rawSamples).toBe(filtered)
    const normalize = (input: Float32Array) =>
      normalizeEnergyInputLevel(input, [0.22, 2.5], rate).samples
    const index = 1000
    const gain = normalize(pcm)[index] / pcm[index]
    expect(gain).not.toBeCloseTo(normalize(filtered)[index] / filtered[index], 2)
    for (let i = 0; i < filtered.length; i += 1013) {
      expect(normalizedSamples[i]).toBeCloseTo(filtered[i] * gain, 5)
    }
  })

  it('reduces bass while retaining treble and preserving the input', () => {
    const pcm = new Float32Array(rate * 3)
    for (let i = 0; i < pcm.length; i += 1) {
      const t = (2 * Math.PI * i) / rate
      pcm[i] = Math.sin(60 * t) + Math.sin(4000 * t)
    }
    const original = pcm.slice()
    const cut = attenuateBass(pcm)
    const strength = (hz: number) => {
      let sum = 0
      for (let i = rate; i < 2 * rate; i += 1)
        sum += cut[i] * Math.sin((2 * Math.PI * hz * i) / rate)
      return (2 * sum) / rate
    }
    expect(strength(60)).toBeCloseTo(0.35, 2)
    expect(strength(4000)).toBeCloseTo(1, 2)
    expect(cut).not.toBe(pcm)
    expect(pcm.every((value, i) => value === original[i])).toBe(true)
  })

  it('excludes short, silent or malformed inputs without making up scores', async () => {
    const silent = new Float32Array(Math.round(128 * samplesPerBeat))
    await expect(runEnergyControls(silent.subarray(1), grid)).resolves.toBeNull()
    await expect(runEnergyControls(silent, grid)).resolves.toBeNull()
    await expect(runEnergyControls(silent, { ...grid, bpm: NaN })).resolves.toBeNull()
    silent.fill(0.1)
    silent[60] = NaN
    await expect(runEnergyControls(silent, grid)).resolves.toBeNull()
  })

  it('shares features across grids and both versions, matching production scores', async () => {
    const extract = vi.spyOn(frontend, 'extractSongEnergyFeatureSequence')
    const score = vi.spyOn(scoring, 'scoreSongEnergyFeatures')
    const pcm = pulseTrain()
    const original = pcm.slice()
    const controls = await runEnergyControls(pcm, grid)
    if (!controls) throw new Error('Missing paired scores')
    const start = Math.round(16 * samplesPerBeat)
    const length = Math.round(128 * samplesPerBeat)
    expect(controls.startSec).toBe(start / rate)
    expect(controls.durationSec).toBe(length / rate)
    expect(pcm.every((value, i) => value === original[i])).toBe(true)
    expect(extract).toHaveBeenCalledTimes(9)
    expect(score).toHaveBeenCalledTimes(26)
    const [baseline, quiet, dip, kick, low, high, padded, slow, fast] = extract.mock.calls.map(
      ([input]) => input.rawSamples
    )
    expect(baseline.length).toBe(length)
    expect(baseline.every((value, i) => value === original[i + start])).toBe(true)
    const firstBeatMs = grid.firstBeatMs + ((16 * samplesPerBeat - start) * 1000) / rate
    const onBeat = Math.round(64 * samplesPerBeat + (firstBeatMs / 1000 + 0.02) * rate)
    const offBeat = onBeat + Math.round(samplesPerBeat / 2)
    expect(quiet[offBeat]).toBeCloseTo(baseline[offBeat] * 10 ** -0.6, 6)
    expect(dip[onBeat]).toBeCloseTo(baseline[onBeat] * 10 ** -0.3, 6)
    expect(dip[rate]).toBe(baseline[rate])
    expect(kick[onBeat]).toBe(low[onBeat])
    expect(kick[offBeat]).toBe(baseline[offBeat])
    expect(low[offBeat]).not.toBe(baseline[offBeat])
    expect(high[onBeat]).not.toBe(low[onBeat])
    const pad = Math.ceil(16 * samplesPerBeat)
    expect(padded.subarray(0, pad).every((value) => value === 0)).toBe(true)
    expect(padded.subarray(pad).every((value, i) => value === baseline[i])).toBe(true)
    const gridFor = (audio: Float32Array) =>
      score.mock.calls.find(([features]) => features.durationSec === audio.length / rate)?.[1]
    const shifted = firstBeatMs + ((pad - 16 * samplesPerBeat) * 1000) / rate
    expect(gridFor(padded)?.firstBeatMs).toBeCloseTo(shifted, 8)
    for (const [audio, ratio] of [
      [slow, 0.95],
      [fast, 1.05]
    ] as const) {
      expect(audio.length).toBe(Math.round(length / ratio))
      const timeline = gridFor(audio)
      expect(timeline?.bpm).toBeCloseTo(grid.bpm * ratio, 8)
      expect(timeline?.firstBeatMs).toBeCloseTo(firstBeatMs / ratio, 8)
      expect(audio[20000]).toBeCloseTo(baseline[20000 * ratio], 3)
    }

    const expected = [
      'baseline',
      'minusOneBpm',
      'plusOneBpm',
      'halfTempo',
      'doubleTempo',
      'minus12Db',
      'dip6Db',
      'kickCut',
      'lowCut',
      'highCut',
      'padding',
      'speedMinus5Pct',
      'speedPlus5Pct'
    ].sort()
    for (const [observations, analyze] of [
      [controls.observations, analyzeSongEnergyWithModel],
      [controls.previous, analyzeSongEnergyV18ForBenchmark]
    ] as const) {
      expect(Object.keys(observations).sort()).toEqual(expected)
      for (const [key, pcmData, bpm] of [
        ['baseline', baseline, grid.bpm],
        ['minusOneBpm', baseline, grid.bpm - 1],
        ['lowCut', attenuateBass(baseline), grid.bpm]
      ] as const) {
        let evidence: number | undefined
        const result = await analyze({
          pcmData,
          sampleRate: rate,
          channels: 1,
          bpm,
          firstBeatMs,
          onKickDriveEvidence: (kick) => {
            evidence = kick.score
          }
        })
        expect(observations[key]).toEqual({
          energy: result?.energyScore,
          drive: result?.analysis.drivingScore,
          groove: result?.analysis.grooveScore,
          floor: result?.analysis.dancefloorScore,
          confidence: result?.analysis.confidence,
          kick: evidence
        })
      }
    }
  }, 20000)
})
