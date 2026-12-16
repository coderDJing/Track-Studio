export type AuditionSectionRange = {
  startSec: number
  endSec: number
}

const LANDMARK_MERGE_EPSILON_SEC = 0.05
const STEP_FORWARD_EPSILON_SEC = 0.05
const DEFAULT_REWIND_GRACE_SEC = 0.35

export function collectAuditionLandmarks(options: {
  durationSec: number
  sections?: ReadonlyArray<{ startSec: number }> | null
  hotCues?: ReadonlyArray<{ sec: number }> | null
  memoryCues?: ReadonlyArray<{ sec: number }> | null
}): number[] {
  const duration = Number(options.durationSec)
  if (!Number.isFinite(duration) || duration <= 0) return []
  const raw: number[] = []
  const pushSec = (value: number) => {
    if (!Number.isFinite(value)) return
    const clamped = Math.max(0, Math.min(duration, value))
    raw.push(clamped)
  }
  for (const section of options.sections ?? []) pushSec(section.startSec)
  for (const cue of options.hotCues ?? []) pushSec(cue.sec)
  for (const cue of options.memoryCues ?? []) pushSec(cue.sec)
  if (!raw.length) return []
  raw.sort((a, b) => a - b)
  const merged: number[] = []
  for (const sec of raw) {
    const prev = merged.at(-1)
    if (prev === undefined || sec - prev > LANDMARK_MERGE_EPSILON_SEC) {
      merged.push(Number(sec.toFixed(4)))
    }
  }
  return merged
}

export function stepAuditionLandmark(
  landmarks: readonly number[],
  currentSec: number,
  direction: -1 | 1,
  rewindGraceSec = DEFAULT_REWIND_GRACE_SEC
): number | null {
  if (!landmarks.length || !Number.isFinite(currentSec)) return null
  if (direction > 0) {
    for (const sec of landmarks) {
      if (sec > currentSec + STEP_FORWARD_EPSILON_SEC) return sec
    }
    return null
  }
  const threshold = currentSec - Math.max(STEP_FORWARD_EPSILON_SEC, rewindGraceSec)
  for (let i = landmarks.length - 1; i >= 0; i -= 1) {
    if (landmarks[i] <= threshold) return landmarks[i]
  }
  return landmarks[0] < currentSec - STEP_FORWARD_EPSILON_SEC ? landmarks[0] : null
}

export function resolveActiveAuditionSectionIndex(
  sections: ReadonlyArray<AuditionSectionRange> | null | undefined,
  currentSec: number
): number {
  if (!sections?.length || !Number.isFinite(currentSec)) return -1
  for (let i = sections.length - 1; i >= 0; i -= 1) {
    const section = sections[i]
    const isLast = i === sections.length - 1
    if (
      currentSec + 0.01 >= section.startSec &&
      (isLast ? currentSec <= section.endSec + 0.05 : currentSec < section.endSec)
    ) {
      return i
    }
  }
  return -1
}

export function resolveMusicalAuditionStepSec(bpm: unknown, fine: boolean): number {
  const numeric = Number(bpm)
  if (Number.isFinite(numeric) && numeric > 0) {
    return (60 / numeric) * (fine ? 1 : 4)
  }
  return fine ? 0.5 : 2
}
