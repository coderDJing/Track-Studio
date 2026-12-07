import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import { parseFile } from 'music-metadata'
import { resolveBundledFfmpegPath, ensureExecutableOnMac } from '../../ffmpeg'
import { log } from '../../log'
import {
  buildAudioQualityDetectionResult,
  normalizeAudioQualityMeta,
  type AudioQualityDetectionResult
} from '../../../shared/audioQualityDetection'

const exec = promisify(execFile)

const ANALYSIS_SECONDS = 24
const MAX_BUFFER_BYTES = 80 * 1024 * 1024

const pickAnalysisWindow = (
  durationSec: number | null
): { startSec: number; lengthSec: number } => {
  if (!durationSec || !Number.isFinite(durationSec) || durationSec <= 0) {
    return { startSec: 0, lengthSec: ANALYSIS_SECONDS }
  }
  if (durationSec <= ANALYSIS_SECONDS + 1) {
    return { startSec: 0, lengthSec: Math.max(1, durationSec) }
  }
  // 避开开头淡入和结尾淡出，取中段
  const startSec = Math.max(0, durationSec * 0.35 - ANALYSIS_SECONDS / 2)
  return { startSec, lengthSec: ANALYSIS_SECONDS }
}

const probeMeta = async (filePath: string) => {
  const meta = await parseFile(filePath, { duration: true, skipCovers: true })
  const format = meta.format || {}
  return normalizeAudioQualityMeta({
    filePath,
    sampleRate: format.sampleRate ?? null,
    channels: format.numberOfChannels ?? null,
    bitsPerSample: format.bitsPerSample ?? null,
    bitrate: format.bitrate ?? null,
    durationSec: format.duration ?? null,
    codec: format.codec ?? format.container ?? null,
    lossless: typeof format.lossless === 'boolean' ? format.lossless : null
  })
}

const decodeMonoFloat = async (
  filePath: string,
  sampleRate: number,
  startSec: number,
  lengthSec: number
): Promise<Float32Array> => {
  const ffmpegPath = resolveBundledFfmpegPath()
  await ensureExecutableOnMac(ffmpegPath)
  const { stdout } = await exec(
    ffmpegPath,
    [
      '-nostdin',
      '-v',
      'error',
      '-xerror',
      '-ss',
      String(startSec),
      '-i',
      filePath,
      '-t',
      String(lengthSec),
      '-map',
      '0:a:0',
      '-ac',
      '1',
      '-ar',
      String(sampleRate),
      '-f',
      'f32le',
      'pipe:1'
    ],
    {
      encoding: 'buffer',
      maxBuffer: MAX_BUFFER_BYTES,
      timeout: 60000,
      windowsHide: true
    }
  )
  return new Float32Array(
    stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.byteLength)
  )
}

const decodeMonoInt32 = async (
  filePath: string,
  sampleRate: number,
  startSec: number,
  lengthSec: number
): Promise<Int32Array> => {
  const ffmpegPath = resolveBundledFfmpegPath()
  await ensureExecutableOnMac(ffmpegPath)
  // 不重采样位深语义：先按源采样率解成 s32，再在分析里看有效位
  const { stdout } = await exec(
    ffmpegPath,
    [
      '-nostdin',
      '-v',
      'error',
      '-xerror',
      '-ss',
      String(startSec),
      '-i',
      filePath,
      '-t',
      String(lengthSec),
      '-map',
      '0:a:0',
      '-ac',
      '1',
      '-ar',
      String(sampleRate),
      '-f',
      's32le',
      'pipe:1'
    ],
    {
      encoding: 'buffer',
      maxBuffer: MAX_BUFFER_BYTES,
      timeout: 60000,
      windowsHide: true
    }
  )
  return new Int32Array(
    stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.byteLength)
  )
}

export async function analyzeAudioQualityFile(
  filePath: string
): Promise<AudioQualityDetectionResult> {
  const resolved = path.resolve(String(filePath || ''))
  if (!resolved) throw new Error('AUDIO_QUALITY_PATH_REQUIRED')

  const meta = await probeMeta(resolved)
  const window = pickAnalysisWindow(meta.durationSec)

  const samples = await decodeMonoFloat(
    resolved,
    meta.sampleRate,
    window.startSec,
    window.lengthSec
  )
  if (!samples.length) throw new Error('AUDIO_QUALITY_DECODE_EMPTY')

  let intSamples: Int32Array | null = null
  const wantsBitDepth =
    (meta.bitsPerSample !== null && meta.bitsPerSample >= 24) || meta.containerLossless === true
  if (wantsBitDepth) {
    try {
      intSamples = await decodeMonoInt32(
        resolved,
        meta.sampleRate,
        window.startSec,
        Math.min(window.lengthSec, 12)
      )
    } catch (error) {
      log.warn('[audio-quality] bit-depth decode skipped', {
        filePath: resolved,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  return buildAudioQualityDetectionResult({
    filePath: resolved,
    meta,
    samples,
    intSamples
  })
}
