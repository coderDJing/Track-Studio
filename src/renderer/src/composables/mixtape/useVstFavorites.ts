import { fitVstBlock, blockLength, warpVstLanes } from './studioVstBlock'
import { ref, onScopeDispose } from 'vue'
import {
  readVstSlots,
  nativeVstLanes,
  vstWetPoints,
  vstValue,
  type VstSlot,
  type VstLane,
  type VstPoint
} from '@shared/mixtapeVst'

const key = 'mixtape.studio.vstFavorites.v1'
export function captureVstFavorite(slot: VstSlot, sec: number): VstSlot {
  const wet = vstWetPoints(slot)
  return {
    ...slot,
    mix: wet ? vstValue(wet, sec) : slot.mix,
    range: undefined,
    id: slot.uid,
    bypass: false,
    lanes: nativeVstLanes(slot).map((l) => ({ id: l.id, points: [[0, vstValue(l.points, sec)]] }))
  }
}
// A recorded gesture usually has a constant lead-in back to zero.
// Trim only the shared silence in the motion, preserving offsets between axes.
export function vstMotionRange(lanes: VstLane[]) {
  let start = Infinity,
    end = 0
  for (const { points } of lanes) {
    for (let i = 1; i < points.length; i++) {
      if (points[i][1] === points[i - 1][1]) continue
      start = Math.min(start, points[i - 1][0])
      end = Math.max(end, points[i][0])
    }
  }
  if (end > start) return { start, end, width: end - start }
}

export function captureNamedVst(
  slot: VstSlot,
  sec: number,
  name: string,
  motion: boolean
): VstSlot {
  const preset = captureVstFavorite(slot, sec)
  preset.id = crypto.randomUUID()
  preset.name = name.trim()
  if (slot.range) {
    const end = blockLength(slot.range)
    preset.range = { start: 0, end }
    if (motion) preset.lanes = warpVstLanes(slot.lanes, slot.range, preset.range, end)
    return preset
  }
  const range = motion && vstMotionRange(slot.lanes)
  if (range) {
    preset.lanes = slot.lanes.map(({ id, points }) => ({
      id,
      points: points.every((p) => p[1] === points[0][1])
        ? [[0, points[0][1]]]
        : points
            .filter(([t]) => t >= range.start && t <= range.end)
            .map(([t, y]): VstPoint => [t - range.start, y])
    }))
  }
  return preset
}

export function placeVstPreset(preset: VstSlot, cursor: number, duration: number): VstLane[] {
  if (preset.range) {
    const length = Math.min(duration, 86400)
    const placed = fitVstBlock(cursor, blockLength(preset.range), length)
    return warpVstLanes(preset.lanes, preset.range, placed, length)
  }
  const range = vstMotionRange(preset.lanes)
  if (!range) return preset.lanes
  const length = Math.min(duration, 86400)
  const scale = Math.min(1, length / range.width)
  const start = Math.max(0, Math.min(cursor, length - range.width * scale))
  return preset.lanes.map(({ id, points }) => ({
    id,
    points:
      points.length === 1
        ? points
        : points.map(([t, y]): VstPoint => [Math.min(length, start + (t - range.start) * scale), y])
  }))
}

export function readVstFavorites(raw: unknown): VstSlot[] {
  if (!Array.isArray(raw)) return []
  const ids = new Set<string>()
  return raw
    .flatMap((item) => readVstSlots([item]))
    .filter((s) => {
      if (ids.has(s.id)) return false
      ids.add(s.id)
      return true
    })
}
function read(): VstSlot[] {
  const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
  return readVstFavorites(raw)
}
// The track and master racks can coexist. A storage event only reaches other
// windows, so both racks in this renderer must share the same collection.
const favorites = ref<VstSlot[]>([])
export function useVstFavorites(fail: () => void) {
  function load() {
    try {
      favorites.value = read()
    } catch {
      fail()
    }
  }
  function change(id: string, add?: VstSlot) {
    try {
      const list = read().filter((s) => s.id !== id)
      if (add) list.unshift(add)
      localStorage.setItem(key, JSON.stringify(list))
      favorites.value = list
      return true
    } catch {
      fail()
      return false
    }
  }
  function refresh(event: StorageEvent) {
    if (event.key === key || event.key === null) load()
  }
  load()
  window.addEventListener('storage', refresh)
  onScopeDispose(() => window.removeEventListener('storage', refresh))
  return { favorites, change }
}
