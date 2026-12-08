import path = require('path')
import os = require('os')
import fs = require('fs-extra')
import child_process = require('child_process')
import type { Stats } from 'node:fs'
import { v4 as uuidV4 } from 'uuid'
import { resolveBundledFfmpegPath, ensureExecutableOnMac } from '../ffmpeg'
import { isWavAudioFile } from '../../shared/audioFormats'
import { ISongInfo, ITrackMetadataDetail, ITrackMetadataUpdatePayload } from '../../types/globals'
import { extFromMime } from './covers'
import { writeWavRiffInfoWindows, readWavRiffInfoWindows } from './wavRiffInfo'
import { updateSongCacheEntry, purgeCoverCacheForTrack } from './cacheMaintenance'
import type { IAudioMetadata, IPicture } from 'music-metadata'
import { replaceMixtapeFilePath } from '../mixtapeDb'
import { replaceMixtapeStemAssetFilePath } from '../mixtapeStemDb'
import { updateSetItemFilePathReferences } from '../setListDb'
import { notifyCuratedFilePathChanged } from '../curatedLibrarySync/identityDb'
import { remapTrackVersionFile } from './trackVersions'
import { registerChildProcess } from './childProcessRegistry'
import { createStageDiagnostics } from './stageDiagnostics'
import { moveFileWithoutOverwrite } from './moveFileWithoutOverwrite'
import { fileRevision } from './trackFileRevision'
import { withTrackMetadataWriteLock } from './trackMetadataWriteLock'
import { getLibraryRootAbs } from './libraryStemAssetStorage'
import { log } from '../log'
import {
  metadataNumberFields,
  metadataTextFields,
  type TrackMetadataRevision
} from '../../shared/trackMetadataEdit'
import { albumIdentityFromCommon } from '../../shared/albumIdentity'

import { firstString } from './metadataText'
import { readMixtapeExportComment } from './mixtapeExportComment'

async function parseMetadata(filePath: string, skipCovers = false) {
  const mm = await import('music-metadata')
  const metadata = await mm.parseFile(filePath, { skipCovers })
  const comment = await readMixtapeExportComment(metadata, filePath)
  if (comment) metadata.common.comment = [{ text: comment }]
  return metadata
}

function convertSecondsToMinutesSeconds(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const remainingSeconds = seconds % 60
  const minutesStr = minutes.toString().padStart(2, '0')
  const secondsStr = remainingSeconds.toString().padStart(2, '0')
  return `${minutesStr}:${secondsStr}`
}

type FfmpegMetadataError = Error & {
  code: 'FFMPEG_METADATA_FAILED'
  exitCode?: number
  stderr?: string
}

type WavRiffInfo = NonNullable<Awaited<ReturnType<typeof readWavRiffInfoWindows>>>

function extractLyricsText(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value
  if (!Array.isArray(value)) return undefined
  const lines = value
    .map((item) =>
      item && typeof item === 'object' && 'text' in item && typeof item.text === 'string'
        ? item.text.trim()
        : ''
    )
    .filter(Boolean)
  return lines.length ? lines.join('\n') : undefined
}

function mergeWavInfoMetadata(metadata: IAudioMetadata, info: WavRiffInfo): IAudioMetadata {
  const prefer = <T extends string | undefined>(primary: T, fallback: T): T => {
    const p = typeof primary === 'string' ? primary.trim() : ''
    const f = typeof fallback === 'string' ? fallback.trim() : ''
    if (f && (!p || /^[\x00-\x7F]+$/.test(p))) return fallback as T
    return primary
  }
  const currentGenre = Array.isArray(metadata.common.genre) ? metadata.common.genre : undefined
  const currentComment = firstString(metadata.common.comment)
  const nextGenre = currentGenre?.length ? currentGenre : info.genre ? [info.genre] : currentGenre
  const nextComment =
    currentComment || !info.comment ? metadata.common.comment : [{ text: info.comment }]

  return {
    ...metadata,
    common: {
      ...metadata.common,
      title: prefer(metadata.common.title, info.title),
      artist: prefer(metadata.common.artist, info.artist),
      album: prefer(metadata.common.album, info.album),
      genre: nextGenre,
      date: metadata.common.date ?? info.date,
      comment: nextComment
    }
  }
}

