export type VstEffect = { uid: string; name: string; vendor: string; version: string }
export type VstParam = {
  id: number
  name: string
  value: number
  default: number
  steps: number
  unit: string
  automate: boolean
}
export type VstInspection = { parameters: VstParam[]; editor: boolean }
export type VstEdit = {
  id: number
  kind: 'BeginGesture' | 'ValueChange' | 'EndGesture'
  value: number | null
}
export type VstEditorUpdate = {
  closed: boolean
  edits: VstEdit[]
  record: boolean
  state?: string
  stateFailed?: boolean
  parameters?: VstParam[]
}
export const VST_STATE_LIMIT = 16 * 1024 * 1024
// Opaque compressed component + controller data. The digest and UID bind it to
// its own plug-in. Only the main process decodes it, immediately before loading.
export function validVstState(uid: string, value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.startsWith('v1:' + uid + ':') &&
    value.length > 101 &&
    value.length <= ((VST_STATE_LIMIT + 65536) * 4) / 3 + 101 &&
    /^[0-9a-f]{64}:$/.test(value.slice(36, 101))
  )
}
export type VstControl = [paramId: number, value: number]
export type VstPoint = [number, number]
export type VstTempo = { phase: number; points: VstPoint[] }
export function validateVstTempo(tempo?: VstTempo) {
  if (tempo === undefined) return
  if (
    !tempo ||
    !Number.isFinite(tempo.phase) ||
    Math.abs(tempo.phase) > 86400 ||
    !Array.isArray(tempo.points) ||
    !tempo.points.length ||
    tempo.points.length > 100000 ||
    tempo.points.some(
      (p, i, a) =>
        !Array.isArray(p) ||
        p.length !== 2 ||
        !Number.isFinite(p[0]) ||
        Math.abs(p[0]) > 86400 ||
        !Number.isFinite(p[1]) ||
        p[1] <= 0 ||
        p[1] > 1000 ||
        (i > 0 && p[0] <= a[i - 1][0])
    )
  )
    throw Error('Invalid VST3 tempo map')
}
export type VstLane = { id: number; points: VstPoint[] }
export type VstRange = { start: number; end: number }

export function validVstRange(value: unknown): value is VstRange {
  if (!value || typeof value !== 'object' || !('start' in value) || !('end' in value)) return false
  const { start, end } = value
  return (
    typeof start === 'number' &&
    typeof end === 'number' &&
    start >= 0 &&
    end <= 86400 &&
    end > start
  )
}

// One source clock for the offline pass, master bus and latency-compensated
// monitor. Keep an edge ramp inside the selection, never extending past OUT.
export function vstBlockGain(range: VstRange, sec: number) {
  const edge = Math.min(sec - range.start, range.end - sec)
  if (edge <= 0) return 0
  const ramp = Math.min(0.005, (range.end - range.start) * 0.5)
  if (edge >= ramp) return 1
  const t = edge / ramp
  return t * t * (3 - 2 * t)
}

export function gateVstInput(samples: Float32Array, range: VstRange, secAt: (i: number) => number) {
  for (let i = 0; i < samples.length; i += 2) {
    const sec = secAt(i / 2)
    if (sec < range.start || sec >= range.end) samples[i] = samples[i + 1] = 0
  }
}

export type VstSlot = {
  range?: VstRange
  id: string
  uid: string
  name: string
  bypass: boolean
  mix: number
  lanes: VstLane[]
  state?: string
}
export type VstCatalog = { effects: VstEffect[]; folders: string[]; failed: string[] }
export type VstCommand =
  | { action: 'list' | 'scan' | 'folder' }
  | { action: 'forget'; folder: string }
  | { action: 'inspect'; uid: string; state?: string }
  | { action: 'editor'; uid: string; controls: VstControl[]; state?: string }
  | {
      action: 'editorTick'
      session: string
      controls: VstControl[]
      recording: boolean
      capture?: boolean
    }
  | { action: 'save'; playlistId: string; trackId: string; before: VstSlot[]; after: VstSlot[] }
  | {
      action: 'start'
      state?: string
      uid: string
      rate: number
      bpm: number
      offset: number
      tempo?: VstTempo
      lanes: VstLane[]
    }
  | { action: 'chunk'; session: string; samples: Float32Array; controls?: VstControl[] }
  | { action: 'touch'; session: string }
  | { action: 'close'; session: string }

