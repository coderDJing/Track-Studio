import type { BrowserWindow } from 'electron'
import { constants as fsConstants, type Stats } from 'node:fs'
import path = require('path')
import fs = require('fs-extra')
import { v4 as uuidV4 } from 'uuid'
import child_process = require('child_process')
import store from '../store'
import FingerprintStore from '../fingerprintStore'
import { resolveBundledFfmpegPath, ensureExecutableOnMac } from '../ffmpeg'
import { getSongsAnalyseResult } from '../utils'
import { log } from '../log'
import { statIfPresent } from '../fileStat'
import { mainFilePathKey, uniqueMainFilePaths } from '../filePathComparison'
import { beginPlaylistViewSnapshotMutationByPaths } from './playlistViewSnapshotService'
import {
  isSameAudioConversionFormat,
  type AudioConversionOptions,
  type AudioConversionRequest,
  type AudioConversionReceipt
} from '../../shared/audioConversion'
import {
  SUPPORTED_AUDIO_FORMATS,
  TARGET_ENCODERS,
  type SupportedAudioFormat
} from '../../shared/audioFormats'
import { writeWavRiffInfoWindows } from './wavRiffInfo'
import { moveFileToRecycleBin } from '../recycleBinService'
import { compactSongListTrackNumbersByFilePaths } from './playlistTrackNumbers'
import { markGlobalSongSearchDirty } from './globalSongSearch'
import { scheduleCuratedLibrarySyncIfUnderCurated } from '../cloudSyncScheduler'
import { updateSetItemFilePathReferences } from '../setListDb'
import { recordConvertedTrackVersion, remapTrackVersionFile } from './trackVersions'
import { registerChildProcess, terminateChildProcess } from './childProcessRegistry'
import type { IAudioMetadata } from 'music-metadata'
import { resolveFingerprintMode } from '../../shared/fingerprints'

type ConversionJob = {
  cancelled: boolean
  child?: child_process.ChildProcess
}

const activeJobs = new Map<string, ConversionJob>()
const activeSources = new Set<string>()

export function isAudioConversionBusy(): boolean {
  return activeJobs.size > 0
}

function checkCancelled(job: ConversionJob) {
  if (job.cancelled) throw new Error('AUDIO_CONVERSION_CANCELLED')
}

function sameSourceRevision(initial: Stats, current: Stats) {
  return (
    initial.dev === current.dev &&
    initial.ino === current.ino &&
    initial.size === current.size &&
    initial.mtimeMs === current.mtimeMs &&
    initial.ctimeMs === current.ctimeMs
  )
}

async function checkSourceRevision(source: string, initial: Stats, replacing: boolean) {
  const current = replacing
    ? await fs.lstat(source).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null
        throw error
      })
    : await statIfPresent(source)
  if (!current?.isFile() || !sameSourceRevision(initial, current)) {
    throw new Error('AUDIO_CONVERSION_SOURCE_CHANGED')
  }
}

async function encodeAudio(
  ffmpegPath: string,
  args: string[],
  job: ConversionJob,
  onStderr: (text: string) => void
) {
  checkCancelled(job)
  const child = child_process.spawn(ffmpegPath, args, {
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe']
  })
  registerChildProcess(child, 'audio-convert:ffmpeg')
  job.child = child
  try {
    await new Promise<void>((resolve, reject) => {
      let stderr = ''
      child.stderr?.on('data', (chunk) => {
        stderr = (stderr + chunk.toString()).slice(-4000)
      })
      child.once('error', reject)
      child.once('close', (code) => {
        onStderr(stderr)
        if (code === 0) resolve()
        else reject(new Error('AUDIO_CONVERSION_ENCODER_FAILED'))
      })
    })
    checkCancelled(job)
  } finally {
    if (job.child === child) job.child = undefined
  }
}

const getStringComment = (value: unknown): string | undefined => {
  if (typeof value === 'string' && value.trim()) return value
  if (!Array.isArray(value)) return undefined
  for (const item of value) {
    if (typeof item === 'string' && item.trim()) return item
    if (item && typeof item === 'object' && 'text' in item && typeof item.text === 'string') {
      const text = item.text.trim()
      if (text) return text
    }
  }
  return undefined
}

