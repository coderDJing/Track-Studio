// Run: pnpm exec vitest run src/main/services/importStudioExport.spec.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { closeLibraryDb, initLibraryDb } from '../libraryDb'
import { insertLibraryNode } from '../libraryTreeDb'
import { writeUuidMarker } from '../libraryTreeDbHelpers'
import store from '../store'
import { readAudioFileVersion } from './audioCopyIdentity'
import { prepareStudioExportImport } from './importStudioExport'

vi.mock('./libraryMerge/runtime', () => ({ assertLibraryMergeMutationAllowed: vi.fn() }))
vi.mock('./keyAnalysisQueue', () => ({ cancelKeyAnalysisForPaths: vi.fn() }))

let databaseDir: string
let songList: string
let filePath: string
const previousRoot = store.databaseDir
const request = {
  action: 'copy' as const,
  token: 'test-token',
  songListUUID: 'playlist',
  songListPath: 'library/FilterLibrary/Exports'
}

beforeEach(async () => {
  databaseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-recipient-'))
  songList = path.join(databaseDir, request.songListPath)
  filePath = path.join(databaseDir, 'session.wav')
  await fs.mkdir(songList, { recursive: true })
  await fs.writeFile(filePath, 'rendered waveform')
  await writeUuidMarker(songList, 'playlist')
  store.databaseDir = databaseDir
  expect(initLibraryDb(databaseDir)).toBeTruthy()
  insertLibraryNode({ uuid: 'root', parentUuid: null, dirName: 'library', nodeType: 'root' })
  insertLibraryNode({
    uuid: 'filter',
    parentUuid: 'root',
    dirName: 'FilterLibrary',
    nodeType: 'library'
  })
  insertLibraryNode({
    uuid: 'playlist',
    parentUuid: 'filter',
    dirName: 'Exports',
    nodeType: 'songList'
  })
})

afterEach(async () => {
  closeLibraryDb()
  store.databaseDir = previousRoot
  await fs.rm(databaseDir, { recursive: true, force: true })
})

const sourceFile = async () => {
  const file = await readAudioFileVersion(filePath, false)
  if (!file) throw new Error('missing fixture')
  return {
    id: 'export',
    filePath,
    databaseDir,
    version: file.version,
    comment: 'FRKB Mixtape [test] Export',
    chapters: [
      { entrySec: 0, title: 'First' },
      { entrySec: 18.4, title: 'Second', artist: 'Artist' }
    ]
  }
}

it('copies the master and adjusts the CUE when its filename collides in the playlist', async () => {
  await fs.writeFile(path.join(songList, 'session.wav'), 'previous master')
  await fs.writeFile(path.join(songList, 'session (1).cue'), 'previous cue')
  const result = await prepareStudioExportImport(await sourceFile(), request)
  if (result.status !== 'ready') throw new Error(result.status)
  const imported = await result.copy()
  expect(imported).toBe(path.join(songList, 'session (2).wav'))
  expect(await fs.readFile(imported, 'utf8')).toBe('rendered waveform')
  expect(await fs.readFile(filePath, 'utf8')).toBe('rendered waveform')
  expect(await fs.readFile(path.join(songList, 'session (1).cue'), 'utf8')).toBe('previous cue')
  const cue = await fs.readFile(path.join(songList, 'session (2).cue'), 'utf8')
  expect(cue).toContain('FILE "session (2).wav" WAVE')
  expect(cue).toContain('INDEX 01 00:18:30')
  expect(await fs.readdir(songList)).not.toContain('session.cue')
})

it('rejects a changed export and a destination that no longer has the same UUID marker', async () => {
  const source = await sourceFile()
  await fs.appendFile(filePath, 'different version')
  expect(await prepareStudioExportImport(source, request)).toEqual({ status: 'changed' })
  const current = await sourceFile()
  const ready = await prepareStudioExportImport(current, request)
  if (ready.status !== 'ready') throw new Error(ready.status)
  await writeUuidMarker(songList, 'replacement-playlist')
  expect(await fs.readFile(path.join(songList, '.frkb.uuid'), 'utf8')).toBe('replacement-playlist')
  await expect(ready.copy()).rejects.toThrow('MIXTAPE_EXPORT_PLAYLIST_CHANGED')
  expect(await fs.readdir(songList)).toEqual(['.frkb.uuid'])
})
