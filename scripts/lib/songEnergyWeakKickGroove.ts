import { scoreWeakKickGroove } from '../../src/main/workers/songEnergyWeakKickGroove'

export function compareWeakKickGroove(...args: Parameters<typeof scoreWeakKickGroove>) {
  const [pattern, mel, times, cells, includePcen] = args
  const groove = scoreWeakKickGroove(pattern, mel, times, cells, false)
  return {
    baseline: pattern.relaxed,
    groove,
    combined: includePcen ? scoreWeakKickGroove(pattern, mel, times, cells) : groove
  }
}
