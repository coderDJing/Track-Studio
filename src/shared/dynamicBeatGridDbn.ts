// Adapted from audiorective f7f160c7e6f459564b00b67c32288a891e6c4ed3, packages/analysis/src/beat-this/dbn.ts
// Copyright (c) 2026 audiorective. MIT and madmom notices in THIRD_PARTY_NOTICES.md.
// Track Studio shares the frame rate and exposes the selected meter for grid compatibility.
/**
 * DBN post-processing of the model's logits, as `beat_this.model.postprocessor.Postprocessor(type="dbn")`.
 *
 * Beat This! hands its two logit tracks to madmom's `DBNDownBeatTrackingProcessor(beats_per_bar=[3, 4], min_bpm=55, max_bpm=215,
 * fps=50, transition_lambda=100)` (observation lambda 16, threshold 0.05, `correct=True`, 60 tempi: the defaults). This file ports that
 * processor: the bar state space and transition model of `madmom/features/beats_hmm.py`, the downbeat observation model, the log-space
 * Viterbi of `madmom/ml/hmm.pyx` and `process` of `madmom/features/downbeats.py`.
 *
 * Adapted from madmom (https://github.com/CPJKU/madmom), Copyright (c) 2012-2016 Department of Computational Perception, Johannes
 * Kepler University, Linz, Austria, and Austrian Research Institute for Artificial Intelligence (OFAI), distributed under the
 * BSD licence (see THIRD_PARTY_NOTICES.md). No madmom models are used. Citation: Sebastian Bock, Florian Krebs and
 * Gerhard Widmer, "Joint Beat and Downbeat Tracking with Recurrent Neural Networks", ISMIR 2016.
 *
 * Cross-checked against the NumPy extraction of the same code in beat-this-infer (MIT, openmirlab, commit 5cb266d), which returns the same
 * times; the port itself follows madmom's source.
 *
 * Two storage choices differ from madmom without changing a result. A state inside a beat has one predecessor, the state before it,
 * with probability 1, so the Viterbi keeps back-pointers only for the other states (the first state of every tempo of
 * every beat); and the tempo grid is the linear one madmom picks when the interval range holds fewer than 60 tempi, as it does at 50 fps.
 */

import { BEAT_THIS_FRAME_RATE as FRAMES_PER_SECOND } from './dynamicBeatGridTypes'

const BEATS_PER_BAR = [3, 4] as const
const MIN_BPM = 55
const MAX_BPM = 215
const TRANSITION_LAMBDA = 100
const OBSERVATION_LAMBDA = 16
const THRESHOLD = 0.05
/** Beat This! keeps its probabilities this far from 0 and 1 (`epsilon = 1e-5`), since 0 and 1 break the log densities. */
const EPSILON = 1e-5

/** Python's `np.round`: halves go to the even neighbour. */
function roundHalfEven(x: number): number {
  const floor = Math.floor(x)
  const diff = x - floor
  if (diff < 0.5) return floor
  if (diff > 0.5) return floor + 1
  return floor % 2 === 0 ? floor : floor + 1
}

/** One HMM over `beats` beats of a bar: states, a sparse transition matrix in log space and the observation pointer of every state. */
interface BarModel {
  readonly beats: number
  readonly numStates: number
  /** Position inside the bar of every state, 0 up to `beats`. */
  readonly positions: Float64Array
  /** Row `s` of the sparse matrix: the predecessors of state `s` are `from[pointers[s] .. pointers[s + 1]]`, in ascending order. */
  readonly pointers: Uint32Array
  readonly from: Uint32Array
  readonly logProbs: Float64Array
  /** Which density column a state reads: 0 not a beat, 1 beat, 2 downbeat. */
  readonly density: Uint8Array
  /** Index into the back-pointer rows of a state whose only predecessor is not the state before it, -1 for the others. */
  readonly branch: Int32Array
  readonly branchCount: number
}

