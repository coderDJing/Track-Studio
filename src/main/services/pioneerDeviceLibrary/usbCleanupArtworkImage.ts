import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { resolveBundledFfmpegPath } from '../../ffmpeg'

const maxBytes = 16 * 1024 * 1024
const maxPixels = 25_000_000
const pngStart = Buffer.from('89504e470d0a1a0a', 'hex')
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex')
const invalidImage = '请选择完整的 JPEG 或 PNG 封面（不超过 16 MB、2500 万像素）'

function checkLocalFile(file: string) {
  if (!path.isAbsolute(file) || /^[\\/]{2}/.test(file)) throw new Error('请选择本地文件')
}

function imageCodec(bytes: Buffer) {
  if (bytes.length < 32 || bytes.length > maxBytes) return
  if (bytes.readUIntBE(0, 3) === 0xffd8ff && bytes.readUInt16BE(bytes.length - 2) === 0xffd9)
    return 'mjpeg'
  if (
    bytes.subarray(0, 8).equals(pngStart) &&
    bytes.subarray(-12).equals(pngEnd) &&
    bytes.toString('latin1', 12, 16) === 'IHDR'
  ) {
    const pixels = bytes.readUInt32BE(16) * bytes.readUInt32BE(20)
    if (pixels > 0 && pixels <= maxPixels) return 'png'
  }
}

export async function readEmbeddedArtwork(absoluteFile: string): Promise<Buffer | null> {
  checkLocalFile(absoluteFile)
  const { parseFile } = await import('music-metadata')
  const metadata = await parseFile(absoluteFile, {
    duration: false,
    skipCovers: false,
    maxMemoryAllocation: maxBytes + 1024 * 1024
  }).catch(() => null)
  const pictures = metadata?.common.picture ?? []
  const front = pictures.filter((p) =>
    /^(?:front|cover|cover(?: art)? \(front\))$/i.test(p.type ?? '')
  )
  const candidates = front.length
    ? front
    : pictures.filter((p) => !p.type || /^other$/i.test(p.type))
  const first = candidates[0]?.data
  if (!first?.length || first.length > maxBytes) return null
  const bytes = Buffer.from(first)
  // Some containers repeat the same image. Never choose between distinct covers silently.
  if (!imageCodec(bytes) || candidates.some((p) => !bytes.equals(p.data))) return null
  return bytes
}

export async function readPickedArtwork(absoluteFile: string): Promise<Buffer> {
  checkLocalFile(absoluteFile)
  const before = await fs.lstat(absoluteFile, { bigint: true })
  if (!before.isFile() || before.size < 32n || before.size > maxBytes) throw new Error(invalidImage)
  const handle = await fs.open(absoluteFile, 'r')
  try {
    const bytes = Buffer.alloc(Number(before.size))
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) throw new Error(invalidImage)
      offset += bytesRead
    }
    const after = await handle.stat({ bigint: true })
    if (
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.size !== after.size ||
      before.mtimeNs !== after.mtimeNs ||
      !imageCodec(bytes)
    )
      throw new Error(invalidImage)
    return bytes
  } finally {
    await handle.close()
  }
}

function renderJpeg(bytes: Buffer, codec: 'mjpeg' | 'png', edge: number): Promise<Buffer> {
  // Explicit input codec and pipe-only transport. Flatten transparency against black
  // after fitting the full image into the device's square canvas.
  const filter = [
    '[0:v]scale=' +
      edge +
      ':' +
      edge +
      ':force_original_aspect_ratio=decrease:flags=lanczos,setsar=1,format=rgba[fg]',
    'color=c=black:s=' + edge + 'x' + edge + '[bg]',
    '[bg][fg]overlay=(W-w)/2:(H-h)/2:shortest=1:format=rgb,format=yuvj420p'
  ].join(';')
  const args = [
    '-nostdin',
    '-v',
    'error',
    '-xerror',
    '-max_alloc',
    '134217728',
    '-protocol_whitelist',
    'pipe',
    '-threads',
    '1',
    '-max_pixels',
    String(maxPixels),
    '-err_detect',
    'crccheck+explode',
    '-f',
    'image2pipe',
    '-c:v',
    codec,
    '-i',
    'pipe:0',
    '-filter_complex_threads',
    '1',
    '-filter_complex',
    filter,
    '-frames:v',
    '1',
    '-c:v',
    'mjpeg',
    '-threads',
    '1',
    '-q:v',
    '2',
    '-f',
    'image2pipe',
    'pipe:1'
  ]
  return new Promise((resolve, reject) => {
    const child = execFile(
      resolveBundledFfmpegPath(),
      args,
      { encoding: 'buffer', windowsHide: true, timeout: 10000, maxBuffer: 512 * 1024 },
      (error, stdout, stderr) => {
        if (error?.code === 'ENOENT') reject(new Error('找不到随应用安装的 FFmpeg'))
        else if (error || stderr.length || imageCodec(stdout) !== 'mjpeg')
          reject(new Error(invalidImage))
        else resolve(stdout)
      }
    )
    child.stdin?.once('error', () => reject(new Error(invalidImage)))
    child.stdin?.end(bytes)
  })
}

export async function encodeUsbArtwork(bytes: Buffer): Promise<{ small: Buffer; medium: Buffer }> {
  const codec = imageCodec(bytes)
  if (!codec) throw new Error(invalidImage)
  // Decode one size at a time to bound peak memory for high-resolution artwork.
  const small = await renderJpeg(bytes, codec, 80)
  const medium = await renderJpeg(bytes, codec, 240)
  return { small, medium }
}
