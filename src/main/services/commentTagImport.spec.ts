// Run: pnpm exec vitest run src/main/services/commentTagImport.spec.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { closeLibraryDb, initLibraryDb } from '../libraryDb'
import store from '../store'
import { extractCommentTags, countCommentTags } from '../../shared/commentTags'
import {
  applyCommentTags,
  previewCommentTags,
  playerTagSelection,
  playerTagView
} from './playerTags'
import { readTrackSongInfo } from './metadataEditor'
import { scanSongList } from './scanSongs'
import { upsertSongCacheEntry } from '../libraryCacheDb/songCache'
import { getSongListFieldDisplayValue } from '../../renderer/src/utils/songListFieldDisplay'
import { needsMetadataRetry } from './songMetadataRetry'

// Scan workers read SQLite directly. Use the same queries in this in-process test.
vi.mock('./songCacheReadWorker', async () => {
  const { readSongCacheRows, readSongCacheTrackFieldRows } =
    await import('../libraryCacheDb/songCacheRead')
  return {
    readSongCacheOffMainThread: readSongCacheRows,
    readSongCacheTrackFieldsOffMainThread: readSongCacheTrackFieldRows
  }
})
vi.mock('./cacheMaintenance', () => ({}))
vi.mock('./covers', () => ({}))
vi.mock('./rekordboxDesktopLibrary/helper', () => ({}))
vi.mock('./rekordboxDesktopLibrary/detect', () => ({}))
vi.mock('../window/mainWindow', () => ({ default: { instance: null } }))

function chunk(name: string, data: Buffer) {
  const header = Buffer.alloc(8)
  header.write(name)
  header.writeUInt32LE(data.length, 4)
  return Buffer.concat([header, data, Buffer.alloc(data.length % 2)])
}
function wav(comment: string) {
  const format = Buffer.alloc(16)
  format.writeUInt16LE(1, 0)
  format.writeUInt16LE(1, 2)
  format.writeUInt32LE(8000, 4)
  format.writeUInt32LE(16000, 8)
  format.writeUInt16LE(2, 12)
  format.writeUInt16LE(16, 14)
  return chunk(
    'RIFF',
    Buffer.concat([
      Buffer.from('WAVE'),
      chunk('fmt ', format),
      chunk(
        'LIST',
        Buffer.concat([Buffer.from('INFO'), chunk('ICMT', Buffer.from(comment + '\0'))])
      ),
      chunk('data', Buffer.alloc(1600))
    ])
  )
}
describe('comment tag import', () => {
  let dir: string
  const original = store.databaseDir
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-comment-tags-'))
    await fs.mkdir(path.join(dir, 'library'))
    store.databaseDir = dir
    initLibraryDb(dir)
  })
  afterEach(async () => {
    closeLibraryDb()
    store.databaseDir = original
    await fs.rm(dir, { recursive: true, force: true })
  })
  it('shows file comments on playlist scan and rereads legacy rows without assigning tags', async () => {
    const list = path.join(dir, 'library', 'FilterLibrary', 'Comments')
    await fs.mkdir(list, { recursive: true })
    const file = path.join(list, 'track.wav')
    const note = 'Mix after 32 beats #Warmup'
    await fs.writeFile(file, wav(note))
    const scan = () => scanSongList(list, ['.wav'], 'test-list', { enablePostScanTasks: false })
    const result = await scan()
    const song = result.scanData[0]
    expect(song.comment).toBe(note)
    const options = { keyDisplayStyle: 'Classic', isDesktopRekordboxSong: false } as const
    expect(getSongListFieldDisplayValue(song, 'comment', options)).toBe(note)
    expect((await playerTagSelection([file])).tracks[0].selected).toEqual([])

    const legacy = { ...song }
    delete legacy.comment
    const stat = await fs.stat(file)
    expect(
      await upsertSongCacheEntry(list, file, {
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        info: legacy
      })
    ).toBe(true)
    const refreshed = await scan()
    expect(refreshed.scanData[0].comment).toBe(note)
    const cached = await scan()
    expect(cached.perf.cacheHits).toBe(1)
    expect(cached.scanData[0].comment).toBe(note)
    expect((await playerTagSelection([file])).tracks[0].selected).toEqual([])
  })
  it('recognizes Chinese and adjacent hashtags without importing URL fragments or musical keys', () => {
    expect(
      extractCommentTags('C#minor，＃暖场#女声 #peak-time #暖场 https://dj.example/#skip')
    ).toEqual(['暖场', '女声', 'peak-time'])
  })
  it('reads file comments, maps aliases, preserves the source and imports idempotently', async () => {
    const a = path.join(dir, 'a.wav'),
      b = path.join(dir, 'b.wav')
    const content = wav('#Warmup #Vocals #Warmup')
    await fs.writeFile(a, content)
    await fs.writeFile(b, wav('#Intro'))
    const preview = await previewCommentTags([a, a, b, path.join(dir, 'missing.wav')])
    expect(preview.unreadable).toEqual([path.join(dir, 'missing.wav')])
    expect(Object.fromEntries(countCommentTags(preview.tracks))).toEqual({
      Warmup: 1,
      Vocals: 1,
      Intro: 1
    })
    const map = [
      { term: 'Warmup', tagId: 'warmup' },
      { term: 'Intro', tagId: 'warmup' },
      { term: 'Vocals', tagId: null }
    ]
    await applyCommentTags(preview.tracks, map)
    await applyCommentTags(preview.tracks, map)
    const view = await playerTagSelection([a, b])
    const vocals = view.tags.filter((tag) => tag.name === 'Vocals')
    expect(vocals).toHaveLength(1)
    expect(view.tracks.map((t) => t.selected)).toEqual([['warmup', vocals[0].id], ['warmup']])
    expect(await fs.readFile(a)).toEqual(content)
    const song = await readTrackSongInfo(a)
    expect(song?.comment).toBe('#Warmup #Vocals #Warmup')
    expect(needsMetadataRetry({ ...song!, comment: undefined })).toBe(true)
    expect(needsMetadataRetry({ ...song!, comment: '' })).toBe(false)
  })
  it('rejects a changed file before creating or assigning any tags', async () => {
    const a = path.join(dir, 'a.wav'),
      b = path.join(dir, 'b.wav')
    await fs.writeFile(a, wav('#Manual'))
    await fs.writeFile(b, wav('#Manual #Other'))
    const preview = await previewCommentTags([a, b])
    await fs.writeFile(b, wav('no tags now'))
    await expect(
      applyCommentTags(preview.tracks, [{ term: 'Manual', tagId: null }])
    ).rejects.toThrow()
    expect((await playerTagView()).tags.some((tag) => tag.name === 'Manual')).toBe(false)
    expect((await playerTagSelection([a])).tracks[0].selected).toEqual([])
  })
})
