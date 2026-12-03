import { v4 as uuidV4 } from 'uuid'
import { rendererFilePathKey } from '@renderer/utils/filePathComparison'
import { parseSongDurationSeconds } from '@shared/songDuration'
import { t } from '@renderer/utils/translate'
import type {
  ISimilarTracksBatchResult,
  ISimilarTracksBatchSeed,
  ISongInfo
} from 'src/types/globals'

const createSimilarTracksProgressId = () => `similar_batch_${uuidV4()}`

export const seedKeyOfSimilarSong = (song: ISongInfo, index: number): string =>
  song.filePath || song.mixtapeItemId || song.setItemId || `seed:${index}`

export function uniqueSimilarTrackSeeds(songs: ISongInfo[]): ISongInfo[] {
  const seen = new Set<string>()
  return songs.filter((song) => {
    if (!song) return false
    if (!song.filePath) return true
    const key = rendererFilePathKey(song.filePath)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const buildSimilarTrackSeedPayloads = (seeds: ISongInfo[]): ISimilarTracksBatchSeed[] =>
  (seeds || []).map((song, index) => ({
    seedKey: seedKeyOfSimilarSong(song, index),
    filePath: song.filePath,
    title: song.title || song.fileName,
    artist: song.artist,
    album: song.album,
    durationSeconds: parseSongDurationSeconds(song.duration) ?? undefined,
    limit: 60
  }))

export const mapSimilarTracksError = (rawMessage: string) => {
  const message = rawMessage.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
  if (message === 'SIMILAR_TRACKS_BLOCK_STORE_INVALID')
    return t('similarTracks.blockListUnavailable')
  if (message === 'SIMILAR_TRACKS_BATCH_RUNNING') return t('similarTracks.batchAlreadyRunning')
  if (message === 'SIMILAR_TRACKS_NO_SEED') return t('similarTracks.errorNoSeed')
  if (
    message === 'ACOUSTID_CLIENT_MISSING' ||
    message === 'ACOUSTID_USER_KEY_MISSING' ||
    message === 'ACOUSTID_APP_KEY_MISSING'
  ) {
    return t('similarTracks.errorAcoustIdMissing')
  }
  if (message === 'SIMILAR_TRACKS_NETWORK') return t('similarTracks.errorNetwork')
  if (message === 'SIMILAR_TRACKS_TIMEOUT') return t('similarTracks.errorTimeout')
  if (message === 'SIMILAR_TRACKS_RATE_LIMITED') return t('similarTracks.errorRateLimited')
  return t('similarTracks.loadFailed', { message })
}

export const runSimilarTracksBatch = async (
  seeds: ISongInfo[],
  progressId = createSimilarTracksProgressId()
): Promise<ISimilarTracksBatchResult> => {
  return (await window.electron.ipcRenderer.invoke('similarTracks:findBatch', {
    seeds: buildSimilarTrackSeedPayloads(seeds),
    progressId
  })) as ISimilarTracksBatchResult
}
