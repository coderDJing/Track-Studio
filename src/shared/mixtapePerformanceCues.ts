import type { ISongHotCue, ISongMemoryCue } from '../types/globals'

export type DjPerformanceCueMode = 'guided' | 'expert'

export type TransitionCueDescriptor = {
  bars?: number
  styleTag?: string
}

export type PerformanceCueMarker = {
  role: 'mixIn' | 'prepOut' | 'mixOut' | 'outEnd'
  sec: number
  label: string
  color: string
  rgb: { r: number; g: number; b: number }
  preferredSlots: readonly number[]
}

const CUE_DEDUPE_EPSILON_SEC = 0.15

function isValidCueSec(sec: unknown, isLoop?: boolean, loopEndSec?: unknown): sec is number {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return false
  if (isLoop) {
    return typeof loopEndSec === 'number' && Number.isFinite(loopEndSec) && loopEndSec > sec
  }
  return true
}

function formatBarsTag(bars?: number): string {
  if (typeof bars !== 'number' || !Number.isFinite(bars) || bars <= 0) return ''
  const rounded = bars >= 4 ? Math.round(bars) : Number(bars.toFixed(1))
  return `${rounded}B`
}

export function formatGuidedTransitionLabel(
  prefix: 'IN' | 'OUT',
  action?: TransitionCueDescriptor
): string {
  const barsPart = formatBarsTag(action?.bars)
  const stylePart = action?.styleTag?.trim() || ''
  if (!barsPart && !stylePart) return prefix === 'IN' ? 'MIX-IN' : 'MIX-OUT'
  const head = barsPart ? `${prefix} ${barsPart}` : prefix
  return stylePart ? `${head} · ${stylePart}` : head
}

export function buildTrackPerformanceCueMarkers(input: {
  bpm: number
  cueMode?: DjPerformanceCueMode
  mixInSec?: number
  mixOutSec?: number
  mixOutEndSec?: number
  mixInAction?: TransitionCueDescriptor
  mixOutAction?: TransitionCueDescriptor
}): PerformanceCueMarker[] {
  const mode: DjPerformanceCueMode = input.cueMode ?? 'expert'
  const safeBpm = Number.isFinite(input.bpm) && input.bpm > 0 ? input.bpm : 120
  const barSec = (60 / safeBpm) * 4
  const markers: PerformanceCueMarker[] = []

  if (
    typeof input.mixInSec === 'number' &&
    Number.isFinite(input.mixInSec) &&
    input.mixInSec >= 0
  ) {
    markers.push({
      role: 'mixIn',
      sec: Number(input.mixInSec.toFixed(3)),
      label: mode === 'guided' ? formatGuidedTransitionLabel('IN', input.mixInAction) : 'MIX-IN',
      color: '#28e214',
      rgb: { r: 40, g: 226, b: 20 },
      preferredSlots: [0, 2, 3, 4, 5, 6, 7, 1]
    })
  }

  if (
    mode === 'guided' &&
    typeof input.mixOutSec === 'number' &&
    Number.isFinite(input.mixOutSec) &&
    input.mixOutSec >= 0
  ) {
    const prepSec = input.mixOutSec - 8 * barSec
    const minAfterIn = (input.mixInSec ?? 0) + 2 * barSec
    if (prepSec >= Math.max(0.5, minAfterIn)) {
      const targetStyle = input.mixOutAction?.styleTag?.trim() || 'MIX-OUT'
      markers.push({
        role: 'prepOut',
        sec: Number(prepSec.toFixed(3)),
        label: `PREP 8B -> ${targetStyle}`,
        color: '#eab308',
        rgb: { r: 234, g: 179, b: 8 },
        preferredSlots: [4, 5, 6, 7, 3, 2]
      })
    }
  }

  if (
    typeof input.mixOutSec === 'number' &&
    Number.isFinite(input.mixOutSec) &&
    input.mixOutSec >= 0
  ) {
    markers.push({
      role: 'mixOut',
      sec: Number(input.mixOutSec.toFixed(3)),
      label: mode === 'guided' ? formatGuidedTransitionLabel('OUT', input.mixOutAction) : 'MIX-OUT',
      color: '#e62828',
      rgb: { r: 230, g: 40, b: 40 },
      preferredSlots: [1, 2, 3, 4, 5, 6, 7, 0]
    })
  }

  if (
    typeof input.mixOutEndSec === 'number' &&
    Number.isFinite(input.mixOutEndSec) &&
    input.mixOutEndSec > (input.mixOutSec ?? 0) + 0.5
  ) {
    markers.push({
      role: 'outEnd',
      sec: Number(input.mixOutEndSec.toFixed(3)),
      label: mode === 'guided' ? 'OUT-END · Cut A' : 'OUT-END',
      color: '#f59e0b',
      rgb: { r: 245, g: 158, b: 11 },
      preferredSlots: [2, 3, 4, 5, 6, 7]
    })
  }

  return markers
}