const buildWavInfoTags = (meta: IAudioMetadata | null) => {
  const common = meta?.common
  return {
    title: typeof common?.title === 'string' ? common.title : undefined,
    artist: typeof common?.artist === 'string' ? common.artist : undefined,
    album: typeof common?.album === 'string' ? common.album : undefined,
    genre: Array.isArray(common?.genre) ? common.genre[0] : common?.genre,
    date:
      typeof common?.year === 'number'
        ? String(common.year)
        : typeof common?.date === 'string'
          ? common.date
          : undefined,
    comment: getStringComment(common?.comment)
  }
}

function getOutputPath(src: string, fmt: string, outputDir?: string, copyIndex?: number): string {
  const dir = outputDir || path.dirname(src)
  const base = path.basename(src, path.extname(src))
  const suffix =
    copyIndex === undefined ? '' : copyIndex === 0 ? ` [${fmt}]` : ` [${fmt}] (${copyIndex})`
  return path.join(dir, `${base}${suffix}.${fmt}`)
}

async function publishConvertedFile(
  tempPath: string,
  src: string,
  options: AudioConversionOptions,
  job: ConversionJob
): Promise<string> {
  const replacing = options.strategy === 'replace'
  for (let index = 0; ; index++) {
    checkCancelled(job)
    const dest = getOutputPath(
      src,
      options.targetFormat,
      replacing ? undefined : options.outputDir,
      replacing ? undefined : index
    )
    try {
      await fs.copyFile(tempPath, dest, fsConstants.COPYFILE_EXCL | fsConstants.COPYFILE_FICLONE)
      return dest
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (replacing) throw new Error('AUDIO_CONVERSION_TARGET_EXISTS', { cause: error })
    }
  }
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export async function filterOutFilesWithExistingConvertedCopies(
  files: string[],
  targetFormat: SupportedAudioFormat,
  outputDir?: string
): Promise<string[]> {
  const uniqueFiles = uniqueMainFilePaths(files.filter((file) => typeof file === 'string'))
  const filesByDir = new Map<string, Array<{ src: string; base: string }>>()
  for (const src of uniqueFiles) {
    const dir = outputDir || path.dirname(src)
    const base = path.basename(src, path.extname(src))
    const current = filesByDir.get(dir) || []
    current.push({ src, base })
    filesByDir.set(dir, current)
  }

  const format = escapeRegExp(targetFormat)
  const outputName = new RegExp(`^(.*) \\[${format}\\](?: \\(\\d+\\))?\\.${format}$`, 'i')
  const keptFiles: string[] = []
  for (const [dir, items] of filesByDir) {
    const entries = await fs
      .readdir(dir, { withFileTypes: true })
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return []
        throw error
      })
    const requestedNames = new Set(items.map(({ base }) => base.toLowerCase()))
    const existingOutputs = new Set<string>()
    for (const entry of entries) {
      const base = entry.isFile() ? outputName.exec(entry.name)?.[1]?.toLowerCase() : undefined
      if (base === undefined || !requestedNames.has(base) || existingOutputs.has(base)) continue
      const stat = await statIfPresent(path.join(dir, entry.name))
      if (stat?.isFile() && stat.size > 0) existingOutputs.add(base)
    }
    for (const { src, base } of items) {
      if (!existingOutputs.has(base.toLowerCase())) keptFiles.push(src)
    }
  }

  return keptFiles
}

