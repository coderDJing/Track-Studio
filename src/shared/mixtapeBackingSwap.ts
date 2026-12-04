// Beat zero is the start of the chosen phrase. The last boundary is its end,
// including a partially selected beat. A handoff lasts at most four beats.
export type BackingSwap = {
  fromPath: string
  toPath: string
  beats: number[]
  beat: number
  bass?: { fromPath: string; toPath: string }
}

export const lastBackingSwapBeat = (beats: readonly number[]) => Math.max(0, beats.length - 5)

export function readBackingSwap(raw: unknown, duration: number): BackingSwap | undefined {
  if (!raw || typeof raw !== 'object') return
  const { fromPath, toPath, beats, beat, bass } = raw as Partial<BackingSwap>
  if (
    typeof fromPath !== 'string' ||
    !fromPath ||
    typeof toPath !== 'string' ||
    !toPath ||
    (bass !== undefined &&
      (!bass ||
        typeof bass.fromPath !== 'string' ||
        !bass.fromPath ||
        typeof bass.toPath !== 'string' ||
        !bass.toPath)) ||
    !Array.isArray(beats) ||
    beats.length < 2 ||
    beats.length > 4096 ||
    beats[0] !== 0 ||
    !Number.isFinite(duration) ||
    Math.abs(beats[beats.length - 1] - duration) > 0.0002 ||
    !beats.every((t, i) => Number.isFinite(t) && (!i || t > beats[i - 1])) ||
    typeof beat !== 'number' ||
    !Number.isInteger(beat) ||
    beat < 0 ||
    beat > lastBackingSwapBeat(beats)
  )
    return
  return {
    fromPath,
    toPath,
    beats: [...beats],
    beat,
    ...(bass && { bass: { fromPath: bass.fromPath, toPath: bass.toPath } })
  }
}

function beatTime(beats: readonly number[], index: number) {
  const i = Math.floor(index)
  return beats[i] + (index - i) * (beats[i + 1] - beats[i])
}

function backingSwapMidpoint(beats: readonly number[], beat: number) {
  return (beat + Math.min(beat + 4, beats.length - 1)) / 2
}

export function bassSwitchTime(beats: readonly number[], beat: number) {
  return beatTime(beats, backingSwapMidpoint(beats, beat))
}

export function backingSwapFrames(beats: readonly number[], beat: number, rate: number) {
  const start = Math.round(beats[beat] * rate)
  const middle = backingSwapMidpoint(beats, beat)
  const bassEnd = Math.round(beatTime(beats, middle) * rate)
  return {
    bassStart: Math.min(bassEnd - 1, Math.round(beatTime(beats, middle - 0.01) * rate)),
    bassEnd,
    start,
    end: Math.max(start + 1, Math.round(beats[Math.min(beat + 4, beats.length - 1)] * rate))
  }
}

export function blendBacking(
  outgoing: Float32Array,
  incoming: Float32Array,
  dest: Float32Array,
  window: ReturnType<typeof backingSwapFrames>,
  firstFrame = 0,
  channels = 1,
  bass?: { from: Float32Array; to: Float32Array }
) {
  const { start, end } = window
  for (let i = 0; i < dest.length; i += channels) {
    const phase = Math.min(1, Math.max(0, (firstFrame + i / channels - start) / (end - start)))
    const cut = bass
      ? Math.min(
          1,
          Math.max(
            0,
            (firstFrame + i / channels - window.bassStart) / (window.bassEnd - window.bassStart)
          )
        )
      : 0
    for (let ch = 0; ch < channels; ch++) {
      const j = i + ch
      const bed = outgoing[j] * (1 - phase) + incoming[j] * phase
      dest[j] = bass ? bed + (bass.from[j] * (1 - cut) + bass.to[j] * cut) : bed
    }
  }
}
