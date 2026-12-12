import { orderMixState, applyOrderMixState, type OrderMixState } from '@shared/mixtapeOrderMix'
import { studioInitialEnvelopeFields } from '@shared/mixtapeStudioInitialAutomation'
import { hasStudioSourceTailEdits } from '@shared/mixtapeStudioSourceWindow'
import { applyMixtapeGlobalTempoTargetsToTracks } from './mixtapeGlobalTempoModel'
import type { StudioOrderPlan } from './studioOrderPlan'
import { withAuditionTempo } from './studioFreeTempo'
import { buildStudioMixPlan } from './studioMixPlan'
import type { MixtapeTrack } from './types'

type MixInput = Parameters<typeof buildStudioMixPlan>[0]

export function studioHarmonize(plan: StudioOrderPlan, input: MixInput) {
  if (plan.unsafeTempo || plan.staleOrder || !plan.change.order) return
  const source = new Map(input.tracks.map((t) => [t.id, t]))
  if (plan.rows.length !== source.size || plan.rows.some((row) => !source.has(row.id))) return
  const order = plan.change.order.map((slot) => ({
    ...slot,
    before: { ...slot.before },
    after: { ...slot.after }
  }))
  const slots = new Map(order.map((slot) => [slot.id, slot]))
  const before = new Map<string, OrderMixState>()
  const tracks: MixtapeTrack[] = plan.rows.map((row, i) => {
    const t = source.get(row.id)!
    const slot = slots.get(row.id)!.after
    const track: MixtapeTrack = {
      ...t,
      startSec: row.at,
      laneIndex: slot.lane ?? undefined,
      mixOrder: slot.order,
      ...(slot.pitch !== undefined ? { pitchSemitones: slot.pitch } : {})
    }
    const old = orderMixState(t)
    if (
      old &&
      !row.locked &&
      !input.protectedIds?.has(row.id) &&
      !hasStudioSourceTailEdits(t) &&
      !t.studioCuts?.length &&
      !t.studioTrackBlocks?.length &&
      !t.studioVst?.length
    ) {
      before.set(row.id, old)
      // A generated effect belongs to a pair. Leave manual effects and protected clips alone.
      if (old.fx && old.fx.incomingId !== plan.rows[i + 1]?.id)
        applyOrderMixState(track, { ...old, fx: null })
    }
    return track
  })
  const mix = buildStudioMixPlan({ ...input, tracks, sync: input.sync ?? true })
  if (!mix.valid && !mix.unchanged) return { mix }
  const entries = new Map(mix.snapshot.entries.map((e) => [e.itemId, e]))
  const positions: StudioOrderPlan['change']['positions'] = []
  let edited = false
  for (const track of tracks) {
    const original = source.get(track.id)!
    const entry = entries.get(track.id)!
    const old = before.get(track.id)
    const slot = slots.get(track.id)!
    if (entry.studioSourceWindow !== undefined || entry.initialFx || entry.initialAutomation) {
      if (!old) return { mix: { ...mix, valid: false } }
      const next = orderMixState(track)!
      if (entry.studioSourceWindow !== undefined) next.window = entry.studioSourceWindow
      const fx = entry.initialFx
      if (fx) next.fx = fx.after ? { incomingId: fx.incomingId, value: fx.after } : null
      for (const field of studioInitialEnvelopeFields) {
        const patch = entry.initialAutomation?.[field]
        if (!patch) continue
        if (patch.after.length) next.curves[field] = patch.after
        else delete next.curves[field]
      }
      applyOrderMixState(track, next)
    }
    if (old) {
      const next = orderMixState(track)
      if (!next) return { mix: { ...mix, valid: false } }
      if (JSON.stringify(old) !== JSON.stringify(next)) {
        slot.before.mix = old
        slot.after.mix = next
        edited = true
      }
    }
    track.startSec = entry.startSec
    const at = original.startSec
    if (at === undefined || Math.abs(at - entry.startSec) > 0.00005)
      positions.push({
        id: track.id,
        before: at ?? 0,
        after: entry.startSec,
        ...(at === undefined ? { beforeImplicit: true as const } : {})
      })
  }
  const { profiles, before: previous, after } = mix.tempoPlan!
  const tempoPairs = { before: previous, after }
  const timeline = applyMixtapeGlobalTempoTargetsToTracks(tracks, input.tempo.bpmEnvelope).map(
    (t) => withAuditionTempo(t, profiles.get(t.id))
  )
  const result: StudioOrderPlan = {
    ...plan,
    changed:
      plan.changed ||
      edited ||
      positions.length > 0 ||
      JSON.stringify(previous) !== JSON.stringify(after),
    rows: plan.rows.map((row) => ({ ...row, at: entries.get(row.id)!.startSec })),
    change: { ...plan.change, order, positions, tempoPairs }
  }
  return { mix, plan: result, tracks: timeline }
}
