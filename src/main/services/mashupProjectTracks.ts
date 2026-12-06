import { stat } from 'node:fs/promises'
import path from 'node:path'
import {
  mashupAutomationFields,
  type MashupTrackSeed,
  type PreparedMashupTrack
} from '../../shared/mixtapeMashupTrack'
import { isTrackPitch } from '../../shared/mixtapeTrackPitch'
import { validAutomation } from '../../shared/mixtapeTransitionMove'
import { normalizeSongBeatGridMapV2 } from '../../shared/songBeatGridMapV2'
import type { MixtapeSampleClip } from '../../shared/mixtapeSampleClips'
import {
  resolveMixtapeStemModelByProfile,
  type MixtapeStemProfile
} from '../../shared/mixtapeStemProfiles'
import store from '../store'

export async function checkPreparedMashupAudio(media: PreparedMashupTrack) {
  if (
    !store.databaseDir ||
    !media ||
    path.dirname(media.filePath) !== path.join(store.databaseDir, 'mixtape-assets') ||
    !/^track-[0-9a-f]{64}\.wav$/.test(path.basename(media.filePath)) ||
    !Number.isFinite(media.durationSec) ||
    media.durationSec <= 0 ||
    !Number.isFinite(media.gridBpm) ||
    media.gridBpm <= 0 ||
    !normalizeSongBeatGridMapV2(media.beatGridMap, { allowSingleClip: true })
  )
    throw Error('MIXTAPE_INVALID_MATCH')
  const stems = media.stems
  const files = [
    media.filePath,
    ...(stems
      ? [stems.stemVocalPath, stems.stemInstPath, stems.stemBassPath, stems.stemDrumsPath]
      : [])
  ]
  await Promise.all(
    files.map(async (file) => {
      if (!path.isAbsolute(file) || !(await stat(file)).isFile())
        throw Error('MIXTAPE_MATCH_FILE_CHANGED')
    })
  )
}

export async function validateMashupProjectTracks(
  tracks: MashupTrackSeed[],
  clips: MixtapeSampleClip[],
  phase: number,
  bpm: number,
  config: { mixMode: string; stemProfile: MixtapeStemProfile }
) {
  if (
    !Array.isArray(tracks) ||
    tracks.length !== 2 ||
    clips.length !== 2 ||
    !Number.isFinite(phase) ||
    phase < 0 ||
    phase > 240 / bpm
  )
    throw Error('MIXTAPE_PROJECT_INVALID')
  const [outgoing, incoming] = tracks
  const cut = outgoing.mixOutSec
  if (
    outgoing.id === incoming.id ||
    outgoing.startSec !== 0 ||
    typeof cut !== 'number' ||
    !Number.isFinite(cut) ||
    cut <= incoming.startSec ||
    incoming.mixOutSec !== undefined
  )
    throw Error('MIXTAPE_PROJECT_INVALID')
  await Promise.all(
    tracks.map(async (track, i) => {
      const clip = clips.find((c) => c.trackId === track.id)
      if (
        !track.id ||
        typeof track.title !== 'string' ||
        typeof track.artist !== 'string' ||
        typeof track.key !== 'string' ||
        !isTrackPitch(track.pitch) ||
        track.lane !== i ||
        !Number.isFinite(track.startSec) ||
        track.startSec < 0 ||
        (track.masterTempo !== undefined && typeof track.masterTempo !== 'boolean') ||
        !clip ||
        clip.replacesTrackId !== track.id ||
        clip.laneIndex !== i ||
        clip.startSec !== incoming.startSec ||
        clip.followOffsetSec !== clip.startSec - track.startSec ||
        Math.abs(clip.startSec + clip.sourceEndSec - clip.sourceStartSec - cut) > 0.00011 ||
        (config.mixMode === 'stem' &&
          track.media?.stems?.stemModel !== resolveMixtapeStemModelByProfile(config.stemProfile))
      )
        throw Error('MIXTAPE_PROJECT_INVALID')
      for (const field of mashupAutomationFields) {
        const points = track.automation?.[field]
        if (points !== undefined && !validAutomation(field, points))
          throw Error('MIXTAPE_PROJECT_INVALID')
      }
      if (
        track.loopSegments?.some(
          (l) =>
            !Number.isFinite(l.startSec) ||
            l.startSec < 0 ||
            !Number.isFinite(l.endSec) ||
            l.endSec <= l.startSec ||
            !Number.isInteger(l.repeatCount) ||
            l.repeatCount < 1
        )
      )
        throw Error('MIXTAPE_PROJECT_INVALID')
      await checkPreparedMashupAudio(track.media)
    })
  )
}
