import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { writeSetFolderPlaylists } from './setFolderPlaylists'

describe('writeSetFolderPlaylists', () => {
  let folderPath: string

  beforeEach(async () => {
    folderPath = await mkdtemp(path.join(tmpdir(), 'frkb-set-m3u8-'))
  })

  afterEach(async () => {
    await rm(folderPath, { recursive: true, force: true })
  })

  it('writes the final filenames in SET order as UTF-8 relative entries', async () => {
    const files = ['#夜曲 (2).flac', '01 Áudio.mp3', '#夜曲 (2).flac']
    await writeSetFolderPlaylists(
      folderPath,
      files.map((name) => path.join(folderPath, name))
    )

    expect(await readFile(path.join(folderPath, 'SET.m3u8'), 'utf8')).toBe(
      '#EXTM3U\n./#夜曲 (2).flac\n./01 Áudio.mp3\n./#夜曲 (2).flac\n'
    )
  })

  it('also writes a WPL with relative paths, retaining order and escaping ampersands', async () => {
    const files = ['尾&曲.wav', '02 song.mp3', '尾&曲.wav']
    await writeSetFolderPlaylists(
      folderPath,
      files.map((name) => path.join(folderPath, name))
    )

    const wpl = await readFile(path.join(folderPath, 'SET.wpl'), 'utf8')
    expect(wpl.startsWith('\uFEFF<?wpl version="1.0"?>')).toBe(true)
    expect(wpl).toContain('<meta name="ItemCount" content="3" />')
    expect(Array.from(wpl.matchAll(/<media src="([^"]+)" \/>/g), (match) => match[1])).toEqual([
      '.\\尾&amp;曲.wav',
      '.\\02 song.mp3',
      '.\\尾&amp;曲.wav'
    ])
  })

  it('keeps the same available stem for both formats without replacing an existing WPL', async () => {
    await writeFile(path.join(folderPath, 'SET.wpl'), 'existing')
    await writeSetFolderPlaylists(folderPath, [path.join(folderPath, '夜曲.mp3')])

    expect((await readdir(folderPath)).sort()).toEqual(['SET (2).m3u8', 'SET (2).wpl', 'SET.wpl'])
    expect(await readFile(path.join(folderPath, 'SET.wpl'), 'utf8')).toBe('existing')
  })

  it('keeps existing playlists and gives concurrent exports unique filenames', async () => {
    const existingPath = path.join(folderPath, 'SET.m3u8')
    await writeFile(existingPath, 'existing')
    await Promise.all([
      writeSetFolderPlaylists(folderPath, [path.join(folderPath, 'a.mp3')]),
      writeSetFolderPlaylists(folderPath, [path.join(folderPath, 'b.mp3')])
    ])

    expect(await readFile(existingPath, 'utf8')).toBe('existing')
    expect(
      (
        await Promise.all(
          ['SET (2).m3u8', 'SET (3).m3u8'].map((name) =>
            readFile(path.join(folderPath, name), 'utf8')
          )
        )
      ).sort()
    ).toEqual(['#EXTM3U\n./a.mp3\n', '#EXTM3U\n./b.mp3\n'])
    expect((await readdir(folderPath)).every((fileName) => fileName.endsWith('.m3u8'))).toBe(true)
  })

  it('leaves no playlist when a name would break its line format', async () => {
    await expect(
      writeSetFolderPlaylists(folderPath, [path.join(folderPath, 'a\nb.mp3')])
    ).rejects.toThrow('Invalid M3U8 entry filename')
    expect(await readdir(folderPath)).toEqual([])
  })
})
