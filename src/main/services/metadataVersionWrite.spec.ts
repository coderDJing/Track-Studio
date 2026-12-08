import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import fsExtra from 'fs-extra'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { parseFilenameTags } from '../../shared/filenameTags'
import {
  readFilenameTagPreview,
  readTrackMetadata,
  readTrackMetadataForEdit,
  updateTrackMetadata
} from './metadataEditor'
import { updateSongCacheEntry } from './cacheMaintenance'
import { autoFillTrackMetadata } from './metadataAutoFill'
import { replaceMixtapeFilePath } from '../mixtapeDb'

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
  searchMusicBrainz: () => [{ recordingId: 'id', title: 'Track (Radio Edit)', artist: 'DJ' }],
  fetchMusicBrainzSuggestion: () => ({
    suggestion: { title: 'Track (Radio Edit)', artist: 'DJ', genre: 'House' }
  }),
  cancelMusicBrainzRequests: () => undefined
}))
vi.mock('./discogs', () => ({
  searchDiscogs: () => [],
  fetchDiscogsSuggestion: () => ({ suggestion: {} }),
  cancelDiscogsRequests: () => undefined,
  getDiscogsTokenStatus: () => ({ hasToken: false })
}))
vi.mock('./covers', () => ({}))
vi.mock('../mixtapeDb', () => ({ replaceMixtapeFilePath: vi.fn() }))
vi.mock('../setListDb', () => ({ updateSetItemFilePathReferences: vi.fn() }))
vi.mock('../curatedLibrarySync/identityDb', () => ({ notifyCuratedFilePathChanged: vi.fn() }))
vi.mock('./trackVersions', () => ({ remapTrackVersionFile: vi.fn() }))
vi.mock('./childProcessRegistry', () => ({ registerChildProcess: vi.fn() }))

const ffmpeg = (args: string[]) =>
  execFileSync(executable, ['-v', 'error', ...args], { windowsHide: true })

