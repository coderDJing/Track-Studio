import { normalizeCamelotKey } from './keyDisplay'

export type HarmonyMode = 'fuzzy' | 'mood'
export type HarmonyMove =
  | 'same'
  | 'drop'
  | 'boost'
  | 'relative'
  | 'energy'
  | 'diagonal'
  | 'semitone'
  | 'parallel'
  | 'distant'
export const moveCost: Record<HarmonyMove, number> = {
  same: 0,
  drop: 0.6,
  boost: 0.6,
  relative: 0.6,
  energy: 1,
  diagonal: 1.2,
  parallel: 1.4,
  semitone: 1.65,
  distant: 3
}
// Direction matters: on the Camelot wheel, +2 spokes is a whole step up,
// +7 is a semitone up. Parallel major is three spokes ahead of minor.
export function harmonyMove(
  from: string,
  to: string,
  mode: HarmonyMode = 'fuzzy'
): HarmonyMove | undefined {
  const a = normalizeCamelotKey(from),
    b = normalizeCamelotKey(to)
  if (!a || !b) return
  if (a === b) return 'same'
  const delta = (parseInt(b) - parseInt(a) + 12) % 12
  if (delta === 0) return 'relative'
  if (a.slice(-1) === b.slice(-1)) {
    if (delta === 1) return 'boost'
    if (delta === 11) return 'drop'
    if (mode === 'mood') {
      if (delta === 2) return 'energy'
      if (delta === 7) return 'semitone'
    }
  } else if (mode === 'mood') {
    if (delta === 11) return 'diagonal'
    if (delta === (a.endsWith('A') ? 3 : 9)) return 'parallel'
  }
  return 'distant'
}
export function harmonyDistance(from: string, to: string, mode: HarmonyMode = 'fuzzy') {
  const move = harmonyMove(from, to, mode)
  return move ? moveCost[move] : 1.5
}
export function keyRelation(a: string, b: string, mode: HarmonyMode = 'fuzzy') {
  const move = harmonyMove(a, b, mode)
  return !move || move === 'same' || move === 'distant' ? move : 'compatible'
}
const wheel = Array.from({ length: 12 }, (_, i) => [i + 1 + 'A', i + 1 + 'B']).flat()
const order: HarmonyMove[] = [
  'same',
  'relative',
  'drop',
  'boost',
  'energy',
  'diagonal',
  'semitone',
  'parallel'
]
export function compatibleKeys(key: string, mode: HarmonyMode = 'fuzzy', incoming = false) {
  const id = normalizeCamelotKey(key)
  if (!id) return []
  return wheel
    .flatMap((other) => {
      const move = incoming ? harmonyMove(other, id, mode) : harmonyMove(id, other, mode)
      return move && move !== 'distant' ? [{ other, index: order.indexOf(move) }] : []
    })
    .sort((a, b) => a.index - b.index)
    .map((o) => o.other)
}
