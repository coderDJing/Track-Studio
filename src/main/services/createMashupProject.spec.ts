import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { initLibraryDb, closeLibraryDb, getLibraryDb } from '../libraryDb'
import { insertLibraryNode, findLibraryNodeByPath } from '../libraryTreeDb'
import {
  getMixtapeProjectMixMode,
  listMixtapeItems,
  upsertMixtapeProjectMixMode
} from '../mixtapeDb'
import { createSongBeatGridMapV2FromFixedGrid } from '../../shared/songBeatGridMapV2'
import { accessMixtapeSampleClips, getMixtapeProjectBpmEnvelope } from '../mixtapeProjectTempoDb'
import { createMashupProject } from './createMashupProject'
import store from '../store'

vi.mock('./cacheMaintenance', () => ({ findSongListRoot: vi.fn() }))
vi.mock('../libraryTreeWatcher', () => ({ beginLibraryTreeWatcherBulkOperation: () => () => {} }))
vi.mock('./libraryMerge/runtime', () => ({ assertLibraryMergeMutationAllowed: vi.fn() }))
const previous = store.databaseDir
let root: string
let request: Parameters<typeof createMashupProject>[0]
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-create-mashup-'))
  store.databaseDir = root
  initLibraryDb(root)
  await fs.mkdir(path.join(root, 'library', 'Source'), { recursive: true })
  insertLibraryNode({ uuid: 'root', parentUuid: null, dirName: 'library', nodeType: 'root' })
  insertLibraryNode({
    uuid: 'source',
    parentUuid: 'root',
    dirName: 'Source',
    nodeType: 'mixtapeList'
  })
  upsertMixtapeProjectMixMode('source', 'eq')
  const filePath = path.join(root, 'part.wav')
  await fs.writeFile(filePath, 'audio')
  request = {
    parentProject: 'source',
    projectId: randomUUID(),
    name: 'One × Two',
    bpm: 120,
    clips: [0, 1].map((laneIndex) => ({
      id: randomUUID(),
      laneIndex,
      kind: 'full',
      trackId: '',
      startSec: 0,
      sourceStartSec: 0,
      sourceEndSec: 16,
      gainDb: 0,
      externalSource: { filePath, durationSec: 16 }
    }))
  }
})
afterEach(async () => {
  closeLibraryDb()
  store.databaseDir = previous
  await fs.rm(root, { recursive: true, force: true })
})
it('creates a sibling, retains its settings and clips, and reopens the same request on retry', async () => {
  const result = await createMashupProject(request)
  expect(await createMashupProject(request)).toEqual(result)
  expect(await fs.readFile(path.join(root, result.playlistPath, '.frkb.uuid'), 'utf8')).toBe(
    request.projectId
  )
  expect(getMixtapeProjectMixMode(request.projectId)).toBe('eq')
  expect(accessMixtapeSampleClips({ playlistId: request.projectId })).toEqual(request.clips)
  const other = await createMashupProject({ ...request, projectId: randomUUID() })
  expect(other.playlistName).toBe('One × Two (2)')
})
it('removes only its own new directory and rolls back the tree and clips if a write fails', async () => {
  getLibraryDb()?.exec(
    "CREATE TRIGGER fail_mashup BEFORE UPDATE OF info_json ON mixtape_projects BEGIN SELECT RAISE(ABORT,'test failure'); END"
  )
  await expect(createMashupProject(request)).rejects.toThrow()
  expect(findLibraryNodeByPath('library/One × Two')).toBeNull()
  expect(await fs.readdir(path.join(root, 'library'))).toEqual(['Source'])
  expect(
    getLibraryDb()
      ?.prepare('SELECT COUNT(*) AS n FROM mixtape_projects WHERE playlist_uuid=?')
      .get(request.projectId)
  ).toEqual({ n: 0 })
})