it.skipIf(!existsSync(executable))(
  'does not unlink a source that changed during a rename write',
  async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'frkb-rename-conflict-'))
    try {
      const filePath = path.join(dir, 'source.flac')
      const renamedPath = path.join(dir, 'renamed.flac')
      ffmpeg(['-f', 'lavfi', '-i', 'anullsrc', '-t', '0.2', filePath])
      const editRevision = (await readTrackMetadataForEdit(filePath))!.editRevision!
      const copyFile = fsExtra.copyFile.bind(fsExtra)
      const copy = vi
        .spyOn(fsExtra, 'copyFile')
        .mockImplementationOnce(async (source, target, mode) => {
          await copyFile(source, target, mode)
          await writeFile(filePath, 'file changed after copy')
        })
      try {
        await expect(
          updateTrackMetadata({ filePath, editRevision, newBaseName: 'renamed', title: 'Draft' })
        ).rejects.toThrow('METADATA_FILE_CHANGED')
      } finally {
        copy.mockRestore()
      }
      expect(await readFile(filePath, 'utf8')).toBe('file changed after copy')
      await expect(stat(renamedPath)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
)

it.skipIf(!existsSync(executable))(
  'checks the staged album and the live review before replacing the source',
  async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'frkb-reviewed-album-'))
    try {
      const filePath = path.join(dir, 'song.flac')
      ffmpeg([
        '-f',
        'lavfi',
        '-i',
        'sine=duration=0.2',
        '-metadata',
        'album= Mix ',
        '-metadata',
        'USER_CATALOG=keep this',
        filePath
      ])
      const before = await readFile(filePath)
      const detail = (await readTrackMetadataForEdit(filePath))!
      expect(detail.album).toBe(' Mix ')
      const payload = { filePath, album: 'Mix', editRevision: detail.editRevision }
      const expired = vi.fn(() => {
        throw new Error('REVIEW_CHANGED')
      })
      const syncLibrary = vi.fn(async () => false)
      const verifyStaged = vi.fn()
      await expect(
        updateTrackMetadata(payload, {
          assertCurrent: expired,
          verifyStaged,
          syncLibrary
        })
      ).rejects.toThrow('REVIEW_CHANGED')
      expect(verifyStaged).toHaveBeenCalledWith(expect.objectContaining({ album: 'Mix' }))
      expect(syncLibrary).not.toHaveBeenCalled()
      expect(await readFile(filePath)).toEqual(before)
      const result = await updateTrackMetadata(payload, {
        assertCurrent: vi.fn(),
        verifyStaged,
        syncLibrary
      })
      expect(result.libraryUpdateFailed).toBe(true)
      const { parseFile } = await import('music-metadata')
      const parsed = await parseFile(filePath)
      expect(parsed.common.album).toBe('Mix')
      expect(Object.values(parsed.native).flat()).toContainEqual(
        expect.objectContaining({ id: 'USER_CATALOG', value: 'keep this' })
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
)

it.skipIf(!existsSync(executable))(
  'clears only the edited tags and preserves cover-independent DJ metadata',
  async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'frkb-manual-edit-'))
    try {
      const filePath = path.join(dir, 'tagged.flac')
      ffmpeg([
        '-f',
        'lavfi',
        '-i',
        'anullsrc',
        '-t',
        '0.2',
        '-metadata',
        'artist=Remove this',
        '-metadata',
        'track=3/12',
        '-metadata',
        'disc=1/2',
        '-metadata',
        'BPM=124',
        '-metadata',
        'INITIALKEY=Am',
        '-metadata',
        'USER_CATALOG=Keep this',
        filePath
      ])
      const revision = (await readTrackMetadataForEdit(filePath))!.editRevision!
      const result = await updateTrackMetadata({
        filePath,
        editRevision: revision,
        title: 'Edited',
        artist: '',
        trackNo: null,
        trackTotal: null,
        discNo: 1,
        discTotal: null
      })
      expect(result.detail).toMatchObject({ title: 'Edited', discNo: 1 })
      expect(result.detail.artist).toBeUndefined()
      expect(result.detail.trackNo).toBeUndefined()
      expect(result.detail.trackTotal).toBeUndefined()
      expect(result.detail.discTotal).toBeUndefined()
      const { parseFile } = await import('music-metadata')
      const parsed = await parseFile(filePath)
      const raw = Object.fromEntries(
        Object.values(parsed.native)
          .flat()
          .map(({ id, value }) => [id.toLowerCase(), value])
      )
      expect(raw).toMatchObject({ bpm: '124', initialkey: 'Am', user_catalog: 'Keep this' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
)

it.skipIf(!existsSync(executable))(
  'adds and removes FLAC artwork without replacing the original tags',
  async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'frkb-cover-tags-'))
    try {
      const filePath = path.join(dir, 'tagged.flac')
      const coverPath = path.join(dir, 'cover.png')
      ffmpeg([
        '-f',
        'lavfi',
        '-i',
        'anullsrc',
        '-t',
        '0.2',
        '-metadata',
        'title=  Keep spacing  ',
        '-metadata',
        'BPM=124',
        '-metadata',
        'INITIALKEY=Am',
        '-metadata',
        'USER_CATALOG=Keep this',
        filePath
      ])
      ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=32x32', '-frames:v', '1', '-c:v', 'png', coverPath])
      const dataUrl = 'data:image/png;base64,' + (await readFile(coverPath)).toString('base64')
      const editRevision = async () => (await readTrackMetadataForEdit(filePath))!.editRevision!
      const { parseFile } = await import('music-metadata')
      const assertTags = async () => {
        const parsed = await parseFile(filePath)
        const raw = Object.fromEntries(
          Object.values(parsed.native)
            .flat()
            .map(({ id, value }) => [id.toLowerCase(), value])
        )
        expect(raw).toMatchObject({
          title: '  Keep spacing  ',
          bpm: '124',
          initialkey: 'Am',
          user_catalog: 'Keep this'
        })
      }
      const withArtwork = await updateTrackMetadata({
        filePath,
        editRevision: await editRevision(),
        coverDataUrl: dataUrl
      })
      expect(withArtwork.detail).toMatchObject({ coverCount: 1, cover: { dataUrl } })
      await assertTags()
      const withoutArtwork = await updateTrackMetadata({
        filePath,
        editRevision: await editRevision(),
        dropCover: true
      })
      expect(withoutArtwork.detail).toMatchObject({ coverCount: 0, cover: null })
      await assertTags()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
)

it.skipIf(!existsSync(executable))(
  'keeps video playable while adding and removing a separate cover',
  async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'frkb-video-tags-'))
    try {
      const filePath = path.join(dir, 'audio-video.mp4')
      const coverPath = path.join(dir, 'cover.png')
      ffmpeg([
        '-f',
        'lavfi',
        '-i',
        'color=blue:s=64x64:r=10',
        '-f',
        'lavfi',
        '-i',
        'anullsrc',
        '-t',
        '0.3',
        '-c:v',
        'mpeg4',
        '-c:a',
        'aac',
        filePath
      ])
      ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=32x32', '-frames:v', '1', '-c:v', 'png', coverPath])
      const cover = 'data:image/png;base64,' + (await readFile(coverPath)).toString('base64')
      const withCover = await updateTrackMetadata({
        filePath,
        editRevision: (await readTrackMetadataForEdit(filePath))!.editRevision!,
        coverDataUrl: cover
      })
      expect(withCover.detail.cover?.dataUrl).toMatch(/^data:image\/png;base64,/)
      ffmpeg(['-i', filePath, '-map', '0:V:0', '-frames:v', '1', '-f', 'null', '-'])
      const withoutCover = await updateTrackMetadata({
        filePath,
        editRevision: (await readTrackMetadataForEdit(filePath))!.editRevision!,
        dropCover: true
      })
      expect(withoutCover.detail.cover).toBeNull()
      ffmpeg(['-i', filePath, '-map', '0:V:0', '-frames:v', '1', '-f', 'null', '-'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
)

it.skipIf(!existsSync(executable))(
  'rejects a stale edit and preserves bytes on an up-to-date rename',
  async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'frkb-edit-revision-'))
    try {
      const filePath = path.join(dir, 'source.flac')
      const renamedPath = path.join(dir, 'renamed.flac')
      const generate = (title: string) =>
        ffmpeg([
          '-y',
          '-f',
          'lavfi',
          '-i',
          'anullsrc',
          '-t',
          '0.2',
          '-metadata',
          `title=${title}`,
          filePath
        ])
      generate('Original')
      const stale = (await readTrackMetadataForEdit(filePath))!.editRevision!
      generate('External change')
      await expect(
        updateTrackMetadata({ filePath, editRevision: stale, newBaseName: 'renamed' })
      ).rejects.toThrow('METADATA_FILE_CHANGED')
      const expectedBytes = await readFile(filePath)
      const result = await updateTrackMetadata({
        filePath,
        editRevision: (await readTrackMetadataForEdit(filePath))!.editRevision!,
        newBaseName: 'renamed'
      })
      expect(result).toMatchObject({
        renamedFrom: filePath,
        detail: { filePath: renamedPath, title: 'External change' }
      })
      expect(replaceMixtapeFilePath).toHaveBeenCalledWith(filePath, renamedPath)
      expect(await readFile(renamedPath)).toEqual(expectedBytes)
      await expect(stat(filePath)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
)

it.skipIf(!existsSync(executable))(
  'reports the saved file when the subsequent cache update fails',
  async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'frkb-edit-warning-'))
    try {
      const filePath = path.join(dir, 'source.flac')
      ffmpeg(['-f', 'lavfi', '-i', 'anullsrc', '-t', '0.2', filePath])
      vi.mocked(updateSongCacheEntry).mockResolvedValueOnce(false)
      const result = await updateTrackMetadata({
        filePath,
        editRevision: (await readTrackMetadataForEdit(filePath))!.editRevision!,
        title: 'Saved to disk'
      })
      expect(result).toMatchObject({
        libraryUpdateFailed: true,
        detail: { title: 'Saved to disk' }
      })
      expect(await readTrackMetadata(filePath)).toMatchObject({ title: 'Saved to disk' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
)

it.skipIf(!existsSync(executable))(
  'previews actual tags and fills only the selected missing title',
  async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'frkb-filename-tags-'))
    try {
      const file = path.join(dir, 'Mira - After Hours (Intro Edit).flac')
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
          '0.1',
          '-metadata',
          'artist=Original artist',
          '-metadata',
          'genre=House',
          file
        ],
        { windowsHide: true }
      )
      const preview = await readFilenameTagPreview(file)
      expect(preview).toMatchObject({
        artist: 'Original artist',
        title: '',
        fileName: path.basename(file)
      })
      const guess = parseFilenameTags(preview!.fileName)!
      await updateTrackMetadata({
        filePath: file,
        patchRevision: preview!.revision,
        title: guess.title
      })
      expect(await readTrackMetadata(file)).toMatchObject({
        artist: 'Original artist',
        genre: 'House',
        title: 'After Hours (Intro Edit)'
      })
      expect(parseFilenameTags('Mira - After Hours - Club Edit.wav')).toBeNull()
      expect(parseFilenameTags('After Hours.wav')).toBeNull()
      expect(parseFilenameTags('Jean-Marc - A.B.flac')).toEqual({
        artist: 'Jean-Marc',
        title: 'A.B'
      })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
)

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
      expect(report.items[0].confidence?.tier).not.toBe('low')
      expect(report.items[1].confidence?.tier).toBe('high')
      expect(report.items[1].confidence?.source).toBe('musicbrainz')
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