function buildSongInfo(filePath: string, metadata: IAudioMetadata): ISongInfo {
  const durationSeconds = metadata.format?.duration
  const duration =
    typeof durationSeconds === 'number' && durationSeconds >= 0
      ? convertSecondsToMinutesSeconds(Math.round(durationSeconds))
      : '00:00'
  const baseName = path.basename(filePath)
  const ext = path.extname(filePath)
  const normalizedExt = ext ? ext.slice(1).toUpperCase() : ''
  const fallbackFormat =
    typeof metadata.format?.container === 'string' && metadata.format.container.trim() !== ''
      ? metadata.format.container.trim().toUpperCase()
      : ''
  const fileFormat = normalizedExt || fallbackFormat

  return {
    filePath,
    fileName: baseName,
    fileFormat,
    cover: null,
    title:
      metadata.common?.title && metadata.common.title.trim() !== ''
        ? metadata.common.title
        : baseName,
    artist: metadata.common?.artist,
    album: metadata.common?.album,
    ...albumIdentityFromCommon(metadata.common),
    duration,
    comment: firstString(metadata.common?.comment) ?? '',
    genre: firstString(metadata.common?.genre),
    label: firstString(metadata.common?.label),
    bitrate: metadata.format?.bitrate,
    container: metadata.format?.container
  }
}

function convertCoverToDataUrl(picture: IPicture | null | undefined): {
  dataUrl: string
  format?: string
} | null {
  if (!picture || !picture.data) return null
  const mime = picture.format || 'image/jpeg'
  const buffer = Buffer.from(picture.data)
  if (!buffer.length) return null
  const base64 = buffer.toString('base64')
  return {
    dataUrl: `data:${mime};base64,${base64}`,
    format: picture.format
  }
}

function buildDetail(filePath: string, metadata: IAudioMetadata): ITrackMetadataDetail {
  const baseName = path.basename(filePath)
  const dotIndex = baseName.lastIndexOf('.')
  const nameWithoutExt = dotIndex >= 0 ? baseName.slice(0, dotIndex) : baseName
  const extension = dotIndex >= 0 ? baseName.slice(dotIndex) : ''
  const pictures = metadata.common?.picture ?? []
  const durationSeconds =
    typeof metadata.format?.duration === 'number' ? Math.round(metadata.format.duration) : undefined

  return {
    filePath,
    fileName: nameWithoutExt,
    fileExtension: extension,
    durationSeconds,
    title: typeof metadata.common?.title === 'string' ? metadata.common.title : undefined,
    artist: typeof metadata.common?.artist === 'string' ? metadata.common.artist : undefined,
    album: typeof metadata.common?.album === 'string' ? metadata.common.album : undefined,
    albumArtist: metadata.common?.albumartist,
    trackNo: metadata.common?.track?.no ?? undefined,
    trackTotal: metadata.common?.track?.of ?? undefined,
    discNo: metadata.common?.disk?.no ?? undefined,
    discTotal: metadata.common?.disk?.of ?? undefined,
    year: metadata.common?.year ? String(metadata.common.year) : metadata.common?.date,
    genre: firstString(metadata.common?.genre),
    composer: firstString(metadata.common?.composer),
    lyricist: firstString(metadata.common?.lyricist) ?? firstString(metadata.common?.writer),
    label: firstString(metadata.common?.label),
    catalogNumber: firstString(metadata.common?.catalognumber),
    isrc: firstString(metadata.common?.isrc),
    comment: firstString(metadata.common?.comment),
    lyrics: extractLyricsText(metadata.common?.lyrics),
    coverCount: pictures.length,
    cover: convertCoverToDataUrl(pictures[0])
  }
}

function sanitizeMetadataValue(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  return value.replace(/\u0000/g, '').trim()
}

function formatNumberTag(number?: number | null, total?: number | null): string | undefined {
  if (number === undefined && total === undefined) return undefined
  if (typeof total === 'number' && total > 0) return `${number || 0}/${total}`
  return typeof number === 'number' && number > 0 ? String(number) : ''
}

function summarizeFfmpegStderr(output?: string): string {
  if (!output) return ''
  return output
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-5)
    .join(' | ')
    .slice(0, 500)
}

