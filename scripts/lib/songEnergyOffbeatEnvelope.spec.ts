import { expect, it } from 'vitest'
import { MEL_BAND_COUNT } from '../../src/main/workers/songEnergyMel'
import { extractOffbeatEnvelopes, predictOffbeatPeaks } from './songEnergyOffbeatEnvelope'

it('replays half-frame midpoint rounding and clamps windows at both ends', () => {
  const frameCount = 440
  const frames = Float32Array.from({ length: frameCount * MEL_BAND_COUNT }, (_, index) =>
    Math.floor(index / MEL_BAND_COUNT)
  )
  const rows = extractOffbeatEnvelopes({ frames, frameCount }, [0, 6.6, 7.02])
  const trackMean = (frameCount - 1) / 2
  expect(rows).toHaveLength(3 * 48)
  expect(rows[0]).toBe(-trackMean)
  // The [0, 2) slice starts at the same 16 ms frame used to train the model.
  expect(rows[48 + 16]).toBe(Math.round(6.6 / 0.016) + 0.5 - trackMean)
  expect(rows[2 * 48 + 40]).toBe(frameCount - 1 - trackMean)
})

it('keeps a local peak and rejects a sustained or displaced activation', () => {
  const frameCount = 200
  const frames = new Float32Array(frameCount * MEL_BAND_COUNT)
  const model = { intercept: 0, coefficients: Array<number>(48).fill(0) }
  model.coefficients[16] = 1
  const mark = (seconds: number) => {
    const frame = Math.round(seconds / 0.016)
    frames.fill(8, frame * MEL_BAND_COUNT, (frame + 2) * MEL_BAND_COUNT)
  }
  mark(0.5)
  mark(1.75)
  const result = predictOffbeatPeaks({ frameCount, frames }, [0, 1, 2], [0.5, 1.5, 2.5], model)
  expect(result[0]).toBeGreaterThan(40)
  expect(result[1]).toBe(0)
  expect(result[2]).toBe(0)
})
