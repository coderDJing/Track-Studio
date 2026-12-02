import { execFile } from 'node:child_process'
import { open, rm } from 'node:fs/promises'
import { promisify } from 'node:util'
import { resolveBundledFfmpegPath } from '../ffmpeg'

const execFileAsync = promisify(execFile)

async function streamInfo(file: string) {
  const handle = await open(file, 'r')
  try {
    const header = Buffer.alloc(42)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    if (
      bytesRead !== header.length ||
      header.toString('ascii', 0, 4) !== 'fLaC' ||
      (header[4] & 127) !== 0 ||
      header.readUIntBE(5, 3) !== 34
    )
      return null
    // STREAMINFO packs sample rate, channels, bit depth and sample count into
    // eight bytes, followed by the MD5 of the original interleaved PCM samples.
    const descriptor = header.readBigUInt64BE(18)
    const samples = Number(descriptor & 0xfffffffffn)
    const rate = Number(descriptor >> 44n)
    if (!samples || !rate || !header.subarray(26, 42).some(Boolean)) return null
    return { signature: header.subarray(18, 42), seconds: samples / rate }
  } finally {
    await handle.close()
  }
}

export async function restoreLossless(input: string, output: string, key: string, seconds: number) {
  const decrypted = input + '.decoded'
  try {
    const { decryptQqMusicFlac } = require('rust_package') as typeof import('rust_package')
    if (!(await decryptQqMusicFlac(input, decrypted, key))) return false
    const original = await streamInfo(decrypted)
    if (!original || Math.abs(original.seconds - seconds) > 2) return false
    // Some QQ files contain extra bytes after the final FLAC frame. FFmpeg can
    // read all samples. Accept its rewritten stream only on an exact PCM match.
    const encoded = await execFileAsync(
      resolveBundledFfmpegPath(),
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        '-f',
        'flac',
        '-i',
        decrypted,
        '-map',
        '0:a:0',
        '-c:a',
        'flac',
        '-f',
        'flac',
        output
      ],
      { windowsHide: true, timeout: 180_000 }
    ).catch((error: { code?: unknown; stderr?: string }) => {
      if (
        typeof error.code === 'number' &&
        /invalid data|no streams|decoding error/i.test(error.stderr ?? '')
      )
        return null
      throw error
    })
    if (!encoded) return false
    const restored = await streamInfo(output)
    return !!restored && restored.signature.equals(original.signature)
  } finally {
    await rm(decrypted, { force: true })
  }
}
