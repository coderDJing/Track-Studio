import { resampleTonalAudio } from '@shared/mixtapeTonalResample'
import { joinedVocalEnding, type VocalEnding, type VocalEndingTiming } from './mashupVocalEnding'
import type { BackingParts } from './mashupBackingSwap'
import { gainMatchedPart, sumMashupParts } from './mashupAudio'
import type { useMixtape } from '../useMixtape'
import {
  roundSampleSec,
  type ArrangementChanges,
  type MixtapeSampleClip
} from '@shared/mixtapeSampleClips'
import { reverseArrangementChange } from './arrangementMove'
import { stereoPcm } from './timelineStemWindows'
import { mashupFitDetails, type FitDetail } from './mashupFitDetails'
import {
  mashupBarFit,
  stereoTonalPcm,
  phraseChroma,
  type PhrasePitchChoice
} from '@shared/mixtapePhraseHarmony'
import type { LibraryMatch } from '@shared/mixtapeLibraryMatch'

export type Role = 'vocal' | 'instrumental'
type Mix = ReturnType<typeof useMixtape>
export type MashupPair = {
  parts: AudioBuffer[]
  mixed: AudioBuffer
  vocalEnding?: VocalEnding
  swap?: BackingParts & { beats: number[]; beat: number }
  bars: (number | null)[]
  details: FitDetail[]
}
export type RecordEdit = (undo: () => Promise<boolean>, redo: () => Promise<boolean>) => void

function tonalReference(audio: AudioBuffer, stale: () => boolean) {
  return resampleTonalAudio(
    {
      samples: audio.getChannelData(0),
      right: audio.getChannelData(audio.numberOfChannels - 1),
      rate: audio.sampleRate
    },
    stale
  )
}
export async function localMashupAudio(
  mix: Mix,
  clip: MixtapeSampleClip,
  starts: number[],
  stale: () => boolean
) {
  const duration = clip.sourceEndSec - clip.sourceStartSec
  const render = (clips: MixtapeSampleClip[]) =>
    mix.transitionAudio.render(
      {
        start: 0,
        end: duration,
        trackIds: clips.map((c) => 'sample:' + c.id),
        previewSample: clips
      },
      stale
    )
  const audio = await render([clip])
  const tonal =
    clip.kind === 'vocal'
      ? audio
      : await render(
          (['bass', 'inst'] as const).map((kind) => ({ ...clip, kind, id: crypto.randomUUID() }))
        )
  const removed = clip.kind === 'vocal' ? undefined : await render([{ ...clip, kind: 'vocal' }])
  const sourceTone = await tonalReference(tonal, stale)
  return {
    audio,
    chroma: await phraseChroma(sourceTone, starts, duration, stale),
    removed: removed && (await tonalReference(removed, stale)),
    tonal: sourceTone
  }
}

export async function prepareMashupPair(
  local: Awaited<ReturnType<typeof localMashupAudio>>,
  match: LibraryMatch,
  duration: number,
  bpm: number,
  role: Role,
  starts: number[],
  ending: VocalEndingTiming | undefined,
  pitchLimit: number,
  stale: () => boolean
) {
  const speed = match.speed ?? bpm / match.bpm
  const bytes: {
    pitch?: PhrasePitchChoice
    pcm: Uint8Array
    tonal?: Uint8Array
    reference?: Uint8Array
    vocalEntry?: Uint8Array
  } | null = await window.electron.ipcRenderer.invoke('mixtape:library-backing', {
    filePath: match.filePath,
    stems: match.stems,
    start: match.start,
    end: match.start + duration * speed,
    speed,
    shift: match.shift,
    role,
    analysis: true,
    stereoAnalysis: true,
    ...(match.phrasePitchMeasured === undefined && {
      pitchSearch: { limit: pitchLimit, starts, chroma: local.chroma }
    }),
    ...(ending && { vocalEntrySec: ending.entry })
  })
  if (stale() || !bytes) throw Error('MIXTAPE_CANCELLED')
  const external = stereoPcm(bytes.pcm)
  const remoteTone = bytes.tonal
    ? stereoTonalPcm(bytes.tonal)
    : await tonalReference(external, stale)
  const [voice, backing] = role === 'vocal' ? [remoteTone, local.tonal] : [local.tonal, remoteTone]
  const remoteChroma = await phraseChroma(remoteTone, starts, duration, stale)
  const bars =
    role === 'vocal'
      ? mashupBarFit(remoteChroma, local.chroma)
      : mashupBarFit(local.chroma, remoteChroma)
  const removed = bytes.reference ? stereoTonalPcm(bytes.reference) : local.removed
  const details = removed ? mashupFitDetails(voice, backing, removed, duration, starts, bars) : []
  const inputs = role === 'vocal' ? [external, local.audio] : [local.audio, external]
  const rate = local.audio.sampleRate,
    frames = Math.ceil(duration * rate)
  // Render both aligned parts with the very same gain used when playing or inserting the pair.
  const parts = await Promise.all(inputs.map((input) => gainMatchedPart(input, frames, rate)))
  let vocalEnding: VocalEnding | undefined
  if (ending) {
    if (!bytes.vocalEntry) throw Error('MIXTAPE_MISSING_VOCAL_ENTRY')
    const incoming = await gainMatchedPart(
      stereoPcm(bytes.vocalEntry),
      Math.max(1, frames - Math.round(ending.entry * rate)),
      rate
    )
    vocalEnding = { original: parts[0], timing: ending, incoming }
  }
  return {
    mixed: sumMashupParts(parts[0], parts[1]),
    parts,
    bars,
    details,
    vocalEnding,
    pitch: bytes.pitch
  }
}

