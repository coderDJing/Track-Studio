import { mixtapeWavCodecs } from '../../shared/mixtapeWav'
import type { MixtapeStreamDestination } from '../../shared/mixtapeStudioExport'
import { open, mkdtemp, mkdir, rename, rm, type FileHandle } from 'node:fs/promises'
import { buildMixCueSheet } from '../../shared/mixtapeCueSheet'
import { basename, join, isAbsolute } from 'node:path'
import { resolveOutputFilePath } from './mixtapeOutput'
import { ensureExecutableOnMac, resolveBundledFfmpegPath } from '../ffmpeg'
import { runProcess } from './mixtapeStemSeparationShared'
import { MixtapeStudioLimiter } from '../../shared/mixtapeStudioLimiter'

const blockFrames = 65536

async function readBlock(file: FileHandle, block: Buffer, position: number) {
  let offset = 0
  while (offset < block.length) {
    const { bytesRead } = await file.read(block, offset, block.length - offset, position + offset)
    if (!bytesRead) throw Error('MIXTAPE_SHORT_READ')
    offset += bytesRead
  }
}
async function writeBlock(file: FileHandle, block: Buffer, position: number) {
  let offset = 0
  while (offset < block.length) {
    const { bytesWritten } = await file.write(
      block,
      offset,
      block.length - offset,
      position + offset
    )
    if (!bytesWritten) throw Error('MIXTAPE_SHORT_WRITE')
    offset += bytesWritten
  }
}

async function writeLimitedMaster(
  source: FileHandle,
  target: string,
  rate: number,
  frames: number,
  check: () => void
) {
  const limiter = new MixtapeStudioLimiter(rate)
  const file = await open(target, 'wx')
  const scratch = Buffer.alloc(blockFrames * 8)
  const total = frames + limiter.latency
  try {
    for (let frame = 0; frame < total; frame += blockFrames) {
      check()
      const count = Math.min(blockFrames, total - frame)
      const real = Math.max(0, Math.min(count, frames - frame))
      if (real) await readBlock(source, scratch.subarray(0, real * 8), frame * 8)
      scratch.fill(0, real * 8, count * 8)
      limiter.processInterleaved(new Float32Array(scratch.buffer, scratch.byteOffset, count * 2))
      const trim = Math.max(0, limiter.latency - frame)
      if (trim < count) {
        await writeBlock(
          file,
          scratch.subarray(trim * 8, count * 8),
          (frame + trim - limiter.latency) * 8
        )
      }
    }
  } finally {
    await file.close()
  }
}