function buildFfmpegArgs(src: string, dest: string, opts: AudioConversionOptions): string[] {
  const args: string[] = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostats',
    '-nostdin',
    '-abort_on',
    'empty_output+empty_output_stream',
    '-y',
    '-i',
    src
  ]
  let sampleRateApplied = false
  let channelsApplied = false
  const preserveMetadata = opts.preserveMetadata !== false
  const shouldMapCover = preserveMetadata && opts.targetFormat === 'mp3'
  const applySampleRate = (rate: number) => {
    args.push('-ar', String(rate))
    sampleRateApplied = true
  }
  const applyChannels = (count: number) => {
    args.push('-ac', String(count))
    channelsApplied = true
  }
  if (opts.normalize) args.push('-filter:a', 'loudnorm')
  // 默认只处理音频流；保留元数据且目标为 mp3 时尝试保留封面
  args.push('-map', '0:a:0')
  if (shouldMapCover) {
    args.push('-map', '0:v?', '-map', '-0:V?', '-c:v', 'copy')
  } else {
    args.push('-vn')
  }
  args.push('-map_metadata', preserveMetadata ? '0' : '-1')
  if (!preserveMetadata) args.push('-map_metadata:s:a', '-1', '-map_chapters', '-1')
  // 编码器与比特率
  args.push('-c:a', TARGET_ENCODERS[opts.targetFormat])
  switch (opts.targetFormat) {
    case 'mp3':
      // 确保使用 ID3v2.3，避免中文乱码（ID3v1 不支持 Unicode）
      args.push('-id3v2_version', '3')
      if (opts.bitrateKbps) args.push('-b:a', `${opts.bitrateKbps}k`)
      break
    case 'wav':
      // WAV 默认 RIFF LIST/INFO 非 Unicode，改用 ID3v2.3
      if (preserveMetadata) {
        args.push('-write_id3v2', '1', '-id3v2_version', '3')
      }
      break
    case 'aiff':
      // AIFF 常用大端 PCM；如需与特定设备兼容可改成 pcm_s16le
      // AIFF 也启用 ID3v2.3 存储标签，保证中文
      if (preserveMetadata) {
        args.push('-write_id3v2', '1', '-id3v2_version', '3')
      }
      break
    case 'aif':
      // 与 AIFF 保持一致，启用 ID3v2.3
      if (preserveMetadata) {
        args.push('-write_id3v2', '1', '-id3v2_version', '3')
      }
      break
    case 'aac':
      if (opts.bitrateKbps) args.push('-b:a', `${opts.bitrateKbps}k`)
      break
    case 'm4a':
    case 'mp4':
      if (!channelsApplied) applyChannels(2)
      if (opts.bitrateKbps) args.push('-b:a', `${opts.bitrateKbps}k`)
      // m4a/mp4 容器
      args.push('-movflags', '+use_metadata_tags')
      break
    case 'ogg':
      // 选择 Vorbis 作为编码（更通用）
      if (opts.bitrateKbps) args.push('-b:a', `${opts.bitrateKbps}k`)
      break
    case 'opus':
      {
        const OPUS_SUPPORTED_SAMPLE_RATES = new Set([48000, 24000, 16000, 12000, 8000])
        const fallbackSampleRate = 48000
        const desiredSampleRate =
          opts.sampleRate && OPUS_SUPPORTED_SAMPLE_RATES.has(opts.sampleRate)
            ? opts.sampleRate
            : fallbackSampleRate
        applySampleRate(desiredSampleRate)
        applyChannels(opts.channels ?? 2)
      }
      if (opts.bitrateKbps) args.push('-b:a', `${opts.bitrateKbps}k`)
      break
    case 'webm':
      // WebM 使用 Opus
      applySampleRate(48000)
      if (!channelsApplied) applyChannels(2)
      if (!opts.bitrateKbps) args.push('-b:a', '160k')
      args.push('-f', 'webm', '-content_type', 'audio/webm')
      if (opts.bitrateKbps) args.push('-b:a', `${opts.bitrateKbps}k`)
      break
    case 'mka':
      // Matroska 容器采用 FLAC（无损，兼容性较好）
      args.push('-f', 'matroska')
      break
    case 'wma':
      if (!channelsApplied) applyChannels(2)
      if (opts.bitrateKbps) args.push('-b:a', `${opts.bitrateKbps}k`)
      break
    case 'ac3':
      if (opts.bitrateKbps) args.push('-b:a', `${opts.bitrateKbps}k`)
      break
    case 'dts':
      args.push('-strict', '-2')
      // DTS 的比特率通常固定在 768k/1536k：若未指定则给 768k
      if (opts.bitrateKbps) {
        args.push('-b:a', `${opts.bitrateKbps}k`)
      } else {
        args.push('-b:a', '768k')
      }
      break
  }
  if (!sampleRateApplied && opts.sampleRate) {
    applySampleRate(opts.sampleRate)
  }
  if (!channelsApplied && opts.channels) {
    applyChannels(opts.channels)
  }
  // 进度：简单采用 -hide_banner -nostats；百分比将按文件计数汇总，由 UI 侧显示
  args.push(dest)
  return args
}