function createFfmpegError(code: number | null, stderr?: string): Error {
  const err = new Error('FFMPEG_METADATA_FAILED') as FfmpegMetadataError
  err.code = 'FFMPEG_METADATA_FAILED'
  err.exitCode = code ?? undefined
  err.stderr = summarizeFfmpegStderr(stderr)
  return err
}

function buildFfmpegArgs(
  filePath: string,
  destPath: string,
  payload: ITrackMetadataUpdatePayload,
  coverPath?: string | null
) {
  const args: string[] = ['-y', '-i', filePath]
  const ext = path.extname(filePath).toLowerCase()
  const isWav = isWavAudioFile(filePath)
  // WAV 不支持封面写入，直接忽略封面输入避免 FFmpeg 报错
  const coverInputEnabled = !!coverPath && !isWav

  if (coverInputEnabled) {
    args.push('-i', coverPath)
  }

  args.push('-map_metadata', payload.patchRevision || payload.editRevision ? '0' : '-1')
  args.push('-map', '0:a?')

  if (coverInputEnabled) {
    args.push('-map', '1:0')
    if (payload.editRevision) args.push('-map', '0:V?')
    args.push('-c:v', 'copy')
    if (payload.coverDataUrl && !/^data:image\/(?:png|jpe?g);base64,/i.test(payload.coverDataUrl)) {
      args.push('-c:v:0', 'png')
    }
  } else if (payload.editRevision && !isWav) {
    args.push('-map', payload.dropCover ? '0:V?' : '0:v?', '-c:v', 'copy')
  } else if (!payload.dropCover && !isWav) {
    args.push('-map', '0:v?')
    // 完整编辑只保留封面图片，排除常规视频流。
    if (!payload.patchRevision) args.push('-map', '-0:V?')
    args.push('-c:v', 'copy')
  }

  if (payload.editRevision) {
    args.push(
      '-map',
      '0:s?',
      '-map',
      '0:d?',
      '-map',
      '0:t?',
      '-c:s',
      'copy',
      '-c:d',
      'copy',
      '-c:t',
      'copy'
    )
  }

  args.push('-c:a', 'copy')

  if (ext === '.mp3') {
    args.push('-id3v2_version', '3')
  }
  if (ext === '.wav') {
    // WAV 默认 RIFF LIST/INFO 非 Unicode，这里启用 ID3v2.3
    args.push('-write_id3v2', '1')
    args.push('-id3v2_version', '3')
  }
  if (ext === '.aif' || ext === '.aiff') {
    args.push('-write_id3v2', '1')
    args.push('-id3v2_version', '3')
  }

  if (coverInputEnabled) {
    args.push('-disposition:v:0', 'attached_pic')
    args.push('-metadata:s:v:0', 'title=Album cover')
    args.push('-metadata:s:v:0', 'comment=Cover (front)')
  }

  const entries: Array<[string, string | undefined]> = [
    ['title', sanitizeMetadataValue(payload.title)],
    ['artist', sanitizeMetadataValue(payload.artist)],
    ['album', sanitizeMetadataValue(payload.album)],
    ['album_artist', sanitizeMetadataValue(payload.albumArtist)],
    ['genre', sanitizeMetadataValue(payload.genre)],
    ['date', sanitizeMetadataValue(payload.year)],
    ['composer', sanitizeMetadataValue(payload.composer)],
    ['lyricist', sanitizeMetadataValue(payload.lyricist)],
    ['publisher', sanitizeMetadataValue(payload.label)],
    ['catalognumber', sanitizeMetadataValue(payload.catalogNumber)],
    ['isrc', sanitizeMetadataValue(payload.isrc)],
    ['comment', sanitizeMetadataValue(payload.comment)],
    ['lyrics', sanitizeMetadataValue(payload.lyrics)]
  ]

  entries.push(['track', formatNumberTag(payload.trackNo, payload.trackTotal)])
  entries.push(['disc', formatNumberTag(payload.discNo, payload.discTotal)])

  for (const [key, value] of entries) {
    if (value !== undefined && (value !== '' || payload.editRevision)) {
      args.push('-metadata', `${key}=${value}`)
    }
  }

  args.push(destPath)
  return args
}