export async function startOutputStream(
  destination: MixtapeStreamDestination,
  rate: number,
  frames: number,
  comment?: string
) {
  if (
    !destination ||
    !isAbsolute(destination.outputPath) ||
    !destination.outputFilename?.trim() ||
    (destination.bitDepth !== undefined &&
      !Object.hasOwn(mixtapeWavCodecs, destination.bitDepth)) ||
    !['wav', 'mp3'].includes(destination.outputFormat) ||
    !Number.isInteger(rate) ||
    rate < 8000 ||
    rate > 192000 ||
    !Number.isSafeInteger(frames) ||
    frames <= 0 ||
    frames > rate * 86400
  )
    throw Error('MIXTAPE_INVALID_OUTPUT')
  await mkdir(destination.outputPath, { recursive: true })
  const dir = await mkdtemp(join(destination.outputPath, '.frkb-mix-'))
  const path = join(dir, 'master.f32')
  const file = await open(path, 'wx+').catch(async (error) => {
    await rm(dir, { recursive: true, force: true })
    throw error
  })
  try {
    await file.truncate(frames * 8)
  } catch (error) {
    await file.close()
    await rm(dir, { recursive: true, force: true })
    throw error
  }
  const controller = new AbortController()
  const check = () => {
    if (controller.signal.aborted) throw Error('mixtape.outputCancelled')
  }
  let scanned = false
  return {
    abort: () => controller.abort(),
    async add(frame: number, samples: Float32Array) {
      check()
      if (
        scanned ||
        !Number.isInteger(frame) ||
        frame < 0 ||
        !(samples instanceof Float32Array) ||
        samples.length % 2 ||
        !samples.length ||
        samples.length > blockFrames * 2 ||
        frame + samples.length / 2 > frames
      )
        throw Error('MIXTAPE_INVALID_OUTPUT_BLOCK')
      const block = Buffer.alloc(samples.byteLength)
      await readBlock(file, block, frame * 8)
      const previous = new Float32Array(block.buffer, block.byteOffset, samples.length)
      for (let i = 0; i < samples.length; i++) previous[i] += samples[i]
      await writeBlock(file, block, frame * 8)
    },
    async peak() {
      let peak = 0,
        peakFrame = 0
      const scratch = Buffer.alloc(blockFrames * 8)
      for (let frame = 0; frame < frames; frame += blockFrames) {
        check()
        const block = scratch.subarray(0, Math.min(blockFrames, frames - frame) * 8)
        await readBlock(file, block, frame * 8)
        const samples = new Float32Array(block.buffer, block.byteOffset, block.length / 4)
        for (let i = 0; i < samples.length; i++) {
          const value = Math.abs(samples[i])
          if (!Number.isFinite(value)) throw Error('MIXTAPE_INVALID_MASTER_SAMPLE')
          if (value > peak) {
            peak = value
            peakFrame = frame + Math.floor(i / 2)
          }
        }
      }
      scanned = true
      return { peak, sec: peakFrame / rate }
    },
    async finish(limiter: boolean | 'studio') {
      check()
      if (!scanned) throw Error('MIXTAPE_OUTPUT_NOT_SCANNED')
      const { outputFormat, outputPath, outputFilename, bitDepth } = destination
      const encoded = join(dir, 'render.' + outputFormat),
        ffmpeg = resolveBundledFfmpegPath()
      const input = limiter === 'studio' ? join(dir, 'limited.f32') : path
      if (limiter === 'studio') await writeLimitedMaster(file, input, rate, frames, check)
      await ensureExecutableOnMac(ffmpeg)
      await runProcess(
        ffmpeg,
        [
          '-v',
          'error',
          '-f',
          'f32le',
          '-ar',
          String(rate),
          '-ac',
          '2',
          '-i',
          input,
          ...(comment ? ['-metadata', `comment=${comment}`] : []),
          ...(limiter === true ? ['-af', 'alimiter=limit=0.98855:level=0:latency=1'] : []),
          ...(outputFormat === 'mp3'
            ? ['-c:a', 'libmp3lame', '-b:a', '320k']
            : ['-c:a', mixtapeWavCodecs[bitDepth ?? 16], '-rf64', 'auto']),
          encoded
        ],
        { signal: controller.signal }
      )
      const chapters = outputFormat === 'wav' ? destination.chapters : undefined
      for (;;) {
        check()
        const target = await resolveOutputFilePath(
          outputPath,
          outputFilename,
          outputFormat,
          !!chapters?.length
        )
        const cue = target.slice(0, -4) + '.cue'
        const content = chapters?.length ? buildMixCueSheet(basename(target), chapters) : ''
        try {
          const reservation = await open(target, 'wx')
          await reservation.close()
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue
          throw err
        }
        let ownsCue = false
        try {
          if (content) {
            const handle = await open(cue, 'wx')
            ownsCue = true
            try {
              await handle.writeFile(content)
            } finally {
              await handle.close()
            }
          }
          check()
          await rename(encoded, target)
          return target
        } catch (err) {
          if (ownsCue) await rm(cue, { force: true })
          await rm(target, { force: true })
          if (!ownsCue && (err as NodeJS.ErrnoException).code === 'EEXIST') continue
          throw err
        }
      }
    },
    async close() {
      await file.close()
      await rm(dir, { recursive: true, force: true })
    }
  }
}
