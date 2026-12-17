import { STUDIO_SAMPLE_LANE_LIMIT } from '@shared/mixtapeSampleClips'

export type BuiltinTransitionSfxId =
  'riserNoise' | 'riserLaser' | 'reverseCymbal' | 'subImpact' | 'downSweep' | 'dubSiren'

export type BuiltinSfxAnchorMode = 'climaxEnd' | 'impactStart'
export type BuiltinSfxBarChoice = 2 | 4 | 8

export type BuiltinTransitionSfxPreset = {
  id: BuiltinTransitionSfxId
  anchor: BuiltinSfxAnchorMode
  defaultBars: BuiltinSfxBarChoice
  accentVar: string
}

export const STUDIO_BUILTIN_SFX_PRESETS: readonly BuiltinTransitionSfxPreset[] = [
  { id: 'riserNoise', anchor: 'climaxEnd', defaultBars: 4, accentVar: '--accent' },
  { id: 'riserLaser', anchor: 'climaxEnd', defaultBars: 4, accentVar: '--accent' },
  { id: 'reverseCymbal', anchor: 'climaxEnd', defaultBars: 2, accentVar: '--accent' },
  { id: 'subImpact', anchor: 'impactStart', defaultBars: 2, accentVar: '--studio-amber' },
  { id: 'downSweep', anchor: 'impactStart', defaultBars: 4, accentVar: '--studio-amber' },
  { id: 'dubSiren', anchor: 'impactStart', defaultBars: 2, accentVar: '--studio-sample' }
]

export type SfxPlacementResult = {
  startSec: number
  durationSec: number
  hitSec: number
  laneIndex: number
  alignedToTransition: boolean
}

export function resolveBuiltinSfxPlacement(input: {
  anchor: BuiltinSfxAnchorMode
  bars: BuiltinSfxBarChoice
  bpm: number
  playheadSec: number
  firstBeatSec?: number
  activeTransition?: { start: number; end: number } | null
  allTransitions?: readonly { start: number; end: number }[]
  preferredLane: number
  currentLaneCount: number
  existingClips: readonly { laneIndex: number; startSec: number; endSec: number }[]
  forcePlayhead?: boolean
}): SfxPlacementResult {
  const safeBpm =
    Number.isFinite(input.bpm) && input.bpm >= 40 && input.bpm <= 260 ? input.bpm : 124
  const beatSec = 60 / safeBpm
  const barSec = beatSec * 4
  const durationSec = Math.max(0.25, input.bars * barSec)
  const phase = Number.isFinite(input.firstBeatSec) ? (input.firstBeatSec as number) : 0

  const snapToBar = (sec: number) => {
    const rel = Math.max(0, sec - phase)
    return Math.max(0, phase + Math.round(rel / barSec) * barSec)
  }

  let matchedTransition: { start: number; end: number } | null = null
  if (!input.forcePlayhead) {
    if (input.activeTransition && input.activeTransition.end > input.activeTransition.start) {
      matchedTransition = input.activeTransition
    } else if (input.allTransitions?.length) {
      const containing = input.allTransitions.find(
        (row) => input.playheadSec >= row.start - barSec && input.playheadSec <= row.end + barSec
      )
      matchedTransition = containing ?? null
    }
  }

  let hitSec: number
  const alignedToTransition = Boolean(matchedTransition)
  if (matchedTransition) {
    hitSec = matchedTransition.end
  } else {
    const snapped = snapToBar(Math.max(0, input.playheadSec))
    hitSec =
      input.anchor === 'climaxEnd' && snapped < durationSec
        ? Math.max(durationSec, snapToBar(snapped + durationSec))
        : snapped
  }

  let startSec = input.anchor === 'climaxEnd' ? hitSec - durationSec : hitSec
  if (startSec < 0) {
    startSec = 0
    hitSec = input.anchor === 'climaxEnd' ? durationSec : 0
  }
  const endSec = startSec + durationSec

  const baseLane =
    Number.isInteger(input.preferredLane) &&
    input.preferredLane >= 0 &&
    input.preferredLane < STUDIO_SAMPLE_LANE_LIMIT
      ? input.preferredLane
      : 0

  const laneIsFree = (lane: number) =>
    !input.existingClips.some(
      (clip) =>
        clip.laneIndex === lane && clip.endSec > startSec + 0.02 && clip.startSec < endSec - 0.02
    )

  let chosenLane = baseLane
  if (!laneIsFree(baseLane)) {
    const candidateOrder = [
      ...Array.from({ length: Math.max(1, input.currentLaneCount) }, (_, i) => i),
      ...Array.from(
        { length: Math.max(0, STUDIO_SAMPLE_LANE_LIMIT - input.currentLaneCount) },
        (_, i) => input.currentLaneCount + i
      )
    ]
    const free = candidateOrder.find((lane) => lane < STUDIO_SAMPLE_LANE_LIMIT && laneIsFree(lane))
    if (free !== undefined) chosenLane = free
  }

  return {
    startSec: Number(startSec.toFixed(4)),
    durationSec,
    hitSec: Number(hitSec.toFixed(4)),
    laneIndex: chosenLane,
    alignedToTransition
  }
}

