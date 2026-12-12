import { computed, ref, type Ref } from 'vue'
import type { KeyChange, KeyEdit } from '@shared/mixtapeKeyChange'
import { defaultScratch } from '@shared/mixtapeScratch'
import { transitionMusicalClock } from './timelineBeatNavigation'
import {
  readStudioFxRanges,
  type StudioFxRange,
  type StudioFxRanges,
  studioTransitionEffects,
  type StudioTransitionEffect
} from '@shared/mixtapeStudioTransitionFx'
import type { useMixtape } from '../useMixtape'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { useMixtapePageUi } from './useMixtapePageUi'

export type StudioTransitionFxControls = {
  soloTarget?: (effect: StudioTransitionEffect) => import('./studioFxMonitor').BlockSolo | undefined
  keyControl?: { current: KeyChange | null; save: (change: KeyChange | null) => Promise<boolean> }
  echoScratch?: () => Promise<boolean>
  sampleDrop?: {
    preview: (
      effect: StudioTransitionEffect,
      start: number,
      beats: number
    ) => StudioFxRange | undefined
    commit: (effect: StudioTransitionEffect, range: StudioFxRange) => void
  }
  constrainRange?: (effect: StudioTransitionEffect, range: StudioFxRange) => StudioFxRange
  clearAll?: () => void
  newRange?: (beats?: number) => StudioFxRange
  insertBlock?: (effect: StudioTransitionEffect, range: StudioFxRange) => void
  playhead: () => number
  selected: StudioTransitionEffect
  select: (effect: StudioTransitionEffect) => void
  apply: (effect: StudioTransitionEffect, range: StudioFxRange) => void
  active: StudioTransitionEffect[]
  ranges: StudioFxRanges
  setRange: (effect: StudioTransitionEffect, range: StudioFxRange) => void
  busy: boolean
  locked?: boolean
  toggle: (effect: StudioTransitionEffect) => void
}

