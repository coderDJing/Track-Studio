export type ScratchSettings = {
  pattern: string
  easing: number
  incoming: boolean
}

export const scratchPatterns = [
  { key: 'baby', pattern: 'EA', easing: 0.72 },
  { key: 'chirp', pattern: 'DaDa', easing: 0.35 },
  { key: 'release', pattern: 'EA.R<', easing: 0.45 },
  { key: 'crab', pattern: 'CdEfGhIa', easing: 0.22 },
  { key: 'transform', pattern: 'RrRr.<r<r', easing: 0.2 },
  { key: 'orbit', pattern: 'ECGA.GcEa', easing: 0.63 },
  { key: 'swing', pattern: 'HCA.CaEa', easing: 0.9 },
  { key: 'stutter', pattern: 'CaCa.CaR', easing: 0.26 }
] as const
export const defaultScratch: ScratchSettings = { pattern: 'EA', easing: 0.72, incoming: false }
export function validScratchPattern(pattern: string) {
  return pattern.length <= 128 && /^[A-Ra-r<]{1,32}(?:\.[A-Ra-r<]{1,32}){0,15}$/.test(pattern)
}
export function reverseScratchPattern(pattern: string): string {
  if (!validScratchPattern(pattern)) return pattern
  return pattern
    .split('.')
    .reverse()
    .map((beat) => [...beat].reverse().join(''))
    .join('.')
}
export function readScratch(raw: unknown): ScratchSettings {
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('pattern' in raw) ||
    typeof raw.pattern !== 'string' ||
    !validScratchPattern(raw.pattern)
  )
    return { ...defaultScratch }
  return {
    pattern: raw.pattern,
    incoming: 'incoming' in raw && raw.incoming === true,
    easing:
      'easing' in raw && typeof raw.easing === 'number' && raw.easing >= 0 && raw.easing <= 1
        ? raw.easing
        : defaultScratch.easing
  }
}
export type ScratchMove = {
  at: number
  end: number
  from: number
  to: number
  silent: boolean
  free: boolean
}
// Each dot starts a new beat. Letter positions divide one revolution into
// sixteen steps. Release and reverse travel at one beat per beat.
export function scratchMoves(pattern: string) {
  const beats = pattern.split('.')
  const moves: ScratchMove[] = []
  let position = 0
  for (const [index, beat] of beats.entries()) {
    const step = 1 / beat.length
    for (const [i, char] of [...beat].entries()) {
      const c = char.toUpperCase()
      const free = c === 'R' || c === '<'
      const next = free ? position + (c === 'R' ? step : -step) : (c.charCodeAt(0) - 65) / 16
      moves.push({
        at: index + i * step,
        end: index + (i + 1) * step,
        from: position,
        to: next,
        silent: c !== char,
        free
      })
      position = next
    }
  }
  return { moves, length: beats.length }
}
export function scratchPosition(move: ScratchMove, t: number, easing: number) {
  const phase = move.free ? t : t + easing * t * (1 - t) * (2 * t - 1)
  return move.from + (move.to - move.from) * phase
}