function createPrng(seed: number): () => number {
  let state = seed >>> 0 || 0x6d2b79f5
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return ((state >>> 0) / 0xffffffff) * 2 - 1
  }
}

type SvfState = {
  ic1eq: number
  ic2eq: number
  lastHz: number
  lastQ: number
  a1: number
  a2: number
  a3: number
  k: number
}

function createSvfState(): SvfState {
  return { ic1eq: 0, ic2eq: 0, lastHz: -1, lastQ: -1, a1: 0, a2: 0, a3: 0, k: 1 }
}

function stepSvf(
  state: SvfState,
  x: number,
  cutoffHz: number,
  q: number,
  sampleRate: number,
  mode: 'lp' | 'bp' | 'hp'
): number {
  const clampedFc = Math.max(30, Math.min(sampleRate * 0.44, cutoffHz))
  if (Math.abs(clampedFc - state.lastHz) > clampedFc * 0.008 || Math.abs(q - state.lastQ) > 0.02) {
    const g = Math.tan((Math.PI * clampedFc) / sampleRate)
    const k = 1 / Math.max(0.5, q)
    const a1 = 1 / (1 + g * (g + k))
    state.a1 = a1
    state.a2 = g * a1
    state.a3 = g * state.a2
    state.k = k
    state.lastHz = clampedFc
    state.lastQ = q
  }
  const v3 = x - state.ic2eq
  const v1 = state.a1 * state.ic1eq + state.a2 * v3
  const v2 = state.ic2eq + state.a2 * state.ic1eq + state.a3 * v3
  state.ic1eq = 2 * v1 - state.ic1eq
  state.ic2eq = 2 * v2 - state.ic2eq
  if (mode === 'lp') return v2
  if (mode === 'bp') return v1
  return x - state.k * v1 - v2
}

