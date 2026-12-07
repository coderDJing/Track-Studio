import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { access, constants, stat } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import type { CollectionHealthCorruptReason } from '../../../shared/collectionHealth'

const execFileAsync = promisify(execFile)

export type IntegrityOk = { ok: true; cacheable: boolean }
export type IntegrityHit = {
  ok: false
  reason: CollectionHealthCorruptReason
  cacheable: true
}
export type IntegrityResult = IntegrityOk | IntegrityHit

/** 声明时长与解出时长允许偏差：至少 2 秒，或声明时长的 5%。 */
export const CORRUPT_DURATION_ABS_SEC = 2
export const CORRUPT_DURATION_REL = 0.05
const PROBE_TIMEOUT_MS = 30_000
const DECODE_TIMEOUT_MS = 180_000

const resolveFfmpegPath = (): string | null => {
  const env = String(process.env.FRKB_FFMPEG_PATH || '').trim()
  if (!env) return null
  return existsSync(env) ? env : null
}

const resolveFfprobePath = (): string | null => {
  const ffmpeg = resolveFfmpegPath()
  if (!ffmpeg) return null
  const name = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
  const candidate = path.join(path.dirname(ffmpeg), name)
  return existsSync(candidate) ? candidate : null
}

const stderrOf = (error: unknown): string => {
  if (!error || typeof error !== 'object') return String(error ?? '')
  const record = error as { stderr?: unknown; message?: unknown }
  const stderr = record.stderr
  if (typeof stderr === 'string' && stderr.trim()) return stderr
  if (Buffer.isBuffer(stderr) && stderr.length) return stderr.toString('utf8')
  return typeof record.message === 'string' ? record.message : String(error)
}

const looksLikeChecksumFailure = (text: string): boolean =>
  /checksum|crc|md5|sha1|digest|corrupt input|invalid data found when processing input/i.test(text)

const looksLikeTruncated = (text: string): boolean =>
  /truncat|unexpected end|end of file|partial file|error while decoding/i.test(text)

const looksLikeBadHeader = (text: string): boolean =>
  /invalid data|could not find codec|failed to open|no stream|unknown format|invalid argument|moov atom not found/i.test(
    text
  )

const isDurationShortfall = (declaredSec: number, decodedSec: number): boolean => {
  if (!Number.isFinite(declaredSec) || declaredSec <= 0) return false
  if (!Number.isFinite(decodedSec) || decodedSec < 0) return true
  const shortfall = declaredSec - decodedSec
  const threshold = Math.max(CORRUPT_DURATION_ABS_SEC, declaredSec * CORRUPT_DURATION_REL)
  return shortfall > threshold
}

const readDecodedSeconds = (stdout: string): number | null => {
  const matches = [...stdout.matchAll(/^out_time_us=(\d+)/gm)]
  if (!matches.length) return null
  const value = Number(matches.at(-1)?.[1]) / 1_000_000
  return Number.isFinite(value) ? value : null
}

type ProbeOutcome =
  { kind: 'ok'; durationSec?: number } | { kind: 'badHeader' } | { kind: 'unavailable' }

const probeHeader = async (filePath: string, ffprobePath: string): Promise<ProbeOutcome> => {
  try {
    const { stdout } = await execFileAsync(
      ffprobePath,
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_entries',
        'format=duration:stream=codec_type',
        '-select_streams',
        'a:0',
        filePath
      ],
      { windowsHide: true, timeout: PROBE_TIMEOUT_MS, maxBuffer: 2 * 1024 * 1024 }
    )
    const parsed = JSON.parse(String(stdout || '{}')) as {
      format?: { duration?: string }
      streams?: Array<{ codec_type?: string }>
    }
    const streams = Array.isArray(parsed.streams) ? parsed.streams : []
    if (streams.length === 0) return { kind: 'badHeader' }
    const durationSec = Number(parsed.format?.duration)
    return {
      kind: 'ok',
      durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : undefined
    }
  } catch (error) {
    const text = stderrOf(error)
    if (/ffprobe|ENOENT|not found/i.test(text) && /spawn/i.test(text))
      return { kind: 'unavailable' }
    return { kind: 'badHeader' }
  }
}

const decodeForIntegrity = async (
  filePath: string,
  ffmpegPath: string,
  declaredDurationSec?: number
): Promise<IntegrityResult> => {
  try {
    const { stdout, stderr } = await execFileAsync(
      ffmpegPath,
      [
        '-nostdin',
        '-v',
        'error',
        '-i',
        filePath,
        '-map',
        '0:a:0',
        '-progress',
        'pipe:1',
        '-nostats',
        '-f',
        'null',
        '-'
      ],
      { windowsHide: true, timeout: DECODE_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 }
    )
    const errText = String(stderr || '')
    // 退出码为 0 时，stderr 里偶发的编码器提示不当作损坏。
    if (errText.trim() && looksLikeChecksumFailure(errText)) {
      return { ok: false, reason: 'checksumFailed', cacheable: true }
    }
    const decodedSec = readDecodedSeconds(String(stdout || ''))
    if (
      declaredDurationSec !== undefined &&
      decodedSec !== null &&
      isDurationShortfall(declaredDurationSec, decodedSec)
    ) {
      return { ok: false, reason: 'truncated', cacheable: true }
    }
    return { ok: true, cacheable: true }
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { killed?: boolean; code?: string | number }
    if (err.killed) {
      // 超时或被中断：不当作损坏，也不缓存，下次再检。
      return { ok: true, cacheable: false }
    }
    const text = stderrOf(error)
    if (looksLikeChecksumFailure(text))
      return { ok: false, reason: 'checksumFailed', cacheable: true }
    if (looksLikeTruncated(text)) return { ok: false, reason: 'truncated', cacheable: true }
    if (looksLikeBadHeader(text)) return { ok: false, reason: 'badHeader', cacheable: true }
    return { ok: false, reason: 'decodeFailed', cacheable: true }
  }
}

/**
 * 曲库体检：检查本地音频是否可读、头是否完好、能否完整解码。
 * 没有随包 ffmpeg 时只做磁盘级判断，不解码，避免整库误报。
 */
export async function checkLocalFileIntegrity(
  filePath: string,
  knownSize?: number
): Promise<IntegrityResult> {
  let size = knownSize
  try {
    if (size === undefined) {
      size = (await stat(filePath)).size
    } else {
      await access(filePath, constants.R_OK)
    }
  } catch {
    return { ok: false, reason: 'unreadable', cacheable: true }
  }
  if (!size || size <= 0) return { ok: false, reason: 'empty', cacheable: true }

  const ffmpegPath = resolveFfmpegPath()
  // 没有解码器时无法确认完好，不当成可缓存的“健康”。
  if (!ffmpegPath) return { ok: true, cacheable: false }

  const ffprobePath = resolveFfprobePath()
  let declaredDurationSec: number | undefined
  if (ffprobePath) {
    const probe = await probeHeader(filePath, ffprobePath)
    if (probe.kind === 'badHeader') return { ok: false, reason: 'badHeader', cacheable: true }
    if (probe.kind === 'ok') declaredDurationSec = probe.durationSec
  }

  return decodeForIntegrity(filePath, ffmpegPath, declaredDurationSec)
}

/** 仅供单测：导出时长判定与文案归类。 */
export const __corruptCheckTest = {
  isDurationShortfall,
  looksLikeChecksumFailure,
  looksLikeTruncated,
  looksLikeBadHeader,
  readDecodedSeconds,
  resolveFfmpegPath,
  resolveFfprobePath
}