it.skipIf(!existsSync(executable))(
  'preserves the embedded picture bytes on a title edit and removes it on explicit request',
  async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'frkb-cover-edit-'))
    try {
      const filePath = path.join(dir, 'cover.mp3')
      execFileSync(executable, [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'anullsrc',
        '-f',
        'lavfi',
        '-i',
        'color=red:s=320x320',
        '-map',
        '0:a',
        '-map',
        '1:v',
        '-frames:v',
        '1',
        '-c:v',
        'png',
        '-disposition:v:0',
        'attached_pic',
        '-t',
        '0.3',
        filePath
      ])
      const original = (await readTrackMetadata(filePath))?.cover?.dataUrl
      expect(original).toMatch(/^data:image\/png;base64,/)
      await updateTrackMetadata({ filePath, title: 'New title' })
      const edited = await readTrackMetadata(filePath)
      expect(edited?.title).toBe('New title')
      expect(edited?.cover?.dataUrl).toBe(original)
      await updateTrackMetadata({ filePath, title: 'New title', dropCover: true })
      expect((await readTrackMetadata(filePath))?.cover).toBeNull()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
)

it.skipIf(!existsSync(executable))(
  'keeps the source intact on a failed rename and allows retry',
  async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'frkb-rename-edit-'))
    try {
      const filePath = path.join(dir, 'before.mp3')
      const renamed = path.join(dir, 'after.mp3')
      execFileSync(executable, [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'anullsrc',
        '-t',
        '0.3',
        filePath
      ])
      const before = await readFile(filePath)
      const edit = { filePath, newBaseName: 'after', title: 'After' }
      await expect(updateTrackMetadata({ ...edit, coverDataUrl: 'invalid' })).rejects.toThrow(
        'Invalid data URL'
      )
      await expect(
        updateTrackMetadata({ ...edit, coverDataUrl: 'data:image/png;base64,YmFk' })
      ).rejects.toThrow('FFMPEG_METADATA_FAILED')
      expect(await readdir(dir)).toEqual(['before.mp3'])
      expect(await readFile(filePath)).toEqual(before)
      const result = await updateTrackMetadata(edit)
      expect(result.renamedFrom).toBe(filePath)
      expect(result.songInfo.filePath).toBe(renamed)
      expect(await readdir(dir)).toEqual(['after.mp3'])
      expect((await readTrackMetadata(renamed))?.title).toBe('After')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
)