let cachedTargetFormats: SupportedAudioFormat[] | null = null
let cachedTargetFormatsPromise: Promise<SupportedAudioFormat[]> | null = null

// 列出当前 FFmpeg 可用的音频编码器，返回可作为目标格式的扩展集合
export async function listAvailableTargetFormats(): Promise<SupportedAudioFormat[]> {
  if (cachedTargetFormats) return cachedTargetFormats
  if (cachedTargetFormatsPromise) return cachedTargetFormatsPromise

  cachedTargetFormatsPromise = (async () => {
    try {
      const ffmpegPath = resolveBundledFfmpegPath()
      await ensureExecutableOnMac(ffmpegPath)
      const out = await new Promise<string>((resolve, reject) => {
        child_process.execFile(
          ffmpegPath,
          ['-hide_banner', '-encoders'],
          { windowsHide: true },
          (err, stdout, stderr) => {
            if (err) {
              reject(err)
              return
            }
            const text = String(stdout || stderr || '')
            resolve(text)
          }
        )
      })

      const availableEncoders = new Set<string>()
      for (const line of out.split(/\r?\n/)) {
        if (!line || line.startsWith('Encoders:') || line.startsWith('------')) continue
        const trimmed = line.trim()
        if (!trimmed || !/^[AVS]/.test(trimmed)) continue
        const parts = trimmed.split(/\s+/)
        if (parts.length >= 2) {
          availableEncoders.add(parts[1])
        }
      }

      const result = SUPPORTED_AUDIO_FORMATS.filter((fmt) =>
        availableEncoders.has(TARGET_ENCODERS[fmt])
      )
      cachedTargetFormats = result
      return result
    } catch (error) {
      log.error('[audio-convert] list target formats failed', error)
      throw error
    }
  })().finally(() => {
    cachedTargetFormatsPromise = null
  })

  return cachedTargetFormatsPromise
}

