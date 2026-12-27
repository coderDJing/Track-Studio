import { execFile } from 'node:child_process'
import { realpath, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { promisify } from 'node:util'
import {
  SET_TRANSITION_CHANNELS,
  SET_TRANSITION_CLIP_SECONDS,
  SET_TRANSITION_RATE,
  type SetTransitionClips
} from '../../shared/setTransitionAudition'
import { resolveBundledFfmpegPath } from '../ffmpeg'
import { registerChildProcess } from './childProcessRegistry'

const exec = promisify(execFile)
const bytesPerFrame = SET_TRANSITION_CHANNELS * Float32Array.BYTES_PER_ELEMENT
const bytesPerSecond = SET_TRANSITION_RATE * bytesPerFrame

function requireLocalPath(file: string) {
  if (!isAbsolute(file) || /^[\\/]{2}/.test(file)) throw Error('audition-local-file-required')
}

async function decodeClip(file: string, tail: boolean, signal: AbortSignal) {
  signal.throwIfAborted()
  requireLocalPath(file)
  const resolved = await realpath(file)
  requireLocalPath(resolved)
  if (!(await stat(resolved)).isFile()) throw Error('audition-local-file-required')
  signal.throwIfAborted()

  // 尾段预留编码器填充。让它读到 EOF，若文件不支持定位则由 maxBuffer 中止，
  // 避免把错误截取的开头当成尾段播放。
  const limit = SET_TRANSITION_CLIP_SECONDS + (tail ? 2 : 0)
  const task = exec(
    resolveBundledFfmpegPath(),
    [
      '-nostdin',
      '-v',
      'error',
      '-xerror',
      '-protocol_whitelist',
      'file',
      ...(tail ? ['-sseof', String(-SET_TRANSITION_CLIP_SECONDS - 1)] : []),
      '-i',
      resolved,
      ...(tail ? [] : ['-t', String(limit)]),
      '-map',
      '0:a:0',
      '-ar',
      String(SET_TRANSITION_RATE),
      '-ac',
      String(SET_TRANSITION_CHANNELS),
      '-f',
      'f32le',
      'pipe:1'
    ],
    {
      encoding: 'buffer',
      timeout: 15000,
      windowsHide: true,
      maxBuffer: bytesPerSecond * limit,
      signal
    }
  )
  registerChildProcess(task.child, 'set-transition-audition')
  const { stdout } = await task
  signal.throwIfAborted()
  if (!stdout.length || stdout.length % bytesPerFrame) throw Error('audition-invalid-audio')
  const length = Math.min(stdout.length, bytesPerSecond * SET_TRANSITION_CLIP_SECONDS)
  const offset = stdout.byteOffset + (tail ? stdout.length - length : 0)
  return new Float32Array(stdout.buffer.slice(offset, offset + length))
}

export async function decodeSetTransition(
  outgoingPath: string,
  incomingPath: string,
  signal: AbortSignal
): Promise<SetTransitionClips> {
  const pair = new AbortController()
  const combined = AbortSignal.any([signal, pair.signal])
  try {
    const [outgoing, incoming] = await Promise.all([
      decodeClip(outgoingPath, true, combined),
      decodeClip(incomingPath, false, combined)
    ])
    return { outgoing, incoming }
  } finally {
    pair.abort()
  }
}