export type MergedPerformanceCueSet = {
  hotCues: Array<ISongHotCue & { role?: PerformanceCueMarker['role'] }>
  memoryCues: Array<ISongMemoryCue & { role?: PerformanceCueMarker['role'] }>
  markers: PerformanceCueMarker[]
}

export function mergeTrackCuesWithPerformanceMarkers(input: {
  bpm: number
  cueMode?: DjPerformanceCueMode
  hotCues?: readonly ISongHotCue[]
  memoryCues?: readonly ISongMemoryCue[]
  mixInSec?: number
  mixOutSec?: number
  mixOutEndSec?: number
  mixInAction?: TransitionCueDescriptor
  mixOutAction?: TransitionCueDescriptor
  assignOutEndHotCue?: boolean
  assignPrepHotCue?: boolean
  slotOrderOverride?: readonly number[]
}): MergedPerformanceCueSet {
  const occupiedSlots = new Map<number, ISongHotCue & { role?: PerformanceCueMarker['role'] }>()
  const hotLoops: Array<ISongHotCue & { role?: PerformanceCueMarker['role'] }> = []

  for (const cue of input.hotCues ?? []) {
    if (!isValidCueSec(cue.sec, cue.isLoop, cue.loopEndSec)) continue
    if (cue.isLoop) {
      if (
        Number.isInteger(cue.slot) &&
        cue.slot >= 0 &&
        cue.slot < 8 &&
        !occupiedSlots.has(cue.slot)
      ) {
        occupiedSlots.set(cue.slot, { ...cue })
      } else {
        hotLoops.push({ ...cue })
      }
      continue
    }
    if (!Number.isInteger(cue.slot) || cue.slot < 0 || cue.slot >= 8) continue
    if (!occupiedSlots.has(cue.slot)) {
      occupiedSlots.set(cue.slot, { ...cue })
    }
  }

  const memoryCues: Array<ISongMemoryCue & { role?: PerformanceCueMarker['role'] }> = []
  for (const cue of input.memoryCues ?? []) {
    if (!isValidCueSec(cue.sec, cue.isLoop, cue.loopEndSec)) continue
    memoryCues.push({ ...cue })
  }

  const markers = buildTrackPerformanceCueMarkers(input)

  for (const marker of markers) {
    const wantHotCue =
      marker.role === 'mixIn' ||
      marker.role === 'mixOut' ||
      (marker.role === 'outEnd' && input.assignOutEndHotCue) ||
      (marker.role === 'prepOut' && input.assignPrepHotCue)

    if (wantHotCue) {
      const duplicateHot = [...occupiedSlots.values()].some(
        (existing) =>
          !existing.isLoop && Math.abs(existing.sec - marker.sec) <= CUE_DEDUPE_EPSILON_SEC
      )
      if (!duplicateHot) {
        const order = input.slotOrderOverride ?? marker.preferredSlots
        const freeSlot = order.find((slot) => slot >= 0 && slot < 8 && !occupiedSlots.has(slot))
        if (freeSlot !== undefined) {
          occupiedSlots.set(freeSlot, {
            slot: freeSlot,
            sec: marker.sec,
            label: marker.label,
            color: marker.color,
            role: marker.role
          })
        }
      }
    }

    const duplicateMem = memoryCues.some(
      (existing) =>
        !existing.isLoop && Math.abs(existing.sec - marker.sec) <= CUE_DEDUPE_EPSILON_SEC
    )
    if (!duplicateMem) {
      memoryCues.push({
        sec: marker.sec,
        comment: marker.label,
        color: marker.color,
        role: marker.role
      })
    }
  }

  const hotCues = [...[...occupiedSlots.values()].sort((a, b) => a.slot - b.slot), ...hotLoops]
  memoryCues.sort((a, b) => a.sec - b.sec)

  return { hotCues, memoryCues, markers }
}
