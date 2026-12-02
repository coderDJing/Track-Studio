import { expect, it } from 'vitest'
import { scoreRecurringOffbeatPeaks } from './songEnergyOffbeatRecurrence'

it('requires the current offbeat and both neighbours to support the same early or late peak', () => {
  const profiles = new Float64Array(17 * 9).fill(40)
  const place = (i: number, phase: number) => {
    profiles[i * 9 + 4] = 60
    profiles[i * 9 + 4 + phase] = 96
  }
  place(0, 2)
  place(8, 1)
  place(16, 2)
  expect(scoreRecurringOffbeatPeaks(profiles)[8]).toBe(56)
  expect(scoreRecurringOffbeatPeaks(profiles)[0]).toBe(20)
  profiles[16 * 9 + 6] = 40
  place(16, -2)
  expect(scoreRecurringOffbeatPeaks(profiles)[8]).toBe(20)
  expect(scoreRecurringOffbeatPeaks(profiles, false)[8]).toBe(56)
  expect(scoreRecurringOffbeatPeaks(new Float64Array(9).fill(90))[0]).toBe(0)
})