export function synthesizeBuiltinTransitionSfx(input: {
  presetId: BuiltinTransitionSfxId
  durationSec: number
  bpm: number
  sampleRate?: number
}): { rate: number; frames: number; durationSec: number; channels: [Float32Array, Float32Array] } {
  const rate = input.sampleRate ?? 48000
  const frames = Math.max(256, Math.round(Math.max(0.2, input.durationSec) * rate))
  const exactDurationSec = frames / rate
  const safeBpm = Number.isFinite(input.bpm) && input.bpm > 0 ? input.bpm : 124
  const beatHz = safeBpm / 60
  const left = new Float32Array(frames)
  const right = new Float32Array(frames)

  const randL = createPrng(0x13579bdf)
  const randR = createPrng(0x2468ace1)
  const svfL = createSvfState()
  const svfR = createSvfState()

  if (input.presetId === 'riserNoise') {
    for (let i = 0; i < frames; i++) {
      const p = i / (frames - 1)
      const t = i / rate
      const cutoff = 180 * Math.pow(11000 / 180, Math.pow(p, 1.45))
      const q = 2.2 + 2.6 * p
      const env = Math.pow(p, 1.65)
      const pumpDepth = 0.22 * p
      const pump = 1 - pumpDepth * (0.5 - 0.5 * Math.cos(2 * Math.PI * beatHz * 4 * t))
      left[i] = stepSvf(svfL, randL(), cutoff, q, rate, 'bp') * env * pump
      right[i] = stepSvf(svfR, randR(), cutoff * 1.03, q, rate, 'bp') * env * pump
    }
  } else if (input.presetId === 'riserLaser') {
    let phase1L = 0
    let phase2L = 0.25
    let phase1R = 0.1
    let phase2R = 0.62
    for (let i = 0; i < frames; i++) {
      const p = i / (frames - 1)
      const freq = 110 * Math.pow(4, Math.pow(p, 1.3))
      const detune = 1 + 0.009 + 0.014 * p
      phase1L = (phase1L + freq / rate) % 1
      phase2L = (phase2L + (freq * detune) / rate) % 1
      phase1R = (phase1R + (freq * 1.003) / rate) % 1
      phase2R = (phase2R + freq / detune / rate) % 1
      const sawL = (2 * phase1L - 1 + (2 * phase2L - 1)) * 0.45 + randL() * 0.12 * p
      const sawR = (2 * phase1R - 1 + (2 * phase2R - 1)) * 0.45 + randR() * 0.12 * p
      const cutoff = 320 * Math.pow(12000 / 320, p)
      const env = Math.pow(p, 1.35)
      left[i] = stepSvf(svfL, sawL, cutoff, 1.8, rate, 'lp') * env
      right[i] = stepSvf(svfR, sawR, cutoff, 1.8, rate, 'lp') * env
    }
  } else if (input.presetId === 'reverseCymbal') {
    const partials = [3147, 4271, 5659, 7187, 8923, 10837]
    const phases = new Float64Array(partials.length)
    for (let i = 0; i < frames; i++) {
      const p = i / (frames - 1)
      let metal = 0
      for (let k = 0; k < partials.length; k++) {
        phases[k] = (phases[k] + partials[k] / rate) % 1
        metal += Math.sin(2 * Math.PI * phases[k]) * (k % 2 === 0 ? 0.18 : -0.15)
      }
      const env = Math.pow(p, 3.1)
      const cutoff = 1600 + 9800 * Math.pow(p, 1.5)
      const srcL = metal * 0.55 + randL() * 0.75
      const srcR = metal * 0.55 + randR() * 0.75
      left[i] = stepSvf(svfL, srcL, cutoff, 1.1, rate, 'hp') * env
      right[i] = stepSvf(svfR, srcR, cutoff * 0.97, 1.1, rate, 'hp') * env
    }
  } else if (input.presetId === 'subImpact') {
    let phase = 0
    for (let i = 0; i < frames; i++) {
      const p = i / (frames - 1)
      const t = i / rate
      const pitchSweep = 34 + 86 * Math.exp(-t * 14) + 12 * Math.exp(-t * 2.2)
      phase = (phase + pitchSweep / rate) % 1
      const subEnv = Math.exp(-2.6 * p) * (1 - p * 0.85)
      const sub = Math.tanh(Math.sin(2 * Math.PI * phase) * 1.45) * subEnv
      const clickEnv = Math.exp(-t * 38)
      const airEnv = Math.exp(-t * 4.5) * 0.32
      left[i] = sub + stepSvf(svfL, randL(), 2400, 1.2, rate, 'lp') * (clickEnv * 0.45 + airEnv)
      right[i] = sub + stepSvf(svfR, randR(), 2550, 1.2, rate, 'lp') * (clickEnv * 0.45 + airEnv)
    }
  } else if (input.presetId === 'downSweep') {
    for (let i = 0; i < frames; i++) {
      const p = i / (frames - 1)
      const cutoff = 9600 * Math.pow(150 / 9600, Math.pow(p, 0.72))
      const env = Math.pow(1 - p, 1.45)
      left[i] = stepSvf(svfL, randL(), cutoff, 2.4, rate, 'bp') * env
      right[i] = stepSvf(svfR, randR(), cutoff * 0.96, 2.4, rate, 'bp') * env
    }
  } else {
    // dubSiren: tempo-synced pitch LFO + stereo ping-pong delay
    const delaySamples = Math.max(64, Math.min(rate, Math.round((0.375 / beatHz) * rate)))
    const delayL = new Float32Array(delaySamples)
    const delayR = new Float32Array(delaySamples)
    let dIdx = 0
    let oscPhase = 0
    for (let i = 0; i < frames; i++) {
      const p = i / (frames - 1)
      const t = i / rate
      const lfo = Math.sin(2 * Math.PI * beatHz * 2 * t)
      const freq = 690 + 185 * lfo
      oscPhase = (oscPhase + freq / rate) % 1
      const gate = p < 0.55 ? 1 : 0
      const raw =
        (Math.sin(2 * Math.PI * oscPhase) * 0.7 + (oscPhase < 0.5 ? 0.3 : -0.3)) *
        gate *
        Math.pow(1 - p * 0.5, 1.1)
      const filtered = stepSvf(svfL, raw, 2600, 1.5, rate, 'lp')
      const fbL = delayL[dIdx]
      const fbR = delayR[dIdx]
      delayL[dIdx] = filtered * 0.65 + fbR * 0.52
      delayR[dIdx] = fbL * 0.56
      dIdx = (dIdx + 1) % delaySamples
      const masterDecay = p > 0.82 ? (1 - p) / 0.18 : 1
      left[i] = (filtered * 0.7 + fbL * 0.55) * masterDecay
      right[i] = (filtered * 0.5 + fbR * 0.65) * masterDecay
    }
  }

  // De-click 4ms edges & peak-normalize to -1.5 dBFS (0.84)
  const edgeFrames = Math.min(Math.floor(frames / 8), Math.max(16, Math.round(0.004 * rate)))
  let maxPeak = 0
  for (let i = 0; i < frames; i++) {
    let edgeGain = 1
    if (i < edgeFrames) edgeGain = i / edgeFrames
    else if (i >= frames - edgeFrames) edgeGain = (frames - 1 - i) / edgeFrames
    left[i] *= edgeGain
    right[i] *= edgeGain
    const absL = Math.abs(left[i])
    const absR = Math.abs(right[i])
    if (absL > maxPeak) maxPeak = absL
    if (absR > maxPeak) maxPeak = absR
  }

  const normGain = maxPeak > 1e-5 ? 0.84 / maxPeak : 1
  for (let i = 0; i < frames; i++) {
    left[i] *= normGain
    right[i] *= normGain
  }

  return {
    rate,
    frames,
    durationSec: exactDurationSec,
    channels: [left, right]
  }
}
