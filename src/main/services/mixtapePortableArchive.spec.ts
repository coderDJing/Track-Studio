import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeLibraryDb, getLibraryDb, initLibraryDb } from '../libraryDb'
import { insertLibraryNode } from '../libraryTreeDb'
import { writeUuidMarker } from '../libraryTreeDbHelpers'
import { appendMixtapeItems, listMixtapeItems } from '../mixtapeDb'
import store from '../store'
import {
  exportMixtapePortableArchive,
  importMixtapePortableArchive,
  isSafePortableArchiveEntryPath
} from './mixtapePortableArchive'

vi.mock('./libraryMerge/runtime', () => ({ assertLibraryMergeMutationAllowed: vi.fn() }))
vi.mock('../libraryTreeWatcher', () => ({
  beginLibraryTreeWatcherBulkOperation: () => () => {}
}))

const previousRoot = store.databaseDir
let root = ''

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-portable-archive-'))
  const mixtapeLibDir = path.join(root, 'library', 'MixtapeLibrary')
  const sourceProjectDir = path.join(mixtapeLibDir, 'Original Mix')
  await fs.mkdir(sourceProjectDir, { recursive: true })
  store.databaseDir = root
  const db = initLibraryDb(root)
  if (!db) throw new Error('database unavailable')

  insertLibraryNode({
    uuid: 'root-node',
    parentUuid: null,
    dirName: 'library',
    nodeType: 'root'
  })
  insertLibraryNode({
    uuid: 'mixtape-lib',
    parentUuid: 'root-node',
    dirName: 'MixtapeLibrary',
    nodeType: 'library'
  })
  await writeUuidMarker(sourceProjectDir, 'src-mix')
  insertLibraryNode({
    uuid: 'src-mix',
    parentUuid: 'mixtape-lib',
    dirName: 'Original Mix',
    nodeType: 'mixtapeList',
    initializeMixtapeStudio: true
  })
})

afterEach(async () => {
  closeLibraryDb()
  store.databaseDir = previousRoot
  if (root) {
    await fs.rm(root, { recursive: true, force: true }).catch(() => {})
  }
})

