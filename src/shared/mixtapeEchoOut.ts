// Seconds on the arranged track, including repeated sections.
export const exitEffects = ['echo', 'vocalEcho', 'roll', 'brake', 'reverb'] as const
export type ExitEffect = (typeof exitEffects)[number]
export const isExitEffect = (value: string): value is ExitEffect =>
  exitEffects.some((e) => e === value)
export type EchoOut = { kind?: ExitEffect; startSec: number; endSec: number; beatSec: number }
export const ECHO_TAPS = 3
export function readEchoOuts(value: unknown): EchoOut[] {
  if (!Array.isArray(value)) return []
  const ranges: EchoOut[] = []
  for (const item of value) {
    if (!item || ![item.startSec, item.endSec, item.beatSec].every(Number.isFinite)) continue
    const [startSec, endSec, beatSec] = [item.startSec, item.endSec, item.beatSec].map((sec) =>
      Number(sec.toFixed(4))
    )
    if (beatSec <= 0 || startSec < beatSec || endSec <= startSec) continue
    if (item.kind !== undefined && !isExitEffect(item.kind)) continue
    ranges.push({
      startSec,
      endSec,
      beatSec,
      ...(item.kind && item.kind !== 'echo' ? { kind: item.kind } : {})
    })
  }
  const sorted: EchoOut[] = []
  for (const range of ranges.sort((a, b) => a.startSec - b.startSec)) {
    if (!sorted.length || range.startSec >= sorted[sorted.length - 1].endSec) sorted.push(range)
  }
  return sorted
}

export function echoTailEnd(ranges: EchoOut[] | undefined, duration: number) {
  return (ranges ?? []).reduce(
    (end, range) =>
      range.startSec <= duration
        ? Math.max(
            end,
            range.startSec +
              (range.kind === 'roll' || range.kind === 'brake'
                ? 0
                : range.kind === 'reverb'
                  ? 2.4
                  : ECHO_TAPS * range.beatSec)
          )
        : end,
    0
  )
}