function buildBarModel(beats: number): BarModel {
  const minInterval = (60 * FRAMES_PER_SECOND) / MAX_BPM
  const maxInterval = (60 * FRAMES_PER_SECOND) / MIN_BPM
  const lo = roundHalfEven(minInterval)
  const hi = roundHalfEven(maxInterval)
  const intervals: number[] = []
  for (let i = lo; i < hi + 1; i++) intervals.push(i)
  const perBeat = intervals.reduce((a, b) => a + b, 0)
  const numStates = beats * perBeat

  const positions = new Float64Array(numStates)

  const first: number[][] = []
  const last: number[][] = []
  let at = 0
  for (let b = 0; b < beats; b++) {
    const firsts: number[] = []
    const lasts: number[] = []
    for (const interval of intervals) {
      firsts.push(at)
      // np.linspace(0, 1, interval, endpoint=False) is k * (1 / interval); b is added afterwards.
      const step = 1 / interval
      for (let k = 0; k < interval; k++) {
        positions[at] = k * step + b

        at++
      }
      lasts.push(at - 1)
    }
    first.push(firsts)
    last.push(lasts)
  }

  // Predecessors per state: every state but a beat's first has the state before it (probability 1); the first states of a beat are
  // reached from the last states of the beat before it (the last beat of the bar for the first beat) with the exponential tempo change
  // distribution, rows normalised over the destination tempo, probabilities below machine epsilon dropped.
  const incoming: { from: number; prob: number }[][] = Array.from({ length: numStates }, () => [])
  const isFirst = new Uint8Array(numStates)
  for (const firsts of first) for (const s of firsts) isFirst[s] = 1
  for (let s = 0; s < numStates; s++) if (!isFirst[s]) incoming[s].push({ from: s - 1, prob: 1 })
  const threshold = Number.EPSILON
  for (let b = 0; b < beats; b++) {
    const fromStates = last[(b + beats - 1) % beats]
    const toStates = first[b]
    for (let i = 0; i < fromStates.length; i++) {
      const row = intervals.map((to) => {
        const p = Math.exp(-TRANSITION_LAMBDA * Math.abs(to / intervals[i] - 1))
        return p <= threshold ? 0 : p
      })
      const sum = row.reduce((a, p) => a + p, 0)
      for (let j = 0; j < row.length; j++)
        if (row[j] !== 0) incoming[toStates[j]].push({ from: fromStates[i], prob: row[j] / sum })
    }
  }

  const pointers = new Uint32Array(numStates + 1)
  let edges = 0
  for (let s = 0; s < numStates; s++) {
    incoming[s].sort((a, b) => a.from - b.from)
    pointers[s] = edges
    edges += incoming[s].length
  }
  pointers[numStates] = edges
  const from = new Uint32Array(edges)
  const logProbs = new Float64Array(edges)
  const branch = new Int32Array(numStates).fill(-1)
  let branchCount = 0
  for (let s = 0; s < numStates; s++) {
    incoming[s].forEach((edge, k) => {
      from[pointers[s] + k] = edge.from
      logProbs[pointers[s] + k] = Math.log(edge.prob)
    })
    if (incoming[s].length !== 1 || incoming[s][0].from !== s - 1) branch[s] = branchCount++
  }

  // Observation pointers: the first 1 / lambda of every beat reads the beat density, the first 1 / lambda of the bar the downbeat one.
  const border = 1 / OBSERVATION_LAMBDA
  const density = new Uint8Array(numStates)
  for (let s = 0; s < numStates; s++) {
    if (positions[s] % 1 < border) density[s] = 1
    if (positions[s] < border) density[s] = 2
  }
  return { beats, numStates, positions, pointers, from, logProbs, density, branch, branchCount }
}

let models: BarModel[] | undefined

/**
 * Viterbi decoding in log space with a uniform initial distribution (`HiddenMarkovModel.viterbi`): the best path and its log probability.
 * A state whose only predecessor is the state before it (probability 1, log 0) takes that state's value plus the density; the states
 * listed in `branchStates` take the maximum over their predecessors, the first of equal ones winning, as madmom does.
 */
