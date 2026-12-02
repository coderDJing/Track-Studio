import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { EXTERNAL_PLAYLIST_UUID } from '../../shared/externalPlayback'
import { coverWave } from '../../../tests/icloudCoverFixture'
import { scanSongList } from './scanSongs'

vi.mock('../libraryCacheDb', () => ({}))
vi.mock('../recordingLibraryService', () => ({ isInRecordingLibraryAbsPath: () => false }))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))

it('reads a named WAV without enumerating audio-named directories or touching its neighbours', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-audition-'))
  const wav = coverWave()
  try {
    const file = path.join(dir, '试听.wav')
    const sibling = path.join(dir, '.other-session.tmp.wav')
    const folder = path.join(dir, 'folder.wav')
    await fs.mkdir(folder)
    await Promise.all(
      [file, sibling, path.join(folder, 'nested.wav')].map((p) => fs.writeFile(p, wav))
    )
    const result = await scanSongList(
      [folder, path.join(dir, 'gone.wav'), file],
      ['.wav'],
      EXTERNAL_PLAYLIST_UUID
    )
    expect(result.scanData.map((song) => song.filePath)).toEqual([file])
    expect(result.scanData[0].duration).toBe('00:02')
    expect((await fs.readFile(sibling)).equals(wav)).toBe(true)
    expect((await fs.readFile(file)).equals(wav)).toBe(true)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})