export function useStudioTransitionFx(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  transition: Ref<TransitionDirectoryRow | null>,
  notify: (message: string) => void,
  isLocked: (row: TransitionDirectoryRow) => boolean
) {
  const busy = ref(false)
  const selected = ref<StudioTransitionEffect>()
  return computed<StudioTransitionFxControls | undefined>(() => {
    const pair = transition.value
    if (!pair || pair.items.length !== 2) return
    const [outgoing, incoming] = pair.items
    const outgoingId = outgoing.track.id
    const incomingId = incoming.track.id
    const track = mix.tracks.value.find(({ id }) => id === outgoingId)
    const active = [...(track?.studioTransitionFx?.[incomingId] ?? [])]
    const ranges = readStudioFxRanges(track?.studioTransitionFxRanges?.[incomingId])
    const playlistId = mix.mixtapePlaylistId.value
    const readOnly = () => isLocked(pair) || ui.savingPositionLock.value || mix.outputRunning.value

    const currentKey = track?.studioKeyChanges?.[incomingId]
    const current = currentKey ? { ...currentKey } : null
    async function writeKey(before: KeyChange | null, after: KeyChange | null) {
      if (busy.value || mix.outputRunning.value || mix.mixtapePlaylistId.value !== playlistId)
        return false
      busy.value = true
      try {
        const request: KeyEdit = { playlistId, outgoingId, incomingId, before, after }
        const ok = await window.electron.ipcRenderer.invoke('mixtape:studio-key-change', request)
        if (mix.mixtapePlaylistId.value !== playlistId) return false
        if (!ok) throw new Error('MIXTAPE_STUDIO_KEY_CHANGED')
        const latest = mix.tracks.value.find(({ id }) => id === outgoingId)
        if (!latest) return false
        const changes = { ...latest.studioKeyChanges }
        if (after) changes[incomingId] = after
        else delete changes[incomingId]
        latest.studioKeyChanges = changes
        if (mix.transportPlaying.value || mix.transportDecoding.value)
          void mix.startTransportFrom(mix.playheadSec.value)
        return true
      } catch (error) {
        console.error('[mixtape] failed to save key change', error)
        notify(mix.t('mixtape.studio.transitionFxError'))
        return false
      } finally {
        busy.value = false
      }
    }
    async function write(
      before: StudioTransitionEffect[],
      after: StudioTransitionEffect[],
      beforeRanges: StudioFxRanges,
      afterRanges: StudioFxRanges
    ) {
      if (busy.value || mix.mixtapePlaylistId.value !== playlistId) return false
      busy.value = true
      try {
        const saved = await window.electron.ipcRenderer.invoke('mixtape:studio-transition-fx', {
          playlistId,
          outgoingId,
          incomingId,
          beforeRanges,
          afterRanges,
          before,
          after
        })
        if (!saved) throw Error('MIXTAPE_STUDIO_TRANSITION_EFFECT_CHANGED')
        if (mix.mixtapePlaylistId.value !== playlistId) return false
        const latest = mix.tracks.value.find(({ id }) => id === outgoingId)
        if (!latest) return false
        const next = { ...latest.studioTransitionFx }
        if (after.length) next[incomingId] = [...after]
        else delete next[incomingId]
        const allRanges = { ...latest.studioTransitionFxRanges }
        if (Object.keys(afterRanges).length) allRanges[incomingId] = afterRanges
        else delete allRanges[incomingId]
        latest.studioTransitionFxRanges = allRanges
        latest.studioTransitionFx = next
        if (mix.transportPlaying.value || mix.transportDecoding.value) {
          void mix.startTransportFrom(mix.playheadSec.value)
        }
        return true
      } catch (error) {
        console.error('[mixtape] failed to save the transition effects', error)
        notify(mix.t('mixtape.studio.transitionFxError'))
        return false
      } finally {
        busy.value = false
      }
    }

    async function commit(
      after: StudioTransitionEffect[],
      afterRanges: StudioFxRanges,
      presetKey?: string
    ) {
      if (readOnly() || !(await write(active, after, ranges, afterRanges))) return false
      ui.pushExternalUndoStep(
        () => write(after, active, afterRanges, ranges),
        () => write(active, after, ranges, afterRanges),
        presetKey
      )
      return true
    }
    return {
      active,
      keyControl: {
        current,
        async save(change) {
          if (readOnly()) return false
          const next = change ? { ...change } : null
          if (JSON.stringify(current) === JSON.stringify(next)) return true
          if (!(await writeKey(current, next))) return false
          ui.pushExternalUndoStep(
            () => writeKey(next, current),
            () => writeKey(current, next)
          )
          return true
        }
      },
      async echoScratch() {
        const clock = transitionMusicalClock(incoming, mix.resolveTrackSourceDurationSeconds)
        const { start, end } = pair
        if (!(end > start) || busy.value || mix.outputRunning.value) return false
        const first = clock.timeAt(clock.beatAt(end) - 4)
        const span = { start: Math.max(0, (first - start) / (end - start)), end: 1 }
        const after = studioTransitionEffects.filter(
          (key) => key === 'scratch' || key === 'echo' || active.includes(key)
        )
        const next = readStudioFxRanges({
          ...ranges,
          echo: {
            ...span,
            curve: [
              { at: 0, amount: 0 },
              { at: 0.06, amount: 0.72 },
              { at: 0.68, amount: 0.82 },
              { at: 1, amount: 0 }
            ]
          },
          scratch: {
            ...span,
            scratchDeck: 'incoming',
            scratch: { ...defaultScratch, pattern: 'EA.R<', incoming: true }
          }
        })
        if (!next.scratch || !next.echo) return false
        if (
          JSON.stringify(next) !== JSON.stringify(ranges) &&
          !(await commit(after, next, [playlistId, outgoingId, incomingId].join(':')))
        )
          return false
        const current = transition.value?.items
        if (current?.[0]?.track.id !== outgoingId || current[1]?.track.id !== incomingId)
          return false
        selected.value = 'scratch'
        return true
      },
      clearAll: () => {
        if (active.length) void commit([], {})
      },
      playhead: () => mix.playheadSec.value,
      selected: selected.value ?? active[0] ?? 'filter',
      select(effect) {
        selected.value = effect
      },
      apply(effect, range) {
        selected.value = effect
        const next = readStudioFxRanges({ ...ranges, [effect]: range })
        if (!active.includes(effect) || JSON.stringify(next) !== JSON.stringify(ranges))
          void commit(
            studioTransitionEffects.filter((key) => key === effect || active.includes(key)),
            next
          )
      },
      ranges,
      setRange(effect, range) {
        if (!active.includes(effect)) return
        const next = readStudioFxRanges({ ...ranges, [effect]: range })
        if (JSON.stringify(next) !== JSON.stringify(ranges)) void commit(active, next)
      },
      locked: isLocked(pair),
      busy: busy.value || readOnly(),
      async toggle(effect) {
        selected.value = effect
        const next = studioTransitionEffects.filter((key) =>
          key === effect ? !active.includes(key) : active.includes(key)
        )
        const nextRanges = { ...ranges }
        if (!next.includes(effect)) delete nextRanges[effect]
        await commit(next, nextRanges)
      }
    }
  })
}
