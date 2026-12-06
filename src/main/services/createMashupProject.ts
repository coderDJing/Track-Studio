import { mashupSeedRow, type MashupTrackSeed } from '../../shared/mixtapeMashupTrack'
import { validateMashupProjectTracks } from './mashupProjectTracks'
import { insertMashupTrackRow } from '../mixtapeMashupTrackDb'
import { stat, mkdir, rmdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import { readMixtapeSampleClips, type MixtapeSampleClip } from '../../shared/mixtapeSampleClips'
import { sanitizeSetExportNamePart } from '../../shared/setFolderExportName'
import {
  accessMixtapeSampleClips,
  getMixtapeProjectLaneCount,
  upsertMixtapeProjectBpmEnvelope,
  upsertMixtapeProjectLaneCount
} from '../mixtapeProjectTempoDb'
import {
  getMixtapeProjectStemConfig,
  upsertMixtapeProjectMixMode,
  upsertMixtapeProjectStemProfile
} from '../mixtapeDb'
import { getLibraryDb } from '../libraryDb'
import { findLibraryNodeByPath, insertLibraryNode, loadLibraryNodes } from '../libraryTreeDb'
import { readUuidMarker, writeUuidMarker, NODE_UUID_MARKER_FILE } from '../libraryTreeDbHelpers'
import { getNodeAbsPath } from '../curatedLibrarySync/paths'
import { beginLibraryTreeWatcherBulkOperation } from '../libraryTreeWatcher'
import { assertLibraryMergeMutationAllowed } from './libraryMerge/runtime'
import store from '../store'

type Request = {
  parentProject: string
  projectId: string
  name: string
  bpm: number
  tracks?: MashupTrackSeed[]
  gridPhaseOffsetSec?: number
  clips: MixtapeSampleClip[]
}

export async function createMashupProject(req: Request) {
  assertLibraryMergeMutationAllowed()
  const db = getLibraryDb()
  const original = loadLibraryNodes()?.find(
    (n) => n.uuid === req.parentProject && n.nodeType === 'mixtapeList'
  )
  const source = original && getNodeAbsPath(original.uuid)
  if (
    !db ||
    !source ||
    !original?.parentUuid ||
    !store.databaseDir ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(req.projectId)
  )
    throw Error('MIXTAPE_PROJECT_UNAVAILABLE')
  const parent = path.dirname(source)
  const result = (dir: string) => ({
    playlistId: req.projectId,
    playlistName: path.basename(dir),
    playlistPath: path.relative(store.databaseDir, dir).split(path.sep).join('/')
  })
  const existing = loadLibraryNodes()?.find((n) => n.uuid === req.projectId)
  if (existing) {
    const dir = getNodeAbsPath(existing.uuid)
    if (
      existing.nodeType !== 'mixtapeList' ||
      existing.parentUuid !== original.parentUuid ||
      !dir ||
      (await readUuidMarker(dir)) !== req.projectId
    )
      throw Error('MIXTAPE_PROJECT_CONFLICT')
    return result(dir)
  }
  const clips = readMixtapeSampleClips(req.clips)
  if (
    !Array.isArray(req.clips) ||
    clips.length !== req.clips.length ||
    clips.length < 2 ||
    clips.length > 4 ||
    !Number.isFinite(req.bpm) ||
    req.bpm <= 0 ||
    typeof req.name !== 'string'
  )
    throw Error('MIXTAPE_PROJECT_INVALID')
  await Promise.all(
    clips.map(async (c) => {
      const file = c.externalSource?.filePath
      if (!file || !path.isAbsolute(file) || !(await stat(file)).isFile())
        throw Error('MIXTAPE_PROJECT_AUDIO_MISSING')
    })
  )
  const tracks = req.tracks ?? []
  const config = getMixtapeProjectStemConfig(original.uuid)
  if (req.tracks !== undefined)
    await validateMashupProjectTracks(tracks, clips, req.gridPhaseOffsetSec ?? 0, req.bpm, config)
  const base = sanitizeSetExportNamePart([...req.name].slice(0, 52).join('')) || 'Mashup'
  const unlock = beginLibraryTreeWatcherBulkOperation()
  let owned: string | undefined
  try {
    for (let n = 1; ; n++) {
      const dir = path.join(parent, n === 1 ? base : base + ' (' + n + ')')
      if (findLibraryNodeByPath(path.relative(store.databaseDir, dir))) continue
      try {
        await mkdir(dir)
        owned = dir
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
    const dir = owned
    await writeUuidMarker(dir, req.projectId)
    if (
      (await readUuidMarker(dir)) !== req.projectId ||
      getNodeAbsPath(original.uuid) !== source ||
      !(await stat(source)).isDirectory()
    )
      throw Error('MIXTAPE_PROJECT_CHANGED')
    assertLibraryMergeMutationAllowed()
    if (getLibraryDb() !== db) throw Error('MIXTAPE_PROJECT_CHANGED')
    db.transaction(() => {
      if (
        !insertLibraryNode({
          uuid: req.projectId,
          parentUuid: original.parentUuid,
          dirName: path.basename(dir),
          nodeType: 'mixtapeList'
        }) ||
        findLibraryNodeByPath(path.relative(store.databaseDir, dir))?.uuid !== req.projectId
      )
        throw Error('MIXTAPE_PROJECT_CONFLICT')
      const latest = getMixtapeProjectStemConfig(original.uuid)
      if (latest.mixMode !== config.mixMode || latest.stemProfile !== config.stemProfile)
        throw Error('MIXTAPE_PROJECT_CHANGED')
      if (!upsertMixtapeProjectMixMode(req.projectId, config.mixMode).updated)
        throw Error('MIXTAPE_PROJECT_UNAVAILABLE')
      upsertMixtapeProjectStemProfile(req.projectId, config.stemProfile)
      const lanes = getMixtapeProjectLaneCount(original.uuid)
      upsertMixtapeProjectLaneCount(req.projectId, lanes)
      if (
        getMixtapeProjectStemConfig(req.projectId).stemProfile !== config.stemProfile ||
        getMixtapeProjectLaneCount(req.projectId) !== lanes
      )
        throw Error('MIXTAPE_PROJECT_UNAVAILABLE')
      tracks.forEach((track, index) =>
        insertMashupTrackRow(db, req.projectId, mashupSeedRow(track, index + 1))
      )
      accessMixtapeSampleClips({ playlistId: req.projectId, before: [], after: clips })
      const length = Math.max(
        ...clips.map((c) => c.startSec + c.sourceEndSec - c.sourceStartSec),
        ...tracks.map(
          (track) =>
            track.startSec +
            (track.mixOutSec ?? (track.media.durationSec * track.media.gridBpm) / req.bpm)
        )
      )
      if (
        !upsertMixtapeProjectBpmEnvelope(req.projectId, {
          bpmEnvelope: [
            { sec: 0, bpm: req.bpm },
            { sec: length, bpm: req.bpm }
          ],
          gridPhaseOffsetSec: req.gridPhaseOffsetSec,
          bpmEnvelopeDurationSec: length
        }).updated
      )
        throw Error('MIXTAPE_PROJECT_TEMPO')
    })()
    owned = undefined
    return result(dir)
  } finally {
    try {
      if (owned) {
        if ((await readUuidMarker(owned)) === req.projectId)
          await unlink(path.join(owned, NODE_UUID_MARKER_FILE))
        await rmdir(owned)
      }
    } finally {
      unlock()
    }
  }
}
