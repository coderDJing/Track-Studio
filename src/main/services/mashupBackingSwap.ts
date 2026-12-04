import { createHash, randomUUID } from 'node:crypto'
import { open, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import store from '../store'
import {
  backingSwapFrames,
  blendBacking,
  readBackingSwap,
  type BackingSwap
} from '../../shared/mixtapeBackingSwap'

// Both inputs are the immutable, aligned stereo float WAVs produced by storeMashupPart.
// Materializing the blend keeps sample playback, waveform, solo and export on the same audio.
export async function renderStoredBackingSwap(raw: BackingSwap) {
  if (!store.databaseDir) throw Error('MIXTAPE_PROJECT_UNAVAILABLE')
  const dir = path.join(store.databaseDir, 'mixtape-assets')
  const paths = [raw?.fromPath, raw?.toPath]
  if (raw?.bass !== undefined) paths.push(raw.bass?.fromPath, raw.bass?.toPath)
  for (const file of paths)
    if (
      typeof file !== 'string' ||
      path.dirname(file) !== dir ||
      !/^instrumental-[0-9a-f]{64}\.wav$/.test(path.basename(file))
    )
      throw Error('MIXTAPE_INVALID_MATCH')
  const files: Awaited<ReturnType<typeof open>>[] = []
  const temp = path.join(dir, randomUUID() + '.tmp')
  try {
    for (const file of paths) files.push(await open(file, 'r'))
    const headers = await Promise.all(
      files.map(async (file) => {
        const header = Buffer.alloc(44)
        if (
          (await file.read(header, 0, 44, 0)).bytesRead !== 44 ||
          header.toString('ascii', 8, 16) !== 'WAVEfmt ' ||
          header.readUInt16LE(20) !== 3 ||
          header.readUInt16LE(22) !== 2 ||
          header.readUInt16LE(34) !== 32 ||
          header.toString('ascii', 36, 40) !== 'data' ||
          (await file.stat()).size !== 44 + header.readUInt32LE(40)
        )
          throw Error('MIXTAPE_INVALID_PCM')
        return header
      })
    )
    if (!headers.every((header) => header.equals(headers[0]))) throw Error('MIXTAPE_INVALID_PCM')
    const rate = headers[0].readUInt32LE(24),
      frames = headers[0].readUInt32LE(40) / 8
    const swap = readBackingSwap(raw, frames / rate)
    if (!swap || !Number.isInteger(frames)) throw Error('MIXTAPE_INVALID_MATCH')
    const window = backingSwapFrames(swap.beats, swap.beat, rate)
    const output = await open(temp, 'wx')
    files.push(output)
    const hash = createHash('sha256').update(headers[0])
    await output.writeFile(headers[0])
    const blocks = paths.map(() => Buffer.alloc(65536 * 8))
    for (let start = 0; start < frames; start += 65536) {
      const length = Math.min(frames - start, 65536) * 8
      await Promise.all(
        blocks.map(async (block, i) => {
          let read = 0
          while (read < length) {
            const { bytesRead } = await files[i].read(
              block,
              read,
              length - read,
              44 + start * 8 + read
            )
            if (!bytesRead) throw Error('MIXTAPE_INVALID_PCM')
            read += bytesRead
          }
        })
      )
      const [from, to, fromBass, toBass] = blocks.map(
        (b) => new Float32Array(b.buffer, b.byteOffset, length / 4)
      )
      blendBacking(from, to, from, window, start, 2, swap.bass && { from: fromBass, to: toBass })
      const result = blocks[0].subarray(0, length)
      hash.update(result)
      await output.writeFile(result)
    }
    await Promise.all(files.map((file) => file.close()))
    files.length = 0
    const filePath = path.join(dir, 'instrumental-' + hash.digest('hex') + '.wav')
    await rename(temp, filePath)
    return filePath
  } finally {
    await Promise.all(files.map((f) => f.close()))
    await rm(temp, { force: true })
  }
}