function dataUrlToBuffer(dataUrl: string): { buffer: Buffer; mime: string } {
  const match = dataUrl.match(/^data:(.*?);base64,(.*)$/)
  if (!match) {
    throw new Error('Invalid data URL')
  }
  const mime = match[1] || 'image/jpeg'
  const base64 = match[2]
  return { buffer: Buffer.from(base64, 'base64'), mime }
}

async function writeTempFile(buffer: Buffer, extension: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-meta-'))
  const target = path.join(dir, `${uuidV4()}${extension}`)
  try {
    await fs.outputFile(target, buffer)
    return target
  } catch (error) {
    await fs.remove(dir)
    throw error
  }
}

function assertMatchingRevision(current: Stats, expected?: Partial<TrackMetadataRevision>) {
  const revision = fileRevision(current)
  if (
    expected &&
    (Object.keys(revision) as Array<keyof TrackMetadataRevision>).some(
      (key) => expected[key] !== undefined && revision[key] !== expected[key]
    )
  ) {
    throw new Error('METADATA_FILE_CHANGED')
  }
}

export async function readTrackMetadataForEdit(
  filePath: string
): Promise<ITrackMetadataDetail | null> {
  const stats = await fs.lstat(filePath)
  if (!stats.isFile()) return null
  const editRevision = fileRevision(stats)
  const detail = await readTrackMetadata(filePath)
  assertMatchingRevision(await fs.lstat(filePath), editRevision)
  return detail ? { ...detail, editRevision } : null
}

export async function readTrackMetadata(
  filePath: string,
  skipCovers = false
): Promise<ITrackMetadataDetail | null> {
  try {
    const metadata = await parseMetadata(filePath, skipCovers)
    // Windows 下 WAV：尝试用 GBK 读取 LIST/INFO，并与 ID3 合并显示（优先 ID3）
    if (process.platform === 'win32' && path.extname(filePath).toLowerCase() === '.wav') {
      try {
        const info = await readWavRiffInfoWindows(filePath)
        if (info) {
          const patched = mergeWavInfoMetadata(metadata, info)
          return buildDetail(filePath, patched)
        }
      } catch {}
    }
    return buildDetail(filePath, metadata)
  } catch (err) {
    return null
  }
}

export async function readFilenameTagPreview(
  filePath: string
): Promise<import('../../shared/filenameTags').FilenameTagPreview | null> {
  const { size, mtimeMs } = await fs.stat(filePath)
  const detail = await readTrackMetadata(filePath, true)
  const current = await fs.stat(filePath)
  if (!detail || size !== current.size || mtimeMs !== current.mtimeMs) return null
  return {
    fileName: path.basename(filePath),
    artist: detail.artist ?? '',
    title: detail.title ?? '',
    revision: { size, mtimeMs }
  }
}

export async function readTrackSongInfo(filePath: string): Promise<ISongInfo | null> {
  try {
    const metadata = await parseMetadata(filePath, true)
    let songInfoMeta = metadata
    if (process.platform === 'win32' && path.extname(filePath).toLowerCase() === '.wav') {
      try {
        const info = await readWavRiffInfoWindows(filePath)
        if (info) {
          songInfoMeta = mergeWavInfoMetadata(metadata, info)
        }
      } catch {}
    }
    return buildSongInfo(filePath, songInfoMeta)
  } catch {
    return null
  }
}

type ReviewedMetadataWrite = {
  assertCurrent: () => void
  verifyStaged: (detail: ITrackMetadataDetail) => void
  syncLibrary: (written: Stats) => Promise<boolean>
}

export async function updateTrackMetadata(
  payload: ITrackMetadataUpdatePayload,
  review?: ReviewedMetadataWrite
) {
  return await withTrackMetadataWriteLock(payload.filePath, () =>
    writeTrackMetadata({ ...payload }, review)
  )
}

