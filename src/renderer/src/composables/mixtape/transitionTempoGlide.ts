import type { useMixtape } from '../useMixtape'
import type { TransitionPair } from './transitionPresets'
import {
  applyMixtapeGlobalTempoSnapshot,
  readMixtapeGlobalTempoSnapshot
} from './mixtapeGlobalTempoState'
import {
  applyMixtapeGlobalTempoTargetsToTracks,
  sampleMixtapeGlobalBpmAtSec
} from './mixtapeGlobalTempoModel'

export async function applyAuditionTempoGlide(
  mix: ReturnType<typeof useMixtape>,
  pair: TransitionPair,
  pushUndo: (undo: () => Promise<boolean>, redo: () => Promise<boolean>) => void
) {
  const playlistId = mix.mixtapePlaylistId.value
  const before = readMixtapeGlobalTempoSnapshot()
  const trackBpm = (id: string) => {
    const tr = mix.tracks.value.find((t) => t.id === id)
    return tr?.originalBpm || tr?.gridBaseBpm || tr?.bpm
  }
  const a = trackBpm(pair.outgoing),
    b = trackBpm(pair.incoming)
  const start = Math.max(0, pair.start),
    end = pair.end
  if (!a || !b || end <= start || !before.bpmEnvelope.length) throw Error('Invalid tempo glide')
  const outside = (sec: number) => ({
    sec,
    bpm: sampleMixtapeGlobalBpmAtSec(before.bpmEnvelope, sec, a)
  })
  const pad = 0.001
  const tail = before.bpmEnvelope.filter((p) => p.sec > end)
  // Carry B's native tempo through an unedited flat tail. Keep later authored tempo events.
  const flatTail = tail.every(
    (p) => p.source !== 'manual' && Math.abs(p.bpm - outside(end).bpm) < 0.0001
  )
  const points = [
    ...before.bpmEnvelope.filter((p) => p.sec < start - pad),
    ...(start >= pad ? [outside(start - pad)] : []),
    { sec: start, bpm: a },
    { sec: end, bpm: b },
    ...tail.map((p) => (flatTail ? { ...p, bpm: b } : p))
  ]
  const after = { ...before, bpmEnvelope: points }
  async function write(snapshot: typeof before) {
    if (mix.mixtapePlaylistId.value !== playlistId) return false
    const result = await window.electron.ipcRenderer.invoke('mixtape:project:set-bpm-envelope', {
      playlistId,
      ...snapshot,
      bpmEnvelope: snapshot.bpmEnvelope.map((p) => ({ sec: p.sec, bpm: p.bpm }))
    })
    if (!result?.updated || mix.mixtapePlaylistId.value !== playlistId) return false
    applyMixtapeGlobalTempoSnapshot({ playlistId, snapshot, source: 'user' })
    mix.tracks.value = applyMixtapeGlobalTempoTargetsToTracks(
      mix.tracks.value,
      snapshot.bpmEnvelope
    )
    mix.clearTimelineLayoutCache()
    mix.updateTimelineWidth(false)
    mix.scheduleTimelineDraw()
    mix.scheduleFullPreRender()
    mix.scheduleWorkerPreRender()
    return true
  }
  if (await write(after))
    pushUndo(
      () => write(before),
      () => write(after)
    )
}