export const VST_CHUNK = 131072
export const VST_SLOTS = 8
export const VST_POINTS = 128
const unit = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1
export const validVstUid = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f0-9]{32}$/i.test(v)
// Native VST parameter IDs are unsigned. This lane belongs to the host and
// must never enter the processor or the plugin editor's parameter queues.
export const VST_MIX_ID = -1
export function nativeVstLanes(slot: VstSlot) {
  return slot.lanes.filter((l) => l.id !== VST_MIX_ID)
}
export function vstWetPoints(slot: VstSlot) {
  return slot.lanes.find((l) => l.id === VST_MIX_ID)?.points
}
export function activeVstSlot(slot: VstSlot) {
  if (slot.bypass) return false
  const points = vstWetPoints(slot)
  return points ? points.some(([, v]) => v > 0) : slot.mix > 0
}
// Resolve the lane once per pass or packet, then sample it after latency
// compensation. The block's edge ramp multiplies the absolute wet level.
export function vstWetCurve(slot: VstSlot) {
  const { range, mix } = slot
  const points = vstWetPoints(slot)
  if (!points && !range) return
  return (sec: number) =>
    (points ? vstValue(points, sec) : mix) * (range ? vstBlockGain(range, sec) : 1)
}
export function readVstLanes(input: unknown, allowHostMix = false): VstLane[] {
  if (!Array.isArray(input) || input.length > (allowHostMix ? 513 : 512)) return []
  const ids = new Set<number>()
  const lanes: VstLane[] = []
  for (const lane of input) {
    if (
      !Number.isSafeInteger(lane?.id) ||
      lane.id < (allowHostMix ? VST_MIX_ID : 0) ||
      lane.id > 0xffffffff ||
      ids.has(lane.id) ||
      !Array.isArray(lane.points) ||
      !lane.points.length ||
      lane.points.length > VST_POINTS
    )
      return []
    ids.add(lane.id)
    const points: VstPoint[] = []
    for (const p of lane.points) {
      if (
        !Array.isArray(p) ||
        p.length !== 2 ||
        !Number.isFinite(p[0]) ||
        p[0] < 0 ||
        p[0] > 86400 ||
        p[0] <= (points.at(-1)?.[0] ?? -1) ||
        !unit(p[1])
      )
        return []
      points.push([p[0], p[1]])
    }
    lanes.push({ id: lane.id, points })
  }
  if (lanes.length > 512 && !ids.has(VST_MIX_ID)) return []
  return lanes
}
export function readVstSlots(input: unknown): VstSlot[] {
  if (!Array.isArray(input) || input.length > VST_SLOTS) return []
  const slots: VstSlot[] = []
  for (const slot of input) {
    if (
      !validVstUid(slot?.uid) ||
      (slot.range !== undefined && !validVstRange(slot.range)) ||
      (slot.state !== undefined && !validVstState(slot.uid, slot.state)) ||
      typeof slot.id !== 'string' ||
      !slot.id ||
      slot.id.length > 80 ||
      slots.some((s) => s.id === slot.id) ||
      typeof slot.name !== 'string' ||
      slot.name.length > 256 ||
      !unit(slot.mix) ||
      typeof slot.bypass !== 'boolean' ||
      !Array.isArray(slot.lanes)
    )
      return []
    const lanes = readVstLanes(slot.lanes, true)
    if (lanes.length !== slot.lanes.length) return []
    slots.push({
      id: slot.id,
      uid: slot.uid,
      ...(slot.range ? { range: { start: slot.range.start, end: slot.range.end } } : {}),
      ...(slot.state ? { state: slot.state } : {}),
      name: slot.name,
      bypass: slot.bypass,
      mix: slot.mix,
      lanes
    })
  }
  return slots
}

export function vstValue(points: VstPoint[], sec: number) {
  let i = 0,
    end = points.length
  while (i < end) {
    const mid = (i + end) >>> 1
    if (points[mid][0] < sec) i = mid + 1
    else end = mid
  }
  if (i === points.length) return points.at(-1)![1]
  if (!i || points[i][0] === sec) return points[i][1]
  const [a, b] = [points[i - 1], points[i]]
  return a[1] + ((b[1] - a[1]) * (sec - a[0])) / (b[0] - a[0])
}
