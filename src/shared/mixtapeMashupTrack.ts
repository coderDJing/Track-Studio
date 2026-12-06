import type { EchoOut } from './mixtapeEchoOut'
import type { MixtapeEnvelopePoint } from './mixtapeEnvelopeBend'
import type { FilterOut } from './mixtapeFilterOut'
import { rhythmFields, type RhythmRange } from './mixtapeRhythmFx'
import { eqMoveFields, stemMoveFields } from './mixtapeTransitionMove'
import { stemRangeFields } from './mixtapeVocalOnly'
import { formatPlayerTime } from './playerTime'
import type { SongBeatGridMapV2 } from './songBeatGridMapV2'

export const mashupEnvelopeFields = [
  'gainEnvelope',
  'volumeEnvelope',
  ...eqMoveFields,
  ...stemMoveFields
] as const
export const mashupMuteFields = ['volumeMuteSegments', ...stemRangeFields] as const
export const mashupAutomationFields = [
  ...mashupEnvelopeFields,
  ...mashupMuteFields,
  ...rhythmFields,
  'filterOuts',
  'echoOuts'
] as const
export type MashupAutomation = Partial<
  Record<(typeof mashupEnvelopeFields)[number], MixtapeEnvelopePoint[]>
> &
  Partial<Record<(typeof mashupMuteFields)[number], { startSec: number; endSec: number }[]>> &
  Partial<Record<(typeof rhythmFields)[number], RhythmRange[]>> & {
    filterOuts?: FilterOut[]
    echoOuts?: EchoOut[]
  }
export type PreparedMashupTrack = {
  filePath: string
  sourcePath: string
  durationSec: number
  gridBpm: number
  beatGridMap: SongBeatGridMapV2
  stems?: {
    stemModel: string
    stemVocalPath: string
    stemInstPath: string
    stemBassPath: string
    stemDrumsPath: string
  }
}

export type MashupTrackSeed = {
  id: string
  automation?: MashupAutomation
  loopSegments?: { startSec: number; endSec: number; repeatCount: number }[]
  mixOutSec?: number
  masterTempo?: boolean
  media: PreparedMashupTrack
  title: string
  artist: string
  key: string
  pitch: number
  startSec: number
  lane: number
}

export type MashupTrackEdit = MashupTrackSeed & {
  insert: boolean
  afterId: string
  roster: { id: string; order: number }[]
}

export function mashupTrackRow(edit: MashupTrackEdit) {
  const anchor = edit.roster.find((r) => r.id === edit.afterId)
  if (!anchor) throw Error('MIXTAPE_ORDER_CHANGED')
  return mashupSeedRow(edit, anchor.order + 1)
}

export function mashupSeedRow(edit: MashupTrackSeed, mixOrder: number) {
  const { media } = edit
  return {
    id: edit.id,
    mixOrder,
    filePath: media.filePath,
    canonicalGrid: { beatGridMap: media.beatGridMap, timeBasisOffsetMs: 0 },
    infoJson: JSON.stringify({
      title: edit.title,
      artist: edit.artist,
      duration: formatPlayerTime(media.durationSec).padStart(5, '0'),
      durationSec: media.durationSec,
      originalBpm: media.gridBpm,
      gridBaseBpm: media.gridBpm,
      key: edit.key,
      originalKey: edit.key,
      pitchSemitones: edit.pitch,
      ...(edit.mixOutSec !== undefined && { mixOutSec: edit.mixOutSec }),
      ...(edit.masterTempo === false && { masterTempo: false }),
      startSec: edit.startSec,
      laneIndex: edit.lane,
      mashupSourcePath: media.sourcePath,
      gainEnvelope: [
        { sec: 0, gain: 0.7 },
        { sec: media.durationSec, gain: 0.7 }
      ],
      ...Object.fromEntries(
        mashupAutomationFields
          .filter((field) => edit.automation?.[field]?.length)
          .map((field) => [field, edit.automation![field]])
      ),
      ...(edit.loopSegments?.length && { loopSegments: edit.loopSegments }),
      stemStatus: media.stems ? 'ready' : 'idle',
      ...(media.stems && {
        stemModel: media.stems.stemModel,
        stemVocalPath: media.stems.stemVocalPath,
        stemInstPath: media.stems.stemInstPath,
        stemBassPath: media.stems.stemBassPath,
        stemDrumsPath: media.stems.stemDrumsPath
      })
    })
  }
}

export function mashupTrackOrder(edit: MashupTrackEdit, inserted: boolean) {
  const anchor = mashupTrackRow(edit)
  const order = new Map(
    edit.roster.map((row) => [
      row.id,
      row.order + (inserted && row.order >= anchor.mixOrder ? 1 : 0)
    ])
  )
  if (inserted) order.set(anchor.id, anchor.mixOrder)
  return order
}
