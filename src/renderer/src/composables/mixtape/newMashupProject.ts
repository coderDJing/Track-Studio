import { roundSampleSec, type MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { arrangementKey } from '@shared/mixtapeTrackPitch'
import type { MashupTrackSeed, PreparedMashupTrack } from '@shared/mixtapeMashupTrack'
import type { LibraryMatch } from '@shared/mixtapeLibraryMatch'
import type { useMixtape } from '../useMixtape'
import type { TimelineTrackLayout } from './types'
import { storeMashupClips, type MashupPair, type Role } from './mashupPair'
import { mashupEffectStart, mashupSourceEffects } from './mashupSourceEffects'
import { resolveTrackEchoTiming, transitionBeatClock } from './timelineBeatNavigation'
import { mashupSourceAutomation } from './mashupSourceAutomation'
import {
  buildMixtapeTrackLoopSections,
  resolveMixtapeTrackLoopTileSections
} from './mixtapeTrackLoop'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'

type Mix = ReturnType<typeof useMixtape>
async function prepare(
  playlistId: string,
  filePath: string,
  start: number,
  gridBpm: number,
  firstDownbeatSec = 0
): Promise<PreparedMashupTrack> {
  return window.electron.ipcRenderer.invoke('mixtape:prepare-mashup-track', {
    playlistId,
    filePath,
    start,
    gridBpm,
    firstDownbeatSec
  })
}

async function renderMashupSource(
  mix: Mix,
  clip: MixtapeSampleClip,
  length: number,
  stale: () => boolean
): Promise<string> {
  const parts: string[] = []
  let sampleRate: number | undefined
  // A connected group of effects may extend the intro past a single PCM transfer.
  // Keep the same clip and time origin when seeking into each render window.
  for (let start = 0; start < length; start += 120) {
    const audio = await mix.transitionAudio.render(
      {
        start,
        sampleRate,
        end: Math.min(length, start + 120),
        trackIds: ['sample:' + clip.id],
        previewSample: [clip]
      },
      stale
    )
    if (stale()) throw Error('MIXTAPE_CANCELLED')
    sampleRate = audio.sampleRate
    parts.push(
      await window.electron.ipcRenderer.invoke('mixtape:store-mashup-part', {
        channels: [audio.getChannelData(0), audio.getChannelData(audio.numberOfChannels - 1)],
        rate: audio.sampleRate,
        role: 'source'
      })
    )
  }
  return parts.length === 1
    ? parts[0]
    : window.electron.ipcRenderer.invoke('mixtape:store-mashup-part', { role: 'source', parts })
}

async function sourceSeed(
  mix: Mix,
  item: TimelineTrackLayout,
  from: number,
  lead: number,
  phrase: number,
  bpm: number,
  phase: number,
  echoes: ReturnType<typeof resolveTrackEchoTiming>,
  stale: () => boolean
): Promise<MashupTrackSeed> {
  const track = item.track
  const snapshot = buildTrackRuntimeTempoSnapshot({
    track,
    sourceDurationSec: mix.resolveTrackSourceDurationSeconds(track)
  })
  const length = roundSampleSec(lead + phrase)
  const loops =
    snapshot.timeMapInput.loopSegments ??
    (snapshot.timeMapInput.loopSegment ? [snapshot.timeMapInput.loopSegment] : [])
  const sections = buildMixtapeTrackLoopSections(snapshot.baseDurationSec, loops)
  const first = sections.find((s) => s.displayStartSec <= from && s.displayEndSec > from)
  if (!first) throw Error('MIXTAPE_INVALID_MATCH')
  const baseFrom = first.baseStartSec + from - first.displayStartSec
  // With a uniform clock we can carry the original Loop handles into the new project.
  // A jump before the new source cue needs the performed audio to retain that passage.
  const native =
    !sections.some((s) => s.displayStartSec > from && s.baseStartSec < baseFrom - 0.0001) &&
    (snapshot.timeMapInput.sourceBeatGridMap?.clips.length ?? 0) <= 1 &&
    snapshot.timeMapInput.controlPoints.every(
      (p) => Math.abs(p.bpm - snapshot.timeMapInput.controlPoints[0].bpm) < 0.00001
    )
  const unlooped =
    loops.length && native
      ? buildTrackRuntimeTempoSnapshot({
          track: { ...track, loopSegment: undefined, loopSegments: undefined },
          sourceDurationSec: snapshot.sourceDurationSec
        })
      : snapshot
  let file = track.filePath,
    start = unlooped.timeMap.mapLocalToSource(baseFrom)
  let speed = snapshot.sourceDurationSec / snapshot.baseDurationSec
  const nativeLoops = native
    ? loops
        .filter((l) => l.startSec >= baseFrom)
        .map((l) => ({
          startSec: roundSampleSec(l.startSec - baseFrom),
          endSec: roundSampleSec(l.endSec - baseFrom),
          repeatCount:
            l.repeatCount -
            (first.kind === 'loop-repeat' && l.startSec === baseFrom ? first.repeatIndex : 0)
        }))
        .filter((l) => l.repeatCount > 0)
    : []
  const automation = native
    ? mashupSourceAutomation(
        track,
        [
          {
            baseStartSec: baseFrom,
            baseEndSec: snapshot.baseDurationSec,
            displayStartSec: baseFrom,
            displayEndSec: snapshot.baseDurationSec
          }
        ],
        baseFrom
      )
    : mashupSourceAutomation(
        track,
        resolveMixtapeTrackLoopTileSections({
          localStartSec: from,
          localEndSec: from + length,
          baseDurationSec: snapshot.baseDurationSec,
          loopSegments: loops
        }),
        from
      )
  let pitch = track.pitchSemitones ?? 0,
    key = track.originalKey || track.key || '',
    masterTempo = track.masterTempo
  if (!native) {
    const clip: MixtapeSampleClip = {
      id: crypto.randomUUID(),
      trackId: track.id,
      kind: 'full',
      sourceStartSec: from,
      sourceEndSec: from + length,
      startSec: 0,
      gainDb: 0
    }
    file = await renderMashupSource(mix, clip, length, stale)
    start = 0
    speed = 1
    key = arrangementKey(track)
    pitch = 0
    masterTempo = true
  }
  if (!(speed > 0) || !Number.isFinite(speed)) throw Error('MIXTAPE_INVALID_MATCH')
  const media = await prepare(mix.mixtapePlaylistId.value, file, start, bpm / speed, phase * speed)
  return {
    id: crypto.randomUUID(),
    title: mix.resolveTrackTitle(track),
    artist: track.artist,
    key,
    pitch,
    masterTempo,
    startSec: 0,
    lane: 0,
    loopSegments: nativeLoops,
    automation: {
      ...automation,
      ...mashupSourceEffects(
        track,
        echoes,
        from,
        native ? snapshot.durationSec : from + length,
        60 / bpm
      )
    },
    mixOutSec: length,
    media: { ...media, sourcePath: track.mashupSourcePath || track.filePath }
  }
}

export async function newMashupProject(
  mix: Mix,
  item: TimelineTrackLayout,
  sourceStart: number,
  pair: MashupPair,
  match: LibraryMatch,
  target: Role,
  bpm: number,
  labels: string[],
  projectId: string,
  stale: () => boolean
) {
  const parentProject = mix.mixtapePlaylistId.value
  const clock = transitionBeatClock(
    item,
    item.startSec + sourceStart,
    mix.resolveTrackSourceDurationSeconds
  )
  let leadBars = 16
  while (leadBars && sourceStart - Math.max(0, clock(-4 * leadBars) - item.startSec) > 180)
    leadBars--
  const echoes = resolveTrackEchoTiming(
    item.track,
    item.startSec,
    mix.resolveTrackSourceDurationSeconds
  )
  const from = mashupEffectStart(
    item.track,
    echoes,
    Math.max(0, clock(-4 * leadBars) - item.startSec),
    60 / bpm
  )
  const rawLead = sourceStart - from
  const lead = Math.max(0, roundSampleSec(rawLead))
  const bar = 240 / bpm
  const remainder = lead % bar
  const phase = Math.min(remainder, bar - remainder) < 0.0001 ? 0 : remainder
  const source = await sourceSeed(
    mix,
    item,
    from,
    lead,
    pair.mixed.duration,
    bpm,
    phase,
    echoes,
    stale
  )
  if (stale()) return false
  const speed = match.speed ?? bpm / match.bpm
  const media = await prepare(parentProject, match.filePath, match.start, bpm / speed)
  if (stale()) return false
  const incoming: MashupTrackSeed = {
    id: crypto.randomUUID(),
    media,
    title: match.title,
    artist: match.artist || '',
    key: match.key,
    pitch: match.shift,
    startSec: lead,
    lane: 1
  }
  const clips = await storeMashupClips(pair, labels, lead)
  if (stale()) return false
  const owners = target === 'vocal' ? [incoming, source] : [source, incoming]
  clips.forEach((clip, i) => {
    const owner = owners[i]
    clip.trackId = owner.id
    clip.replacesTrackId = owner.id
    clip.followOffsetSec = roundSampleSec(lead - owner.startSec)
    clip.laneIndex = owner.lane
  })
  const payload = await window.electron.ipcRenderer.invoke('mixtape:create-mashup-project', {
    parentProject,
    projectId,
    name: source.title + ' × ' + match.title,
    bpm,
    gridPhaseOffsetSec: phase,
    tracks: [source, incoming],
    clips
  })
  window.electron.ipcRenderer.send('mixtape:open', { ...payload, fitArrangement: true })
  return true
}
