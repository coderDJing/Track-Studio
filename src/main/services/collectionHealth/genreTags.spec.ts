import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { parseFile } from 'music-metadata'
import { File, Picture } from 'node-taglib-sharp'
import type { LibraryTrack } from './libraryTracks'
import { buildAlbumTagsResult, buildGenreTagsResult } from './fastChecks'
import { writeReviewedGenre } from './writeReviewedGenre'

vi.mock('./store', () => ({ ignoreKey: vi.fn() }))
const track = (genre: string, index: number): LibraryTrack => ({
  listRoot: 'list',
  filePath: index + '.flac',
  absFilePath: index + '.flac',
  fileName: String(index),
  title: '',
  artist: '',
  album: '',
  genre,
  duration: '',
  bitrate: null,
  size: 0,
  mtimeMs: 0,
  songListName: '',
  songListPath: '',
  songListUuid: ''
})

it('groups spelling variants, retaining their roster and leaving distinct styles alone', () => {
  const values = [
    'Hip-Hop',
    'Hip Hop',
    'HipHop',
    'Hip-Hop',
    'ＨＩＰＨＯＰ',
    'House',
    'Tech House',
    '',
    'R&B',
    'RB',
    'Pop/Rock',
    'PopRock'
  ]
  const result = buildGenreTagsResult(values.map(track))
  expect(result.hitCount).toBe(1)
  const [group] = result.genreGroups!
  expect(group.trackCount).toBe(5)
  expect(group.variants[0].genre).toBe('Hip-Hop')
  expect(group.variants[0].tracks.map((t) => t.fileName)).toEqual(['0', '3'])
  expect(group.trackCount - group.variants[0].tracks.length).toBe(3)
})

it('keeps distinct exact spellings when album tags only vary in boundary whitespace', () => {
  const values = ['Album', ' Album', 'Album ', 'Album']
  const result = buildAlbumTagsResult(
    values.map((album, index) => ({ ...track('', index), album })),
    new Set()
  )
  const [group] = result.albumGroups
  expect(group.displayName).toBe('Album')
  expect(group.variants.map((v) => [v.album, v.count])).toEqual(
    expect.arrayContaining([
      ['Album', 2],
      [' Album', 1],
      ['Album ', 1]
    ])
  )
})

it('reports album name variants without flagging compilations for different track artists', () => {
  const tracks = [
    { ...track('', 0), album: 'Trance Collection', artist: 'First Artist' },
    { ...track('', 1), album: 'Trance Collection', artist: 'Second Artist' },
    { ...track('', 2), album: 'Summer Mix', artist: 'First Artist' },
    { ...track('', 3), album: 'summer mix', artist: 'Second Artist' }
  ]

  const result = buildAlbumTagsResult(tracks, new Set())

  expect(result.hitCount).toBe(1)
  expect(result.albumGroups[0].groupKey).toBe('summer mix')
  expect(result.albumGroups[0].variants.map((variant) => variant.album)).toEqual(
    expect.arrayContaining(['Summer Mix', 'summer mix'])
  )
})

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})
const ffmpeg =
  process.platform === 'win32'
    ? path.resolve('vendor/ffmpeg/win32-x64/ffmpeg.exe')
    : ['darwin', 'darwin-universal', 'darwin-' + process.arch]
        .map((p) => path.resolve('vendor/ffmpeg', p, 'ffmpeg'))
        .find((p) => existsSync(p))

describe('writing reviewed genres to local audio', () => {
  async function fixture(extension: string) {
    if (!ffmpeg) throw new Error('Bundled ffmpeg missing')
    const dir = await mkdtemp(path.join(tmpdir(), 'frkb-genre-test-'))
    dirs.push(dir)
    const file = path.join(dir, 'artist.' + extension)
    execFileSync(ffmpeg, [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=duration=0.4',
      '-metadata',
      'genre=Hip-Hop',
      '-metadata',
      'title=Original title',
      '-metadata',
      'comment=DJ note',
      ...(extension === 'aiff' ? ['-write_id3v2', '1'] : []),
      file
    ])
    return { dir, file }
  }
  const pcm = (file: string) =>
    execFileSync(ffmpeg!, ['-v', 'error', '-i', file, '-map', '0:a:0', '-f', 's16le', '-'])

  it.each(['flac', 'mp3', 'm4a', 'wav', 'aiff'])(
    'preserves audio and unrelated tags in %s',
    async (ext) => {
      const { dir, file } = await fixture(ext)
      const before = await parseFile(file)
      const audio = pcm(file)
      await writeReviewedGenre(dir, file, 'Hip-Hop', 'Hip Hop', () => true)
      const after = await parseFile(file)
      expect(after.common.genre).toEqual(['Hip Hop'])
      expect(after.common.title).toBe(before.common.title)
      expect(after.common.comment).toEqual(before.common.comment)
      expect(pcm(file).equals(audio)).toBe(true)
    }
  )
  it('preserves additional genres and skips stale or cancelled edits', async () => {
    const { dir, file } = await fixture('flac')
    const cover = path.join(dir, 'front.png')
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWfkAAAAASUVORK5CYII=',
      'base64'
    )
    await writeFile(cover, png)
    const tag = File.createFromPath(file)
    try {
      tag.tag.pictures = [Picture.fromPath(cover)]
      tag.tag.genres = ['Hip-Hop', 'Soul']
      tag.save()
    } finally {
      tag.dispose()
    }
    const before = await readFile(file)
    await expect(writeReviewedGenre(dir, file, 'House', 'HipHop', () => true)).rejects.toThrow(
      'REVIEW_CHANGED'
    )
    await expect(writeReviewedGenre(dir, file, 'Hip-Hop', 'HipHop', () => false)).rejects.toThrow(
      'REVIEW_CHANGED'
    )
    expect((await readFile(file)).equals(before)).toBe(true)
    await writeReviewedGenre(dir, file, 'Hip-Hop', 'HipHop', () => true)
    const after = await parseFile(file)
    expect(after.common.genre).toEqual(['HipHop', 'Soul'])
    expect(Buffer.from(after.common.picture![0].data)).toEqual(png)
  })
})