export async function storeMashupClips(pair: MashupPair, labels: string[], startSec: number) {
  const store = (part: AudioBuffer, role: Role): Promise<string> =>
    window.electron.ipcRenderer.invoke('mixtape:store-mashup-part', {
      channels: [part.getChannelData(0), part.getChannelData(1)],
      rate: part.sampleRate,
      role
    })
  return Promise.all(
    pair.parts.map(async (part, laneIndex) => {
      const swap = laneIndex === 1 ? pair.swap : undefined
      const backingSwap = swap && {
        fromPath: await store(swap.from, 'instrumental'),
        toPath: await store(swap.to, 'instrumental'),
        bass: {
          fromPath: await store(swap.bass.from, 'instrumental'),
          toPath: await store(swap.bass.to, 'instrumental')
        },
        beats: swap.beats,
        beat: swap.beat
      }
      const filePath = await store(part, laneIndex === 0 ? 'vocal' : 'instrumental')
      const ending = laneIndex === 0 ? pair.vocalEnding : undefined
      const vocalEnding = ending && {
        enabled: part !== ending.original,
        originalPath: part === ending.original ? filePath : await store(ending.original, 'vocal'),
        joinedPath:
          part === ending.joined ? filePath : await store(joinedVocalEnding(ending), 'vocal')
      }
      const id = crypto.randomUUID()
      const after: MixtapeSampleClip = {
        id,
        trackId: '',
        externalSource: {
          filePath,
          durationSec: part.duration,
          label: labels[laneIndex],
          ...(backingSwap && { backingSwap }),
          ...(vocalEnding && { vocalEnding })
        },
        kind: 'full',
        startSec,
        sourceStartSec: 0,
        sourceEndSec: roundSampleSec(part.duration),
        laneIndex: laneIndex,
        gainDb: 0
      }
      return after
    })
  )
}

export async function insertMashup(
  mix: Mix,
  pair: MashupPair,
  labels: string[],
  record: RecordEdit,
  stale: () => boolean,
  transition?: { start: number; tracks: string[]; lanes: number[] }
) {
  const project = mix.mixtapePlaylistId.value
  const startSec = roundSampleSec(transition?.start ?? mix.timelineDurationSec.value)
  const clips = await storeMashupClips(pair, labels, startSec)
  const samples = clips.map((after, i) => {
    if (transition) {
      after.replacesTrackId = transition.tracks[i]
      after.laneIndex = transition.lanes[i]
    }
    return { id: after.id, before: null, after }
  })
  const change: ArrangementChanges = { positions: [], samples }
  const apply = async (next: ArrangementChanges) => {
    if (project !== mix.mixtapePlaylistId.value || mix.outputRunning.value) return false
    if (!(await mix.sampleClips.apply(next))) return false
    mix.clearTimelineLayoutCache()
    mix.updateTimelineWidth(false)
    mix.scheduleTimelineDraw()
    return true
  }
  if (stale() || !(await apply(change))) return false
  record(
    () => apply(reverseArrangementChange(change)),
    () => apply(change)
  )
  return true
}
