import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { readTrackMetadata, updateTrackMetadata } from './metadataEditor'
import { autoFillTrackMetadata } from './metadataAutoFill'

const executable = path.resolve(
  'vendor/ffmpeg',
  process.platform + '-' + process.arch,
  process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
)
vi.mock('../ffmpeg', () => ({
  resolveBundledFfmpegPath: () => executable,
  ensureExecutableOnMac: vi.fn()
}))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../window/mainWindow', () => ({ default: { instance: null } }))
vi.mock('../store', () => ({ default: { settingConfig: {} } }))
vi.mock('../libraryCacheDb', () => ({}))
vi.mock('./cacheMaintenance', () => ({
  updateSongCacheEntry: vi.fn(),
  purgeCoverCacheForTrack: vi.fn(),
  findSongListRoot: vi.fn()
}))
vi.mock('./acoustId', () => ({ getAcoustIdKeyStatus: () => ({ hasEffectiveKey: false }) }))
vi.mock('./musicBrainz', () => ({
  searchMusicBrainz: () => [
    { recordingId: 'id', title: 'Track (Radio Edit)', durationSeconds: 200 }
  ],
  fetchMusicBrainzSuggestion: () => ({
    suggestion: { title: 'Track (Radio Edit)', genre: 'House' }
  })
}))
vi.mock('./covers', () => ({}))
vi.mock('../setListDb', () => ({}))
vi.mock('../curatedLibrarySync/identityDb', () => ({}))
vi.mock('./trackVersions', () => ({}))
vi.mock('./childProcessRegistry', () => ({ registerChildProcess: vi.fn() }))

it.skipIf(!existsSync(executable))(
  'holds a conflict, continues the batch and preserves unselected tags during a reviewed write',
  async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'frkb-review-'))
    try {
      const files = ['Track (Extended Mix)', 'Track (Radio Edit)'].map((title, index) => {
        const file = path.join(dir, index + '.flac')
        execFileSync(
          executable,
          [
            '-v',
            'error',
            '-f',
            'lavfi',
            '-i',
            'anullsrc',
            '-t',
            '0.3',
            '-metadata',
            'title=' + title,
            '-metadata',
            'artist=DJ',
            '-metadata',
            'track=3/12',
            '-metadata',
            'composer=Original composer',
            file
          ],
          { windowsHide: true }
        )
        return file
      })
      const report = await autoFillTrackMetadata({ filePaths: files })
      expect(report.items.map((item) => item.status)).toEqual(['review', 'applied'])
      const review = report.items[0].review!
      expect((await readTrackMetadata(files[0]))?.genre).toBeUndefined()
      await updateTrackMetadata({
        filePath: files[0],
        patchRevision: review.revision,
        genre: 'House',
        trackNo: 4
      })
      expect(await readTrackMetadata(files[0])).toMatchObject({
        genre: 'House',
        title: 'Track (Extended Mix)',
        artist: 'DJ',
        composer: 'Original composer',
        trackNo: 4,
        trackTotal: 12
      })
      const before = await stat(files[0])
      await expect(
        updateTrackMetadata({ filePath: files[0], patchRevision: review.revision, title: 'stale' })
      ).rejects.toThrow('METADATA_FILE_CHANGED')
      expect((await stat(files[0])).mtimeMs).toBe(before.mtimeMs)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
)
