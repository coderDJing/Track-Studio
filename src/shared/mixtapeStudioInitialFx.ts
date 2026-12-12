import { readStudioFxSet, type StudioFxSet } from './mixtapeStudioFxSet'
import {
  readStudioFxRanges,
  readStudioTransitionEffects,
  type StudioFxRange,
  type StudioTransitionEffect
} from './mixtapeStudioTransitionFx'

export type InitialEffect = { effect: StudioTransitionEffect; range: StudioFxRange }
type InitialFx = InitialEffect | StudioFxSet
export type InitialFxPatch = {
  incomingId: string
  before: InitialFx | null
  after: InitialFx | null
}

export function initialEffect(raw: unknown): InitialEffect | undefined {
  if (!raw || typeof raw !== 'object' || !('effect' in raw) || !('range' in raw)) return
  const [effect] = readStudioTransitionEffects([raw.effect])
  if (!effect) return
  const range = readStudioFxRanges({ [effect]: raw.range })[effect]
  if (range?.curve) return { effect, range }
}

export function initialFxChoice(raw: unknown): InitialFx | undefined {
  const set = readStudioFxSet(raw)
  if (!set) return initialEffect(raw)
  if (set.keyChange) return set
  const [effect] = set.effects
  if (!effect) return
  // Keep the signature of existing single-effect projects.
  if (set.effects.length === 1 && set.ranges[effect]?.curve)
    return { effect, range: set.ranges[effect] }
  return set
}
const signature = (id: string, fx: InitialFx) =>
  'effects' in fx
    ? JSON.stringify([id, fx.effects, fx.ranges, ...(fx.keyChange ? [fx.keyChange] : [])])
    : JSON.stringify([id, fx.effect, fx.range])
const keys = (raw: unknown) => (raw && typeof raw === 'object' ? Object.keys(raw) : [])
function field(raw: unknown, key: string): unknown {
  return raw && typeof raw === 'object'
    ? Object.getOwnPropertyDescriptor(raw, key)?.value
    : undefined
}

// Editing any curve or adding/removing an effect makes the whole set manual.
// Only the exact effect generated for this pair can be replaced by the next pass.
export function generatedFx(
  info: Record<string, unknown>,
  incomingId?: string
): InitialFx | null | undefined {
  const {
    studioTransitionFx: active,
    studioTransitionFxRanges: ranges,
    studioInitialFxKey: key
  } = info
  const changes = info.studioKeyChanges
  const ids = Array.from(new Set([...keys(active), ...keys(changes)]))
  if (!ids.length && !keys(ranges).length && !key) return null
  const [id] = ids
  if (
    !key ||
    ids.length !== 1 ||
    (incomingId && id !== incomingId) ||
    keys(ranges).some((k) => k !== id)
  )
    return
  const keyChange = field(changes, id)
  const fx = initialFxChoice({
    effects: field(active, id) ?? [],
    ranges: field(ranges, id) ?? {},
    ...(keyChange ? { keyChange } : {})
  })
  if (fx && key === signature(id, fx)) return fx
}

export function planInitialFx(
  info: Record<string, unknown>,
  incomingId: string,
  choice?: InitialFx
): InitialFxPatch | undefined {
  const before = generatedFx(info, incomingId)
  if (before === undefined) return
  const after = initialFxChoice(choice) ?? null
  if (JSON.stringify(before) === JSON.stringify(after)) return
  return { incomingId, before, after }
}

export function applyInitialFx(
  info: Record<string, unknown>,
  { incomingId, after }: InitialFxPatch
) {
  if (after) {
    const set =
      'effects' in after
        ? after
        : { effects: [after.effect], ranges: { [after.effect]: after.range } }
    if ('keyChange' in set && set.keyChange)
      info.studioKeyChanges = { [incomingId]: { ...set.keyChange } }
    else delete info.studioKeyChanges
    info.studioTransitionFx = set.effects.length ? { [incomingId]: [...set.effects] } : {}
    info.studioTransitionFxRanges = Object.keys(set.ranges).length
      ? { [incomingId]: readStudioFxRanges(set.ranges) }
      : {}
    info.studioInitialFxKey = signature(incomingId, after)
  } else {
    delete info.studioTransitionFx
    delete info.studioTransitionFxRanges
    delete info.studioInitialFxKey
    delete info.studioKeyChanges
  }
}
