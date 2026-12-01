import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolveBundledFfmpegPath } from '../../ffmpeg'

const exec = promisify(execFile)
// Compare decoded time (including codec priming) over the whole recording.
// Zero-lag windows admit lossy re-encodes while rejecting edits and shifted starts.
export async function decodeCueTimeline(filePath: string) {
  const { stdout } = await exec(
    resolveBundledFfmpegPath(),
    [
      '-nostdin',
      '-v',
      'error',
      '-xerror',
      '-i',
      filePath,
      '-map',
      '0:a:0',
      '-ac',
      '1',
      '-ar',
      '2000',
      '-f',
      's16le',
      'pipe:1'
    ],
    { encoding: 'buffer', windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 120000 }
  )
  return stdout
}

export function alignedCueTimelines(left: Buffer, right: Buffer) {
  if (!left.length || !right.length || Math.abs(left.length - right.length) > 8) return false
  const end = Math.min(left.length, right.length)
  let audible = false
  for (let start = 0; start < end; start += 400) {
    let a = 0,
      b = 0,
      dot = 0
    const stop = Math.min(start + 400, end)
    for (let i = start; i + 1 < stop; i += 2) {
      const x = left.readInt16LE(i),
        y = right.readInt16LE(i)
      a += x * x
      b += y * y
      dot += x * y
    }
    if (Math.max(a, b) < ((stop - start) / 2) * 32 ** 2) continue
    if (dot <= 0 || dot * dot < 0.97 ** 2 * a * b) return false
    audible = true
  }
  return audible
}