describe('mixtapePortableArchive', () => {
  it('validates archive entry paths against traversal and absolute segments', () => {
    expect(isSafePortableArchiveEntryPath('manifest.json')).toBe(true)
    expect(isSafePortableArchiveEntryPath('audio/asset_001_track.flac')).toBe(true)
    expect(isSafePortableArchiveEntryPath('../manifest.json')).toBe(false)
    expect(isSafePortableArchiveEntryPath('audio/../evil.wav')).toBe(false)
    expect(isSafePortableArchiveEntryPath('/etc/passwd')).toBe(false)
    expect(isSafePortableArchiveEntryPath('C:/Windows/win.ini')).toBe(false)
  })

  it('exports a self-contained .frkbmix archive and re-imports tracks, transitions, key swaps, and external samples with fresh IDs', async () => {
    const db = getLibraryDb()!
    const songA = path.join(root, 'SongA.wav')
    const songB = path.join(root, 'SongB.flac')
    const voiceSample = path.join(root, 'VoiceDrop.wav')
    await fs.writeFile(songA, Buffer.from('RIFF-FAKE-AUDIO-A'))
    await fs.writeFile(songB, Buffer.from('FLAC-FAKE-AUDIO-B'))
    await fs.writeFile(voiceSample, Buffer.from('RIFF-VOICE-DROP'))

    appendMixtapeItems('src-mix', [
      {
        filePath: songA,
        info: {
          title: 'Solaris',
          artist: 'DJ Alpha',
          startSec: 0,
          bpm: 126
        }
      },
      {
        filePath: songB,
        info: {
          title: 'Nebula',
          artist: 'DJ Beta',
          startSec: 180,
          bpm: 128
        }
      }
    ])
    const inserted = listMixtapeItems('src-mix')
    const [idA, idB] = inserted.map((r) => r.id)

    // Attach cross-track transition FX + key swap referencing idB, plus project tempo + sampleClips referencing idA and external voiceSample
    const firstInfo = JSON.parse(inserted[0].infoJson || '{}')
    firstInfo.studioTransitionFx = { [idB]: { filter: { mix: 0.8 } } }
    firstInfo.studioKeyChanges = { [idB]: { mode: 'swap', beat: 8 } }
    db.prepare('UPDATE mixtape_items SET info_json = ? WHERE id = ?').run(
      JSON.stringify(firstInfo),
      idA
    )

    const projectInfo = {
      editor: 'studio',
      bpmEnvelope: [
        { sec: 0, bpm: 126 },
        { sec: 240, bpm: 128 }
      ],
      sampleClips: [
        {
          id: 'clip-ext',
          trackId: '',
          kind: 'full',
          gainDb: -1.5,
          laneIndex: 10,
          startSec: 175,
          sourceStartSec: 0,
          sourceEndSec: 8,
          externalSource: { filePath: voiceSample, label: 'Host Intro', durationSec: 8 }
        },
        {
          id: 'clip-linked',
          trackId: idA,
          kind: 'vocal',
          gainDb: 0,
          laneIndex: 0,
          startSec: 32,
          sourceStartSec: 16,
          sourceEndSec: 24
        }
      ]
    }
    db.prepare(
      "UPDATE mixtape_projects SET mix_mode = 'stem', info_json = ? WHERE playlist_uuid = 'src-mix'"
    ).run(JSON.stringify(projectInfo))

    const archivePath = path.join(root, 'Original_Mix.frkbmix')
    const exported = await exportMixtapePortableArchive({
      playlistId: 'src-mix',
      targetFilePath: archivePath
    })
    expect(exported.trackCount).toBe(2)
    expect(exported.assetCount).toBe(3)

    // Delete original source files to prove the imported archive is 100% self-contained!
    await fs.unlink(songA)
    await fs.unlink(songB)
    await fs.unlink(voiceSample)

    const imported = await importMixtapePortableArchive({
      archiveFilePath: archivePath,
      referencePlaylistId: 'src-mix'
    })
    expect(imported.trackCount).toBe(2)
    expect(imported.playlistName).toBe('Original Mix (2)')
    expect(imported.playlistId).not.toBe('src-mix')

    const importedItems = listMixtapeItems(imported.playlistId)
    expect(importedItems).toHaveLength(2)
    const [newA, newB] = importedItems
    expect(newA.id).not.toBe(idA)
    expect(newB.id).not.toBe(idB)

    // Extracted vault audio files exist and match original bytes
    expect((await fs.readFile(newA.filePath)).toString()).toBe('RIFF-FAKE-AUDIO-A')
    expect((await fs.readFile(newB.filePath)).toString()).toBe('FLAC-FAKE-AUDIO-B')

    // Cross-track transition FX and key swap keys were remapped to newB.id
    const newAInfo = JSON.parse(newA.infoJson || '{}')
    expect(newAInfo.studioTransitionFx[newB.id]).toEqual({ filter: { mix: 0.8 } })
    expect(newAInfo.studioKeyChanges[newB.id]).toEqual({ mode: 'swap', beat: 8 })

    // Project sampleClips remapped linked trackId to newA.id and externalSource to vault file
    const importedProjectRow = db
      .prepare<{ info_json: string }>(
        'SELECT info_json FROM mixtape_projects WHERE playlist_uuid = ?'
      )
      .get(imported.playlistId)!
    const importedProjectInfo = JSON.parse(importedProjectRow.info_json)
    const extClip = importedProjectInfo.sampleClips.find((c: { id: string }) => c.id === 'clip-ext')
    const linkedClip = importedProjectInfo.sampleClips.find(
      (c: { id: string }) => c.id === 'clip-linked'
    )
    expect((await fs.readFile(extClip.externalSource.filePath)).toString()).toBe('RIFF-VOICE-DROP')
    expect(linkedClip.trackId).toBe(newA.id)
  })
})