async function writeTrackMetadata(
  payload: ITrackMetadataUpdatePayload,
  review?: ReviewedMetadataWrite
): Promise<{
  songInfo: ISongInfo
  detail: ITrackMetadataDetail
  renamedFrom?: string
  libraryUpdateFailed?: boolean
}> {
  const originalFilePath = payload.filePath
  let filePath = originalFilePath
  const diagnostics = createStageDiagnostics('metadata-editor-perf', {
    fileName: path.basename(filePath)
  })
  const ext = path.extname(filePath)
  const lowerExt = ext.toLowerCase()
  const isWav = isWavAudioFile(originalFilePath)
  const sourceStat = await fs.lstat(filePath)
  if (!sourceStat.isFile()) throw new Error('METADATA_FILE_CHANGED')
  const initialRevision = fileRevision(sourceStat)
  assertMatchingRevision(sourceStat, payload.editRevision ?? payload.patchRevision)

  const tempOutput = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath, ext)}.metadata-edit.${uuidV4()}${ext}`
  )

  let coverTempPath: string | null = null
  try {
    const originalMetadata = await diagnostics
      .measure('read-original', () => parseMetadata(filePath))
      .catch(() => null)
    const checkRevision = async () =>
      assertMatchingRevision(await fs.lstat(originalFilePath), initialRevision)
    if (payload.patchRevision) {
      if (!originalMetadata || payload.newBaseName) throw new Error('METADATA_FILE_CHANGED')
      // Track and disc numbers share one physical tag with their totals.
      const common = originalMetadata.common
      if (payload.trackNo != null || payload.trackTotal != null) {
        payload.trackNo ??= common.track.no
        payload.trackTotal ??= common.track.of
      }
      if (payload.discNo != null || payload.discTotal != null) {
        payload.discNo ??= common.disk.no
        payload.discTotal ??= common.disk.of
      }
    }
    const newBaseName = typeof payload.newBaseName === 'string' ? payload.newBaseName.trim() : ''
    if (newBaseName && newBaseName !== path.basename(filePath, ext)) {
      const invalidCharsRegex = /[<>:"/\\|?*\u0000-\u001F]/
      if (invalidCharsRegex.test(newBaseName)) {
        throw new Error('INVALID_FILE_NAME')
      }
      if (newBaseName === '.' || newBaseName === '..' || /[ .]$/.test(newBaseName)) {
        throw new Error('INVALID_FILE_NAME')
      }
      const dir = path.dirname(filePath)
      const targetPath = path.join(dir, `${newBaseName}${ext}`)
      const exists = await fs.pathExists(targetPath)
      if (exists) {
        throw new Error('FILE_NAME_EXISTS')
      }
      filePath = targetPath
    }

    const renamedFrom = originalFilePath === filePath ? undefined : originalFilePath
    const metadataChanged =
      [...metadataTextFields, ...metadataNumberFields].some(
        (field) => payload[field] !== undefined
      ) ||
      !!payload.coverDataUrl ||
      payload.dropCover === true
    if (payload.editRevision && !metadataChanged && !payload.markAsAutoFilled) {
      if (!originalMetadata) throw new Error('METADATA_FILE_CHANGED')
      let detailMetadata = originalMetadata
      if (process.platform === 'win32' && isWav) {
        const riff = await readWavRiffInfoWindows(originalFilePath)
        if (riff) detailMetadata = mergeWavInfoMetadata(originalMetadata, riff)
      }
      const songInfo = buildSongInfo(filePath, detailMetadata)
      const detail = buildDetail(filePath, detailMetadata)
      await checkRevision()
      if (!renamedFrom) return { songInfo, detail }
      try {
        await moveFileWithoutOverwrite(renamedFrom, filePath, sourceStat)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
          throw new Error('FILE_NAME_EXISTS', { cause: error })
        }
        throw error
      }
      return await finishMetadataWrite(
        songInfo,
        detail,
        renamedFrom,
        payload,
        sourceStat,
        diagnostics
      )
    }

    if (
      originalMetadata &&
      (payload.patchRevision || payload.editRevision) &&
      process.platform === 'win32' &&
      isWav
    ) {
      const riff = await readWavRiffInfoWindows(originalFilePath)
      const detail = buildDetail(
        originalFilePath,
        riff ? mergeWavInfoMetadata(originalMetadata, riff) : originalMetadata
      )
      for (const key of ['title', 'artist', 'album', 'genre', 'year', 'comment'] as const) {
        payload[key] ??= detail[key]
      }
    }
    const ffmpegPath = resolveBundledFfmpegPath()
    await ensureExecutableOnMac(ffmpegPath)

    const dropCover = payload.dropCover === true
    const coverDataUrl = dropCover ? undefined : payload.coverDataUrl
    // WAV 不写入封面，避免因封面编码器缺失导致整体失败
    const coverAllowed = typeof coverDataUrl === 'string' && coverDataUrl !== '' && !isWav
    if (coverAllowed) {
      const { buffer, mime } = dataUrlToBuffer(coverDataUrl)
      const extension = mime.includes('png') ? '.png' : mime.includes('webp') ? '.webp' : '.jpg'
      coverTempPath = await diagnostics.measure('write-cover-temp', () =>
        writeTempFile(buffer, extension)
      )
    }

    const args = buildFfmpegArgs(originalFilePath, tempOutput, payload, coverTempPath)
    await diagnostics.measure(
      'ffmpeg-remux',
      () =>
        new Promise<void>((resolve, reject) => {
          const child = child_process.spawn(ffmpegPath, args, { windowsHide: true })
          registerChildProcess(child, 'metadata-editor:ffmpeg')
          let stderrOutput = ''
          child.stderr?.on('data', (chunk) => {
            if (stderrOutput.length < 8000) {
              stderrOutput += chunk.toString()
            }
          })
          child.on('error', (err) => {
            reject(createFfmpegError(null, stderrOutput || err?.message))
          })
          child.on('exit', (code) => {
            if (code === 0) resolve()
            else reject(createFfmpegError(code ?? null, stderrOutput))
          })
        })
    )

    // Windows: WAV 写入 LIST/INFO（GBK），与 ID3v2.3 同步
    try {
      if (process.platform === 'win32' && lowerExt === '.wav') {
        await writeWavRiffInfoWindows(tempOutput, {
          title: payload.title,
          artist: payload.artist,
          album: payload.album,
          genre: payload.genre,
          date: payload.year,
          comment: payload.comment
        })
      }
    } catch {}

    // 如果没有提供新的封面但原文件包含封面，尝试从备份恢复。
    // dropCover 是明确去掉封面，不能把刚读到的图再嵌回去。
    if (!dropCover && !payload.coverDataUrl && originalMetadata && !isWav) {
      try {
        const originalCover = (await import('music-metadata')).selectCover(
          originalMetadata.common?.picture
        )
        const currentMetadata = await parseMetadata(tempOutput)
        const currentCover = (await import('music-metadata')).selectCover(
          currentMetadata.common?.picture
        )

        if (originalCover && !currentCover) {
          const coverBuffer = Buffer.isBuffer(originalCover.data)
            ? originalCover.data
            : Buffer.from(originalCover.data)
          if (coverBuffer.length > 0) {
            const coverMime = originalCover.format || 'image/jpeg'
            const extension = extFromMime(coverMime)
            coverTempPath = await writeTempFile(coverBuffer, extension)
            const patchOutput = path.join(
              path.dirname(filePath),
              `.${path.basename(filePath, ext)}.metadata-cover.${uuidV4()}${ext}`
            )
            try {
              const patchArgs = buildFfmpegArgs(
                tempOutput,
                patchOutput,
                {
                  ...payload,
                  coverDataUrl: undefined
                },
                coverTempPath
              )
              await new Promise<void>((resolve, reject) => {
                const child = child_process.spawn(ffmpegPath, patchArgs, { windowsHide: true })
                registerChildProcess(child, 'metadata-editor:ffmpeg-cover-restore')
                let stderrOutput = ''
                child.stderr?.on('data', (chunk) => {
                  if (stderrOutput.length < 8000) {
                    stderrOutput += chunk.toString()
                  }
                })
                child.on('error', (err) => {
                  reject(createFfmpegError(null, stderrOutput || err?.message))
                })
                child.on('exit', (code) => {
                  if (code === 0) resolve()
                  else reject(createFfmpegError(code ?? null, stderrOutput))
                })
              })
              await fs.rename(patchOutput, tempOutput)
            } catch {
            } finally {
              try {
                if (await fs.pathExists(patchOutput)) {
                  await fs.remove(patchOutput)
                }
              } catch {}
            }
          }
        }
      } catch {}
    }

    const metadata = await diagnostics.measure('read-updated', () => parseMetadata(tempOutput))
    // 构造返回给列表的简要信息时，也应用与读取时相同的 WAV INFO 合并逻辑，避免出现 '0!0!0!'
    let songInfoMeta = metadata
    if (process.platform === 'win32' && lowerExt === '.wav') {
      try {
        const info = await readWavRiffInfoWindows(tempOutput)
        if (info) {
          songInfoMeta = mergeWavInfoMetadata(metadata, info)
        }
      } catch {}
    }
    const songInfo = buildSongInfo(filePath, songInfoMeta)
    const detail = diagnostics.measureSync('build-detail', () =>
      buildDetail(filePath, songInfoMeta)
    )
    if (
      payload.editRevision &&
      !isWav &&
      ((dropCover && detail.coverCount !== 0) ||
        (coverAllowed && (detail.coverCount !== 1 || !detail.cover)))
    ) {
      throw new Error('COVER_VERIFY_FAILED')
    }
    review?.verifyStaged(detail)
    await fs.chmod(tempOutput, sourceStat.mode & 0o777)
    const stagedStat = review ? await fs.stat(tempOutput) : undefined
    await checkRevision()
    review?.assertCurrent()
    await diagnostics.measure('replace-audio-file', async () => {
      if (!renamedFrom) {
        await fs.rename(tempOutput, filePath)
        return
      }
      try {
        await fs.copyFile(
          tempOutput,
          filePath,
          fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE
        )
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
          throw new Error('FILE_NAME_EXISTS', { cause: error })
        }
        throw error
      }
      try {
        await checkRevision()
        await fs.unlink(renamedFrom)
      } catch (error) {
        await fs.unlink(filePath)
        throw error
      }
    })
    if (review && stagedStat) {
      let cacheSaved = false
      try {
        cacheSaved = await review.syncLibrary(stagedStat)
      } catch (error) {
        log.error('[metadata] File saved, but updating the library failed', { filePath, error })
      }
      return { songInfo, detail, ...(cacheSaved ? {} : { libraryUpdateFailed: true }) }
    }
    return await finishMetadataWrite(
      songInfo,
      detail,
      renamedFrom,
      payload,
      sourceStat,
      diagnostics
    )
  } finally {
    try {
      if (coverTempPath) {
        const coverDir = path.dirname(coverTempPath)
        if (await fs.pathExists(coverDir)) {
          await fs.remove(coverDir)
        }
      }
    } catch {}
    try {
      if (await fs.pathExists(tempOutput)) {
        await fs.remove(tempOutput)
      }
    } catch {}
  }
}

async function finishMetadataWrite(
  songInfo: ISongInfo,
  detail: ITrackMetadataDetail,
  renamedFrom: string | undefined,
  payload: ITrackMetadataUpdatePayload,
  sourceStat: Stats,
  diagnostics: ReturnType<typeof createStageDiagnostics>
) {
  const { filePath } = songInfo
  let libraryUpdateFailed = false
  const updateLibrary = async (step: string, update: () => unknown | Promise<unknown>) => {
    try {
      const result = await diagnostics.measure(step, async () => update())
      if (result === false) libraryUpdateFailed = true
    } catch (error) {
      libraryUpdateFailed = true
      log.error('[metadata] File saved, but updating the library failed', { filePath, step, error })
    }
  }
  if (payload.markAsAutoFilled) songInfo.autoFilled = true
  await updateLibrary('update-song-cache', () =>
    updateSongCacheEntry(filePath, songInfo, renamedFrom, sourceStat)
  )
  await updateLibrary('purge-cover-cache', () => purgeCoverCacheForTrack(filePath, renamedFrom))
  if (renamedFrom) {
    await updateLibrary('remap-mixtape-items', () => replaceMixtapeFilePath(renamedFrom, filePath))
    const libraryRoot = getLibraryRootAbs()
    if (libraryRoot) {
      await updateLibrary('remap-mixtape-stems', () =>
        replaceMixtapeStemAssetFilePath({
          libraryRoot,
          oldFilePath: renamedFrom,
          newFilePath: filePath
        })
      )
    }
    await updateLibrary('remap-set-items', () =>
      updateSetItemFilePathReferences(renamedFrom, filePath)
    )
    await updateLibrary('remap-track-versions', () => remapTrackVersionFile(renamedFrom, filePath))
    await updateLibrary('remap-curated-files', () =>
      notifyCuratedFilePathChanged(renamedFrom, filePath)
    )
  }
  return { songInfo, detail, renamedFrom, ...(libraryUpdateFailed ? { libraryUpdateFailed } : {}) }
}