export async function startAudioConversion(
  mainWindow: BrowserWindow | null,
  payload: AudioConversionRequest
): Promise<AudioConversionReceipt> {
  const files = Array.isArray(payload?.files)
    ? uniqueMainFilePaths(
        payload.files.filter((item) => typeof item === 'string' && path.isAbsolute(item))
      )
    : []
  const options = payload?.options
  if (
    files.length === 0 ||
    !options ||
    !SUPPORTED_AUDIO_FORMATS.includes(options.targetFormat) ||
    (options.strategy !== 'new_file' && options.strategy !== 'replace') ||
    (options.outputDir !== undefined &&
      (typeof options.outputDir !== 'string' || !path.isAbsolute(options.outputDir)))
  ) {
    throw new Error('AUDIO_CONVERSION_INVALID_REQUEST')
  }
  const sourceKeys = files.map((src) => mainFilePathKey(path.resolve(src)))
  if (sourceKeys.some((key) => activeSources.has(key))) {
    throw new Error('AUDIO_CONVERSION_SOURCE_BUSY')
  }

  const jobId = `convert_${Date.now()}_${uuidV4()}`
  const job: ConversionJob = { cancelled: false }
  activeJobs.set(jobId, job)
  for (const key of sourceKeys) activeSources.add(key)

  const send = (channel: string, value: unknown) => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return
    try {
      mainWindow.webContents.send(channel, value)
    } catch (error) {
      log.error('[audio-convert] could not send conversion update', { jobId, channel, error })
    }
  }

  const progress = (now: number, cancelable: boolean, isInitial = false) =>
    send('progressSet', {
      id: jobId,
      titleKey: 'audio.convert',
      now,
      total: files.length,
      isInitial,
      cancelable,
      cancelChannel: 'audio:convert:cancel',
      cancelPayload: jobId
    })
  const receipt: AudioConversionReceipt = {
    jobId,
    songListUUID: payload.songListUUID,
    songListUUIDs: Array.isArray(payload.songListUUIDs)
      ? Array.from(
          new Set(
            payload.songListUUIDs.filter(
              (uuid): uuid is string => typeof uuid === 'string' && uuid.trim().length > 0
            )
          )
        )
      : undefined,
    summary: {
      total: files.length,
      success: 0,
      failed: 0,
      skipped: 0,
      overwritten: 0,
      renamed: 0,
      backupCount: 0,
      fingerprintAddedCount: 0,
      durationMs: 0,
      cancelledCount: 0,
      cancelled: false
    },
    errors: [],
    convertedPaths: [],
    removedSourcePaths: []
  }
  const { summary, convertedPaths, removedSourcePaths, errors } = receipt
  const startedAt = Date.now()
  const fingerprintMode = resolveFingerprintMode(store.settingConfig?.fingerprintMode)
  const replacing = options.strategy === 'replace'
  let releaseSnapshots: (() => void) | undefined

  const updateLibrary = async (filePath: string, update: () => unknown | Promise<unknown>) => {
    try {
      await update()
    } catch (error) {
      summary.libraryUpdateFailed = true
      log.error('[audio-convert] file converted but a library update failed', { filePath, error })
    }
  }

  try {
    const ffmpegPath = resolveBundledFfmpegPath()
    await ensureExecutableOnMac(ffmpegPath)
    if (!replacing && options.outputDir) await fs.ensureDir(options.outputDir)

    const pathsForRefresh = [...files]
    if (!replacing && options.outputDir) {
      pathsForRefresh.push(getOutputPath(files[0], options.targetFormat, options.outputDir, 0))
    }
    releaseSnapshots = beginPlaylistViewSnapshotMutationByPaths(pathsForRefresh)
    progress(0, true, true)

    for (const src of files) {
      if (job.cancelled) break
      if (isSameAudioConversionFormat(src, options.targetFormat)) {
        summary.skipped++
        progress(summary.success + summary.failed + summary.skipped, true)
        continue
      }

      const outputFolder = replacing ? path.dirname(src) : options.outputDir || path.dirname(src)
      const temp = path.join(outputFolder, `.frkb-convert-${uuidV4()}.${options.targetFormat}`)
      let publishedPath: string | undefined
      let publishedStat: Stats | undefined
      let committed = false
      let recyclingSource = false
      let stderr = ''
      try {
        const stat = replacing ? await fs.lstat(src) : await fs.stat(src)
        if (!stat.isFile()) throw new Error('AUDIO_CONVERSION_INVALID_SOURCE')
        if (replacing && (await fs.pathExists(getOutputPath(src, options.targetFormat)))) {
          throw new Error('AUDIO_CONVERSION_TARGET_EXISTS')
        }
        await encodeAudio(ffmpegPath, buildFfmpegArgs(src, temp, options), job, (text) => {
          stderr = text
        })

        if (
          process.platform === 'win32' &&
          options.targetFormat === 'wav' &&
          options.preserveMetadata !== false
        ) {
          const mm = await import('music-metadata')
          const meta = await mm.parseFile(src).catch((error) => {
            summary.metadataUpdateFailed = true
            log.error('[audio-convert] could not read tags for WAV INFO', { filePath: src, error })
            return null
          })
          if (meta) await writeWavRiffInfoWindows(temp, buildWavInfoTags(meta))
        }
        const output = await fs.stat(temp)
        if (!output.isFile() || output.size === 0) throw new Error('AUDIO_CONVERSION_EMPTY_OUTPUT')
        await checkSourceRevision(src, stat, replacing)
        publishedPath = await publishConvertedFile(temp, src, options, job)
        publishedStat = await fs.lstat(publishedPath)
        checkCancelled(job)

        let backupPath: string | undefined
        if (replacing) {
          await checkSourceRevision(src, stat, true)
          checkCancelled(job)
          recyclingSource = true
          const backup = await moveFileToRecycleBin(src, { sourceType: 'conversion_backup' })
          if (backup.status !== 'moved' || !backup.destPath) {
            throw new Error('AUDIO_CONVERSION_BACKUP_FAILED', { cause: backup.error })
          }
          backupPath = backup.destPath
          removedSourcePaths.push(src)
          summary.overwritten++
          summary.backupCount++
        } else {
          summary.renamed++
        }
        committed = true
        const dest = publishedPath
        convertedPaths.push(dest)
        summary.success++

        if (backupPath) {
          const originalVersionPath = backupPath
          await updateLibrary(dest, () => updateSetItemFilePathReferences(src, dest))
          await updateLibrary(dest, () =>
            remapTrackVersionFile(originalVersionPath, dest, { replaceDestination: true })
          )
        } else {
          await updateLibrary(dest, () => recordConvertedTrackVersion(src, dest))
        }

        if (options.addFingerprint) {
          await updateLibrary(dest, async () => {
            const result = await getSongsAnalyseResult([dest], () => {}, fingerprintMode)
            const hashes = result.songsAnalyseResult.map((item) => item.sha256_Hash)
            if (hashes.length === 0) {
              throw new Error(
                result.errorSongsAnalyseResult[0]?.error || 'No fingerprint generated'
              )
            }
            const merge = await FingerprintStore.unionFingerprintListWithStats(
              hashes,
              fingerprintMode
            )
            summary.fingerprintAddedCount += merge.addedCount
          })
        }
      } catch (error) {
        let retainedOutputPath: string | undefined
        if (publishedPath && !committed) {
          try {
            const [original, output] = await Promise.all([
              statIfPresent(src),
              statIfPresent(publishedPath)
            ])
            if (recyclingSource && !original) removedSourcePaths.push(src)
            if (original && output && publishedStat && sameSourceRevision(publishedStat, output)) {
              await fs.unlink(publishedPath)
            } else if (output) {
              retainedOutputPath = publishedPath
            }
          } catch (cleanupError) {
            retainedOutputPath = publishedPath
            log.error('[audio-convert] could not roll back published output', {
              filePath: publishedPath,
              error: cleanupError
            })
          }
          if (retainedOutputPath) convertedPaths.push(retainedOutputPath)
        }
        if (!job.cancelled || recyclingSource || retainedOutputPath) {
          summary.failed++
          const message = error instanceof Error ? error.message : String(error)
          errors.push({
            filePath: src,
            message,
            stderr: stderr.trim().slice(-1200) || undefined,
            retainedOutputPath
          })
          log.error('[audio-convert] failed', { filePath: src, error, stderr })
        }
      } finally {
        await fs.remove(temp).catch((error) => {
          log.error('[audio-convert] could not remove temporary file', { filePath: temp, error })
        })
      }
      progress(summary.success + summary.failed + summary.skipped, true)
    }

    const finished = summary.success + summary.failed + summary.skipped
    summary.cancelledCount = files.length - finished
    summary.cancelled = summary.cancelledCount > 0
    progress(finished, false)
    const changedPaths = [...removedSourcePaths, ...convertedPaths]
    if (changedPaths.length) {
      await updateLibrary(changedPaths[0], () =>
        compactSongListTrackNumbersByFilePaths(changedPaths)
      )
      await updateLibrary(changedPaths[0], () => markGlobalSongSearchDirty('audio:convert'))
      await updateLibrary(changedPaths[0], () =>
        scheduleCuratedLibrarySyncIfUnderCurated(changedPaths)
      )
    }
    if (releaseSnapshots) await updateLibrary(changedPaths[0] || files[0], releaseSnapshots)
    releaseSnapshots = undefined

    summary.durationMs = Date.now() - startedAt
    send('audio:convert:done', receipt)
    return receipt
  } finally {
    try {
      releaseSnapshots?.()
    } finally {
      activeJobs.delete(jobId)
      for (const key of sourceKeys) activeSources.delete(key)
    }
  }
}

export function cancelAudioConversion(jobId: string) {
  const job = activeJobs.get(jobId)
  if (!job || job.cancelled) return
  job.cancelled = true
  if (job.child) terminateChildProcess(job.child, 'audio-convert:ffmpeg')
}
