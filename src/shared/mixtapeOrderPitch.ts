import { getTransposedKey, normalizeCamelotKey } from './keyDisplay'
import { harmonyDistance, type HarmonyMode } from './mixtapeHarmony'

type Song = { key?: string; pitchSemitones?: number; masterTempo?: boolean }
type PitchChoice = { delta: number; head: string; tail: string; cost: number }

// Keep the sound of locked transitions and explicit track transpositions.
export function orderPitchChoices(songs: Song[]): PitchChoice[] {
  const head = normalizeCamelotKey(songs[0].key || '')
  const tail = normalizeCamelotKey(songs[songs.length - 1].key || '')
  const choices = [{ delta: 0, head, tail, cost: 0 }]
  if (songs.length === 1 && head && songs[0].masterTempo !== false && !songs[0].pitchSemitones) {
    for (const delta of [-1, 1]) {
      const key = getTransposedKey(head, delta, 'Camelot')
      choices.push({ delta, head: key, tail: key, cost: 650 })
    }
  }
  return choices
}

function join(a: PitchChoice, b: PitchChoice, priority: number, mode: HarmonyMode) {
  return Math.round(harmonyDistance(a.tail, b.head, mode) * 2000 * priority)
}

// Estimate incoming joins during order search. For a complete sequence, solve both sides
// of each track together so adjacent joins cannot rely on conflicting pitch changes.
export function incomingPitchAdjustment(
  a: PitchChoice,
  options: PitchChoice[],
  priority: number,
  mode: HarmonyMode = 'fuzzy'
) {
  const base = join(a, options[0], priority, mode)
  return Math.min(...options.map((b) => join(a, b, priority, mode) + b.cost)) - base
}

export function planOrderPitches(
  choices: PitchChoice[][],
  sequence: number[],
  priority: number,
  mode: HarmonyMode = 'fuzzy'
) {
  const deltas = new Map<number, number>()
  let totals = [0]
  const parents: number[][] = []
  let baseline = 0
  for (let i = 1; i < sequence.length; i++) {
    const a = choices[sequence[i - 1]],
      b = choices[sequence[i]]
    baseline += join(a[0], b[0], priority, mode)
    const back: number[] = []
    const next = b.map((choice) => {
      let best = Infinity,
        prev = 0
      for (let j = 0; j < totals.length; j++) {
        const cost = totals[j] + join(a[j], choice, priority, mode) + choice.cost
        if (cost < best) {
          best = cost
          prev = j
        }
      }
      back.push(prev)
      return best
    })
    parents.push(back)
    totals = next
  }
  const best = Math.min(...totals)
  let winner = totals.indexOf(best)
  for (let i = sequence.length - 1; i > 0; i--) {
    const delta = choices[sequence[i]][winner].delta
    if (delta) deltas.set(sequence[i], delta)
    winner = parents[i - 1][winner]
  }
  return { deltas, adjustment: best - baseline }
}