it('commits both editable tracks with their linked phrases, inherited clock phase and full tail', async () => {
  const dir = path.join(root, 'mixtape-assets')
  await fs.mkdir(dir)
  const filePath = path.join(dir, 'track-' + 'a'.repeat(64) + '.wav')
  await fs.writeFile(filePath, 'fixture')
  const grid = createSongBeatGridMapV2FromFixedGrid({
    bpm: 125,
    source: 'manual',
    downbeatBeatOffset: 0
  })!
  const tracks = [0, 1].map((i) => ({
    id: randomUUID(),
    media: {
      filePath,
      sourcePath: request.clips[0].externalSource!.filePath,
      durationSec: 80,
      gridBpm: 125,
      beatGridMap: grid
    },
    title: i ? 'B' : 'A',
    artist: 'DJ',
    key: '12B',
    pitch: i,
    startSec: 14 * i,
    lane: i,
    ...(i === 0 && {
      mixOutSec: 30,
      loopSegments: [{ startSec: 2, endSec: 4, repeatCount: 1 }],
      automation: {
        filterOuts: [{ startSec: 2, cutSec: 5, endSec: 6 }],
        echoOuts: [{ startSec: 8, endSec: 10, beatSec: 0.5 }],
        pumpRanges: [{ startSec: 10, endSec: 13, amount: 0.75 }],
        midEnvelope: [
          { sec: 0, gain: 0.5 },
          { sec: 20, gain: 1 }
        ]
      }
    })
  }))
  const clips = request.clips.map((c, i) => ({
    ...c,
    trackId: tracks[i].id,
    replacesTrackId: tracks[i].id,
    followOffsetSec: i ? 0 : 14,
    startSec: 14
  }))
  const req = { ...request, gridPhaseOffsetSec: 1.25, tracks, clips }
  const project = await createMashupProject(req)
  expect(await createMashupProject(req)).toEqual(project)
  const rows = listMixtapeItems(request.projectId)
  expect(rows.map((r) => [r.id, r.mixOrder])).toEqual(tracks.map((t, i) => [t.id, i + 1]))
  expect(JSON.parse(rows[0].infoJson!)).toMatchObject({
    mixOutSec: 30,
    loopSegments: tracks[0].loopSegments,
    ...tracks[0].automation
  })
  expect(accessMixtapeSampleClips({ playlistId: req.projectId })).toHaveLength(2)
  const clock = getMixtapeProjectBpmEnvelope(req.projectId)
  expect(clock.gridPhaseOffsetSec).toBe(1.25)
  expect(clock.bpmEnvelopeDurationSec).toBeCloseTo(14 + (80 * 125) / 120, 3)
  const wrong = {
    ...req,
    projectId: randomUUID(),
    clips: [{ ...clips[0], replacesTrackId: tracks[1].id }, clips[1]]
  }
  await expect(createMashupProject(wrong)).rejects.toThrow('MIXTAPE_PROJECT_INVALID')
  expect(listMixtapeItems(wrong.projectId)).toEqual([])
})

it('reopens the beat grid of a cropped project asset outside all song and removable-device caches', async () => {
  const { persistSharedSongGridDefinition, loadSharedSongGridDefinitions } =
    await import('./sharedSongGrid')
  const dir = path.join(root, 'mixtape-assets')
  await fs.mkdir(dir)
  const filePath = path.join(dir, 'track-' + '3'.repeat(64) + '.wav')
  await fs.writeFile(filePath, 'test audio')
  const beatGridMap = createSongBeatGridMapV2FromFixedGrid({
    bpm: 125,
    firstBeatMs: 600,
    downbeatBeatOffset: 0,
    source: 'manual'
  })!
  await persistSharedSongGridDefinition({ filePath, beatGridMap, timeBasisOffsetMs: 0 })
  expect((await loadSharedSongGridDefinitions([filePath])).get(filePath)).toMatchObject({
    beatGridMap,
    timeBasisOffsetMs: 0
  })
  await persistSharedSongGridDefinition({ filePath, beatGridMap: null })
  expect((await loadSharedSongGridDefinitions([filePath])).has(filePath)).toBe(false)
})

it('keeps saved STEM audio when the app clears its temporary separation cache', async () => {
  const { resetMixtapeStemSessionState } = await import('../mixtapeStemDb')
  const { mashupStemPaths, mashupStemRoles } = await import('./mashupAssetPaths')
  upsertMixtapeProjectMixMode('source', 'stem')
  const file = path.join(root, 'mixtape-assets', 'track-' + 'f'.repeat(64) + '.wav')
  const dir = file + '.stems-quality'
  await fs.mkdir(dir, { recursive: true })
  await Promise.all(
    mashupStemRoles.map((role) => fs.writeFile(path.join(dir, role + '.wav'), Buffer.alloc(48)))
  )
  getLibraryDb()!
    .prepare(
      'INSERT INTO mixtape_items(id, playlist_uuid, file_path, mix_order, info_json, created_at_ms) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run('prepared', 'source', file, 1, JSON.stringify({ stemStatus: 'idle' }), 0)
  resetMixtapeStemSessionState()
  expect(JSON.parse(listMixtapeItems('source')[0].infoJson!)).toMatchObject({
    ...mashupStemPaths(dir, 'quality'),
    stemStatus: 'ready'
  })
  await fs.unlink(path.join(dir, 'drums.wav'))
  resetMixtapeStemSessionState()
  expect(JSON.parse(listMixtapeItems('source')[0].infoJson!)).toMatchObject({ stemStatus: 'idle' })
})
