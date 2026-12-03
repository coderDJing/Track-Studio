import { mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { renameCuratedSyncFiles } from '../curatedLibrarySync/identityDb'
import { remapKeyAnalysisTrackedPath } from './keyAnalysisQueue'
import { renameTrackCaches } from '../libraryCacheDb/renameTrackCaches'
import { expect, it, vi } from 'vitest'
import {
  previewPlaylistBatchRename,
  executePlaylistBatchRename,
  cancelPlaylistBatchRename
} from './playlistBatchRename'
import * as fileMoves from './moveFileWithoutOverwrite'

const moveFile = fileMoves.moveFileWithoutOverwrite

vi.mock('../store', () => ({ default: { settingConfig: { language: 'enUS' } } }))
vi.mock('../window/mainWindow', () => ({ default: { instance: null } }))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../libraryCacheDb', () => ({}))
vi.mock('../ffmpeg', () => ({}))
vi.mock('./stageDiagnostics', () => ({}))
vi.mock('./cacheMaintenance', () => ({ findSongListRoot: vi.fn().mockResolvedValue(null) }))
vi.mock('../libraryCacheDb/renameTrackCaches', () => ({ renameTrackCaches: vi.fn() }))
vi.mock('./playlistBatchRenameReferences', () => ({ updateRenamedPlaylistReferences: vi.fn() }))
vi.mock('./keyAnalysisQueue', () => ({ remapKeyAnalysisTrackedPath: vi.fn() }))
vi.mock('../curatedLibrarySync/identityDb', () => ({ renameCuratedSyncFiles: vi.fn() }))
vi.mock('./trackVersions', () => ({ remapTrackVersionFile: vi.fn() }))

it('blocks renames requiring unreadable metadata while allowing file-name templates', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frkb-rename-metadata-'))
  try {
    const track = { order: 0, fileName: 'test.flac', filePath: path.join(dir, 'test.flac') }
    await writeFile(track.filePath, 'This file does not contain a FLAC header')
    const { items } = await previewPlaylistBatchRename(
      [track],
      [{ id: 'a', type: 'token', token: 'year' }]
    )
    expect(items[0]).toMatchObject({ status: 'metadata_unreadable', targetFileName: '' })
    const result = await executePlaylistBatchRename({
      taskId: 'test-metadata',
      items: items.map((item) => ({ ...item, selected: true }))
    })
    expect(result.summary).toMatchObject({ success: 0, failed: 1 })
    expect(result.items[0].status).toBe('metadata_unreadable')
    const skipped = await executePlaylistBatchRename({
      taskId: 'skip-unreadable',
      items: items.map((item) => ({ ...item, selected: false }))
    })
    expect(skipped.summary).toMatchObject({ failed: 0, skipped: 1 })
    expect(skipped.items[0].status).toBe('hand_skipped')
    const names = await previewPlaylistBatchRename(
      [track],
      [{ id: 'b', type: 'token', token: 'fileName' }]
    )
    expect(names.items[0]).toMatchObject({ status: 'unchanged', targetFileName: 'test.flac' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it.runIf(process.platform === 'darwin')(
  'renames a source with a maximum-length filename',
  async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'frkb-rename-long-'))
    try {
      const fileName = '歌'.repeat(250) + '.flac'
      const filePath = path.join(dir, fileName)
      const content = 'temporary test audio fixture'
      await writeFile(filePath, content)
      const { items } = await previewPlaylistBatchRename(
        [{ order: 0, fileName, filePath }],
        [{ id: 'a', type: 'text', value: 'short' }]
      )
      expect(items[0].status).toBe('executable')
      const result = await executePlaylistBatchRename({
        taskId: 'long-source',
        items: [{ ...items[0], selected: true }]
      })
      expect(result.summary.success).toBe(1)
      expect(result.items[0].status).toBe('library_update_incomplete')
      const target = path.join(dir, 'short.flac')
      expect(result.updates).toEqual([
        { oldFilePath: filePath, song: { filePath: target, fileName: 'short.flac' } }
      ])
      expect(renameTrackCaches).toHaveBeenCalledWith(null, [
        expect.objectContaining({ fromPath: filePath })
      ])
      expect(await readFile(path.join(dir, 'short.flac'), 'utf8')).toBe(content)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
)

it('keeps a completed disk rename and publishes the new song when its cache update fails', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frkb-rename-cache-'))
  try {
    const fileName = 'old.wav'
    const filePath = path.join(dir, fileName)
    // A mono 8 kHz PCM WAV containing one silent sample.
    const wav = Buffer.from(
      '524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000',
      'hex'
    )
    await writeFile(filePath, wav)
    const { items } = await previewPlaylistBatchRename(
      [{ order: 0, fileName, filePath }],
      [{ id: 'name', type: 'text', value: 'new' }]
    )
    vi.mocked(renameTrackCaches).mockRejectedValueOnce(new Error('cache unavailable'))
    const result = await executePlaylistBatchRename({
      taskId: 'cache-failure',
      items: [{ ...items[0], selected: true }]
    })
    expect(result.summary).toMatchObject({ success: 1, failed: 0 })
    expect(result.items[0].status).toBe('library_update_incomplete')
    const target = path.join(dir, 'new.wav')
    expect(result.updates[0]).toMatchObject({ oldFilePath: filePath, song: { filePath: target } })
    expect(renameCuratedSyncFiles).toHaveBeenCalledWith([{ fromPath: filePath, toPath: target }])
    expect(await readFile(target)).toEqual(wav)
    await expect(readFile(filePath)).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it.each([false, true])(
  'preserves both tracks when the second swap fails (occupied original: %s)',
  async (occupied) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'frkb-rename-swap-'))
    const first = path.join(dir, 'a.flac')
    const second = path.join(dir, 'b.flac')
    const fileRename = vi.spyOn(fileMoves, 'moveFileWithoutOverwrite')
    try {
      await writeFile(first, 'first recording')
      await writeFile(second, 'second recording')
      const tracks = [first, second].map((filePath, order) => ({
        filePath,
        order,
        fileName: path.basename(filePath),
        title: order === 0 ? 'b' : 'a'
      }))
      const { items } = await previewPlaylistBatchRename(tracks, [
        { id: 'title', type: 'token', token: 'title' }
      ])
      let injected = false
      fileRename.mockImplementation(async (from, to, stat) => {
        if (!injected && to === first) {
          injected = true
          if (occupied) await writeFile(first, 'new occupant')
          throw Object.assign(new Error('injected failure'), { code: 'EBUSY' })
        }
        await moveFile(from, to, stat)
      })
      const result = await executePlaylistBatchRename({
        taskId: 'swap',
        items: items.map((i) => ({ ...i, selected: true }))
      })
      expect(result.summary).toMatchObject({ success: 0, failed: 2 })
      expect(result.updates).toEqual([])
      expect(result.items.map((i) => i.status)).toEqual(['failed', 'file_in_use'])
      expect(await readFile(second, 'utf8')).toBe('second recording')
      if (occupied) {
        expect(await readFile(first, 'utf8')).toBe('new occupant')
        expect(await readFile(result.items[0].recoveryFilePath!, 'utf8')).toBe('first recording')
      } else {
        expect(await readFile(first, 'utf8')).toBe('first recording')
        expect((await readdir(dir)).sort()).toEqual(['a.flac', 'b.flac'])
      }
    } finally {
      fileRename.mockRestore()
      await rm(dir, { recursive: true, force: true })
    }
  }
)

it('preserves both pending analysis jobs across a successful filename swap', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frkb-rename-jobs-'))
  const a = path.join(dir, 'a.wav')
  const b = path.join(dir, 'b.wav')
  const jobs = new Map([
    [a, 'first'],
    [b, 'second']
  ])
  vi.mocked(remapKeyAnalysisTrackedPath).mockImplementation((from, to) => {
    const job = jobs.get(from)
    jobs.delete(from)
    if (job && !jobs.has(to)) jobs.set(to, job)
  })
  try {
    const tracks = [a, b].map((filePath, order) => ({
      filePath,
      order,
      fileName: path.basename(filePath),
      title: order ? 'a' : 'b'
    }))
    for (const track of tracks) await writeFile(track.filePath, 'test fixture')
    const { items } = await previewPlaylistBatchRename(tracks, [
      { id: 'title', type: 'token', token: 'title' }
    ])
    expect(items.map((item) => item.requiresRenameId)).toEqual([items[1].id, items[0].id])
    const result = await executePlaylistBatchRename({
      taskId: 'swap-jobs',
      items: items.map((item) => ({ ...item, selected: true }))
    })
    expect(result.summary.success).toBe(2)
    expect(jobs).toEqual(
      new Map([
        [a, 'second'],
        [b, 'first']
      ])
    )
  } finally {
    vi.mocked(remapKeyAnalysisTrackedPath).mockReset()
    await rm(dir, { recursive: true, force: true })
  }
})

it('preserves a new occupant that appears just before committing the rename', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frkb-rename-collision-'))
  const source = path.join(dir, 'old.wav')
  const target = path.join(dir, 'new.wav')
  const fileRename = vi.spyOn(fileMoves, 'moveFileWithoutOverwrite')
  try {
    await writeFile(source, 'original audio')
    const { items } = await previewPlaylistBatchRename(
      [{ order: 0, fileName: 'old.wav', filePath: source }],
      [{ id: 'name', type: 'text', value: 'new' }]
    )
    fileRename.mockImplementation(async (from, to, stat) => {
      if (to === target) await writeFile(target, 'new occupant')
      await moveFile(from, to, stat)
    })
    const result = await executePlaylistBatchRename({
      taskId: 'late-collision',
      items: [{ ...items[0], selected: true }]
    })
    expect(result.items[0]).toMatchObject({ status: 'target_exists' })
    expect(result.updates).toEqual([])
    expect(await readFile(source, 'utf8')).toBe('original audio')
    expect(await readFile(target, 'utf8')).toBe('new occupant')
    expect((await readdir(dir)).sort()).toEqual(['new.wav', 'old.wav'])
  } finally {
    fileRename.mockRestore()
    await rm(dir, { recursive: true, force: true })
  }
})

it('rejects a stale preview after an audio file was replaced under the same name', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frkb-rename-replaced-'))
  const source = path.join(dir, 'old.wav')
  const archived = path.join(dir, 'original.wav')
  try {
    await writeFile(source, 'original')
    const { items } = await previewPlaylistBatchRename(
      [{ order: 0, fileName: 'old.wav', filePath: source }],
      [{ id: 'name', type: 'text', value: 'new' }]
    )
    await rename(source, archived)
    await writeFile(source, 'replaced')
    const result = await executePlaylistBatchRename({
      taskId: 'stale-preview',
      items: [{ ...items[0], selected: true }]
    })
    expect(result.items[0]).toMatchObject({ status: 'source_changed' })
    expect(await readFile(source, 'utf8')).toBe('replaced')
    expect(await readFile(archived, 'utf8')).toBe('original')
    expect((await readdir(dir)).sort()).toEqual(['old.wav', 'original.wav'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('restores staged files when a swap is cancelled before committing', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frkb-rename-cancel-'))
  const a = path.join(dir, 'a.wav')
  const b = path.join(dir, 'b.wav')
  const fileRename = vi.spyOn(fileMoves, 'moveFileWithoutOverwrite')
  try {
    await Promise.all([writeFile(a, 'first'), writeFile(b, 'second')])
    const { items } = await previewPlaylistBatchRename(
      [a, b].map((filePath, order) => ({
        order,
        filePath,
        fileName: path.basename(filePath),
        title: order === 0 ? 'b' : 'a'
      })),
      [{ id: 'name', type: 'token', token: 'title' }]
    )
    fileRename.mockImplementationOnce(async (from, to, stat) => {
      await moveFile(from, to, stat)
      expect(cancelPlaylistBatchRename('cancel-before-commit')).toBe(true)
    })
    const result = await executePlaylistBatchRename({
      taskId: 'cancel-before-commit',
      items: items.map((item) => ({ ...item, selected: true }))
    })
    expect(result.summary).toMatchObject({ success: 0, cancelled: 2, failed: 0 })
    expect(result.updates).toEqual([])
    expect(await readFile(a, 'utf8')).toBe('first')
    expect(await readFile(b, 'utf8')).toBe('second')
    expect((await readdir(dir)).sort()).toEqual(['a.wav', 'b.wav'])
    expect(cancelPlaylistBatchRename('cancel-before-commit')).toBe(false)
  } finally {
    fileRename.mockRestore()
    await rm(dir, { recursive: true, force: true })
  }
})
