// Run: pnpm exec vitest run src/main/services/mixtapeStudioSource.spec.ts
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeLibraryDb, initLibraryDb } from '../libraryDb'
import { insertLibraryNode } from '../libraryTreeDb'
import { appendMixtapeItems, listMixtapeItems } from '../mixtapeDb'
import { appendSetItems } from '../setListDb'
import store from '../store'
import { findStudioSourceLocation, relinkStudioSource } from './mixtapeStudioSource'
import { getMixtapeVaultRootAbs } from './libraryStemAssetStorage'

vi.mock('./keyAnalysisQueue', () => ({ cancelKeyAnalysisForPaths: vi.fn() }))
vi.mock('./libraryMerge/runtime', () => ({ assertLibraryMergeMutationAllowed: vi.fn() }))

let root = ''
const previousDatabaseDir = store.databaseDir
const folder = (...parts: string[]) => path.join(root, 'library', ...parts)
const trackName = 'track.wav'

async function makeAudio(filePath: string) {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  const audio = Buffer.alloc(44 + 16000)
  audio.write('RIFF', 0)
  audio.writeUInt32LE(audio.length - 8, 4)
  audio.write('WAVEfmt ', 8)
  audio.writeUInt32LE(16, 16)
  audio.writeUInt16LE(1, 20)
  audio.writeUInt16LE(1, 22)
  audio.writeUInt32LE(8000, 24)
  audio.writeUInt32LE(16000, 28)
  audio.writeUInt16LE(2, 32)
  audio.writeUInt16LE(16, 34)
  audio.write('data', 36)
  audio.writeUInt32LE(16000, 40)
  await fs.writeFile(filePath, audio)
  return audio
}

describe('Mixtape Studio source links', () => {
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-mixtape-source-'))
    await fs.mkdir(folder('MixtapeLibrary'), { recursive: true })
    store.databaseDir = root
    expect(initLibraryDb(root)).toBeTruthy()
    insertLibraryNode({ uuid: 'root', dirName: 'library', parentUuid: null, nodeType: 'root' })
    insertLibraryNode({
      uuid: 'mixes',
      dirName: 'MixtapeLibrary',
      parentUuid: 'root',
      nodeType: 'library'
    })
    for (const uuid of ['studio', 'another']) {
      insertLibraryNode({
        uuid,
        dirName: uuid,
        parentUuid: 'mixes',
        nodeType: 'mixtapeList',
        initializeMixtapeStudio: true
      })
    }
    insertLibraryNode({
      uuid: 'filters',
      dirName: 'FilterLibrary',
      parentUuid: 'root',
      nodeType: 'library'
    })
    insertLibraryNode({
      uuid: 'songs',
      dirName: 'Songs',
      parentUuid: 'filters',
      nodeType: 'songList'
    })
    insertLibraryNode({
      uuid: 'sets',
      dirName: 'SetLibrary',
      parentUuid: 'root',
      nodeType: 'library'
    })
    insertLibraryNode({ uuid: 'set', dirName: 'Set', parentUuid: 'sets', nodeType: 'setList' })
  })

  afterEach(async () => {
    closeLibraryDb()
    store.databaseDir = previousDatabaseDir
    await fs.rm(root, { recursive: true, force: true })
  })

  it('locates the current playlist and the exact row in the original SET', async () => {
    const filePath = folder('FilterLibrary', 'Songs', trackName)
    const [, row] = appendSetItems('set', [
      { filePath },
      { filePath: path.join('FilterLibrary', 'Songs', trackName) }
    ])
    appendMixtapeItems('studio', [
      { filePath, originPlaylistUuid: 'old-origin' },
      { filePath, originPlaylistUuid: 'set', info: { sourceSetItemId: row.id } }
    ])
    const [song, setSong] = listMixtapeItems('studio')
    expect(await findStudioSourceLocation(song)).toEqual({
      filePath,
      libraryName: 'FilterLibrary',
      songListUUID: 'songs'
    })
    expect(await findStudioSourceLocation(setSong)).toEqual({
      filePath,
      libraryName: 'SetLibrary',
      songListUUID: 'set',
      rowKey: row.id
    })
  })

  it('copies the selected audio into custody and retains every placement in that project', async () => {
    const missing = folder('FilterLibrary', 'Songs', trackName)
    const selectedPath = path.join(root, 'moved.wav')
    const audio = await makeAudio(selectedPath)
    const lowEnvelope = [
      { sec: 0, gain: 1 },
      { sec: 1, gain: 0.5 }
    ]
    appendMixtapeItems('studio', [
      {
        filePath: missing,
        info: { startSec: 42, lowEnvelope, stemStatus: 'ready', stemBassPath: '/old.wav' }
      },
      { filePath: missing, info: { startSec: 87 } }
    ])
    appendMixtapeItems('another', [{ filePath: missing }])
    const [before] = listMixtapeItems('studio')
    const request = { playlistId: 'studio', itemId: before.id }
    expect(await relinkStudioSource(request, missing, selectedPath, () => true)).toBe('ready')
    const [first, second] = listMixtapeItems('studio')
    expect(path.dirname(first.filePath)).toBe(getMixtapeVaultRootAbs())
    expect(second.filePath).toBe(first.filePath)
    expect(JSON.parse(first.infoJson ?? '{}')).toEqual({
      startSec: 42,
      lowEnvelope,
      stemStatus: 'idle'
    })
    expect(JSON.parse(second.infoJson ?? '{}')).toMatchObject({ startSec: 87 })
    expect(listMixtapeItems('another')[0].filePath).toBe(missing)
    expect(await fs.readFile(first.filePath)).toEqual(audio)
    expect(await fs.readFile(selectedPath)).toEqual(audio)
    await expect(relinkStudioSource(request, missing, selectedPath, () => true)).rejects.toThrow(
      'MIXTAPE_STUDIO_SOURCE_CHANGED'
    )
  })

  it('keeps the existing link when its audio is restored before the picker returns', async () => {
    const filePath = folder('FilterLibrary', 'Songs', trackName)
    appendMixtapeItems('studio', [{ filePath, info: { stemStatus: 'ready' } }])
    const [before] = listMixtapeItems('studio')
    const request = { playlistId: 'studio', itemId: before.id }
    const invalid = path.join(root, 'unreadable.wav')
    await fs.writeFile(invalid, 'not audio')
    expect(await relinkStudioSource(request, filePath, invalid, () => true)).toBe('invalid-audio')
    await makeAudio(filePath)
    expect(await relinkStudioSource(request, filePath, invalid, () => true)).toBe('ready')
    expect(listMixtapeItems('studio')[0]).toEqual(before)
  })
})