function viterbi(
  model: BarModel,
  logDensities: Float64Array,
  frames: number
): { path: Uint16Array; logProb: number } {
  const { numStates, pointers, from, logProbs, density, branch, branchCount } = model
  const branchStates = new Uint32Array(branchCount)
  for (let s = 0; s < numStates; s++) if (branch[s] >= 0) branchStates[branch[s]] = s
  let previous = new Float64Array(numStates).fill(Math.log(1 / numStates))
  let current = new Float64Array(numStates)
  const back = new Uint16Array(frames * branchCount)
  const d = new Float64Array(3)
  for (let frame = 0; frame < frames; frame++) {
    d[0] = logDensities[frame * 3]
    d[1] = logDensities[frame * 3 + 1]
    d[2] = logDensities[frame * 3 + 2]
    for (let state = 1; state < numStates; state++)
      current[state] = previous[state - 1] + d[density[state]]
    const row = frame * branchCount
    for (let k = 0; k < branchCount; k++) {
      const state = branchStates[k]
      const dens = d[density[state]]
      let best = -Infinity
      let bestFrom = 0
      for (let p = pointers[state]; p < pointers[state + 1]; p++) {
        const candidate = previous[from[p]] + logProbs[p] + dens
        if (candidate > best) {
          best = candidate
          bestFrom = from[p]
        }
      }
      current[state] = best
      back[row + k] = bestFrom
    }
    const swap = previous
    previous = current
    current = swap
  }
  let state = 0
  for (let s = 1; s < numStates; s++) if (previous[s] > previous[state]) state = s
  const logProb = previous[state]
  if (!Number.isFinite(logProb)) return { path: new Uint16Array(0), logProb }
  const path = new Uint16Array(frames)
  for (let frame = frames - 1; frame >= 0; frame--) {
    path[frame] = state
    state = branch[state] >= 0 ? back[frame * branchCount + branch[state]] : state - 1
  }
  return { path, logProb }
}

/**
 * Beat and downbeat times in seconds from the per-frame logits, decoded with madmom's DBN as Beat This! does. Frames before the first and after the
 * last frame where either probability reaches 0.05 are dropped; the bar length (3 or 4 beats) whose best path is more likely wins;
 * each beat sits on the frame of highest activation inside its stretch of the path. Every downbeat is one of the beats.
 */
export function dbnBeatsFromLogits(
  beat: ArrayLike<number>,
  downbeat: ArrayLike<number>
): { beats: number[]; downbeats: number[]; beatsPerBar: number } {
  const total = beat.length
  if (downbeat.length !== total) throw new RangeError('Expected aligned beat and downbeat frames')
  const sigmoid = (x: number) => (1 / (1 + Math.exp(-x))) * (1 - EPSILON) + EPSILON / 2
  // The activation Beat This! gives madmom: (beat - downbeat) floored at epsilon / 2, and the downbeat probability.
  const act = new Float64Array(total * 2)
  let firstFrame = -1
  let lastFrame = -1
  for (let t = 0; t < total; t++) {
    const b = sigmoid(beat[t])
    const d = sigmoid(downbeat[t])
    const a = Math.max(b - d, EPSILON / 2)
    act[2 * t] = a
    act[2 * t + 1] = d
    if (a >= THRESHOLD || d >= THRESHOLD) {
      if (firstFrame < 0) firstFrame = t
      lastFrame = t
    }
  }
  if (firstFrame < 0) return { beats: [], downbeats: [], beatsPerBar: 0 }
  const frames = lastFrame + 1 - firstFrame

  // log densities of no beat, beat and downbeat per frame (`RNNDownBeatTrackingObservationModel.log_densities`)
  const logDensities = new Float64Array(frames * 3)
  for (let t = 0; t < frames; t++) {
    const a = act[2 * (t + firstFrame)]
    const d = act[2 * (t + firstFrame) + 1]
    logDensities[3 * t] = Math.log((1 - (a + d)) / (OBSERVATION_LAMBDA - 1))
    logDensities[3 * t + 1] = Math.log(a)
    logDensities[3 * t + 2] = Math.log(d)
  }

  models ??= BEATS_PER_BAR.map(buildBarModel)
  let best: { model: BarModel; path: Uint16Array; logProb: number } | undefined
  for (const model of models) {
    const result = viterbi(model, logDensities, frames)
    if (!best || result.logProb > best.logProb) best = { model, ...result }
  }
  if (!best || best.path.length === 0) return { beats: [], downbeats: [], beatsPerBar: 0 }
  const { model, path } = best

  // correct=True: one beat per stretch of the path inside a beat range, at the frame of highest activation in it
  const beats: number[] = []
  const downbeats: number[] = []
  let t = 0
  while (t < frames) {
    if (model.density[path[t]] < 1) {
      t++
      continue
    }
    let end = t
    while (end < frames && model.density[path[end]] >= 1) end++
    let peak = t
    let peakValue = -Infinity
    for (let u = t; u < end; u++) {
      for (let c = 0; c < 2; c++) {
        const v = act[2 * (u + firstFrame) + c]
        if (v > peakValue) {
          peakValue = v
          peak = u
        }
      }
    }
    const time = (peak + firstFrame) / FRAMES_PER_SECOND
    beats.push(time)
    if (Math.floor(model.positions[path[peak]]) === 0) downbeats.push(time)
    t = end
  }
  return { beats, downbeats, beatsPerBar: model.beats }
}
