import { masterGainRange } from '../../shared/mixtapeStudioExport'
import { mixtapeWavCodecs } from '../../shared/mixtapeWav'
import type { MixtapeStreamDestination } from '../../shared/mixtapeStudioExport'
import { open, mkdtemp, mkdir, rename, rm, writeFile, type FileHandle } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { buildMixCueSheet } from '../../shared/mixtapeCueSheet'
import { planMixtapeSplitTrackSlices } from '../../shared/mixtapeSplitTracks'
import {
  MIXTAPE_EXPORT_BUS_ORDER,
  isValidMixtapeExportBus,
  resolveMixtapeExportBusFileName,
  type MixtapeExportBusId
} from '../../shared/mixtapeExportBuses'
import {
  buildMixtapeVideoAssSubtitles,
  buildMixtapeVideoCoverSegments,
  buildMixtapeVideoFilterComplex
} from '../../shared/mixtapeVideoExport'
import { extractCoverOffMainThread } from './coverExtractionWorker'
import { basename, join, isAbsolute } from 'node:path'
import { resolveOutputFilePath } from './mixtapeOutput'
import { ensureExecutableOnMac, resolveBundledFfmpegPath } from '../ffmpeg'
import { runProcess } from './mixtapeStemSeparationShared'
import { StudioDynamics } from '../../shared/mixtapeStudioDynamics'
import type { MixtapeStudioMaster } from '../../shared/mixtapeStudioMaster'

import { launchVst } from './mixtapeVstProcess'
import {
  gateVstInput,
  vstWetCurve,
  activeVstSlot,
  nativeVstLanes,
  type VstSlot,
  type VstTempo
} from '../../shared/mixtapeVst'
const blockFrames = 65536

// Each insert owns one continuous pass over the already summed scratch file.
// Compensated output never overtakes the input cursor, so this is safe in place.
async function insertMasterEffect(
  file: FileHandle,
  slot: VstSlot,
  rate: number,
  frames: number,
  offset: number,
  bpm: number,
  tempo: VstTempo | undefined,
  signal: AbortSignal,
  check: () => void
) {
  check()
  const { installedVst, vstBinary } = await import('./mixtapeVstCatalog')
  const effect = await installedVst(slot.uid)
  check()
  const wetAt = vstWetCurve(slot)
  const host = launchVst(vstBinary(), 'render', effect.file, slot.uid, {
    rate,
    bpm,
    tempo,
    offset,
    state: slot.state,
    lanes: nativeVstLanes(slot)
  })
  const abort = () => host.close()
  signal.addEventListener('abort', abort)
  try {
    const { latency } = (await host.ready) as { latency: number }
    if (!Number.isSafeInteger(latency) || latency < 0 || latency > rate * 5)
      throw Error('Invalid VST3 latency')
    const block = Buffer.alloc(blockFrames * 8)
    const dry = Buffer.alloc(blockFrames * 8)
    for (let pos = 0; pos < frames + latency; pos += blockFrames) {
      check()
      const count = Math.min(blockFrames, frames + latency - pos)
      const source = Math.max(0, Math.min(count, frames - pos))
      if (source) await readBlock(file, block.subarray(0, source * 8), pos * 8)
      block.fill(0, source * 8)
      const input = new Float32Array(block.buffer, block.byteOffset, Math.ceil(count / 256) * 512)
      if (slot.range) gateVstInput(input, slot.range, (i) => offset + (pos + i) / rate)
      const wet = await host.process(input)
      const skip = Math.max(0, latency - pos)
      if (skip >= count) continue
      const dest = (pos + skip - latency) * 8
      const result = wet.subarray(skip * 2, count * 2)
      if (slot.mix !== 1 || wetAt) {
        const bytes = dry.subarray(0, result.byteLength)
        await readBlock(file, bytes, dest)
        const plain = new Float32Array(bytes.buffer, bytes.byteOffset, result.length)
        for (let i = 0; i < result.length; i += 2) {
          const amount = wetAt?.(offset + (pos + skip - latency + i / 2) / rate) ?? slot.mix
          for (let j = i; j < i + 2; j++)
            result[j] = amount ? plain[j] + (result[j] - plain[j]) * amount : plain[j]
        }
      }
      await writeBlock(file, Buffer.from(result.buffer, result.byteOffset, result.byteLength), dest)
    }
    host.finish()
  } catch (e) {
    host.close()
    check()
    throw Error('VST3: ' + slot.name, { cause: e })
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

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

async function writeProcessedMaster(
  source: FileHandle,
  limiter: StudioDynamics,
  target: string,
  frames: number,
  check: () => void
) {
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
    (destination.masterGainDb !== undefined &&
      (!Number.isFinite(destination.masterGainDb) ||
        destination.masterGainDb < masterGainRange.min ||
        destination.masterGainDb > masterGainRange.max)) ||
    (destination.bitDepth !== undefined &&
      !Object.hasOwn(mixtapeWavCodecs, destination.bitDepth)) ||
    !['wav', 'mp3', 'flac', 'mp4'].includes(destination.outputFormat) ||
    (destination.trimFrames !== undefined &&
      (!destination.trimFrames ||
        !Number.isSafeInteger(destination.trimFrames.start) ||
        !Number.isSafeInteger(destination.trimFrames.end) ||
        destination.trimFrames.start < 0 ||
        destination.trimFrames.start >= destination.trimFrames.end ||
        destination.trimFrames.end > frames ||
        !!destination.chapters?.length)) ||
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
  const trim = destination.trimFrames
  const masterGainDb = destination.masterGainDb ?? 0
  const busFiles = new Map<MixtapeExportBusId, { path: string; handle: FileHandle }>()
  async function ensureBusFile(bus: MixtapeExportBusId) {
    const existing = busFiles.get(bus)
    if (existing) return existing
    const busPath = join(dir, `bus-${bus}.f32`)
    const handle = await open(busPath, 'wx+')
    try {
      await handle.truncate(frames * 8)
    } catch (error) {
      await handle.close()
      throw error
    }
    const created = { path: busPath, handle }
    busFiles.set(bus, created)
    return created
  }
  async function accumulateBlock(targetFile: FileHandle, frame: number, samples: Float32Array) {
    const block = Buffer.alloc(samples.byteLength)
    await readBlock(targetFile, block, frame * 8)
    const previous = new Float32Array(block.buffer, block.byteOffset, samples.length)
    for (let i = 0; i < samples.length; i++) previous[i] += samples[i]
    await writeBlock(targetFile, block, frame * 8)
  }
  let scanned = false
  let processed: string | undefined
  return {
    abort: () => controller.abort(),
    async add(frame: number, samples: Float32Array, bus?: MixtapeExportBusId, busOnly = false) {
      check()
      if (
        scanned ||
        processed !== undefined ||
        !Number.isInteger(frame) ||
        frame < 0 ||
        !(samples instanceof Float32Array) ||
        samples.length % 2 ||
        !samples.length ||
        samples.length > blockFrames * 2 ||
        frame + samples.length / 2 > frames
      )
        throw Error('MIXTAPE_INVALID_OUTPUT_BLOCK')
      if (!busOnly) {
        await accumulateBlock(file, frame, samples)
      }
      if (
        (destination.exportBuses || destination.exportStemBuses) &&
        isValidMixtapeExportBus(bus)
      ) {
        const busFile = await ensureBusFile(bus)
        await accumulateBlock(busFile.handle, frame, samples)
      }
    },
    async peak(settings?: MixtapeStudioMaster, offset = 0, bpm = 120, tempo?: VstTempo) {
      const chain = settings?.vst?.filter(activeVstSlot) ?? []
      if (!Number.isFinite(offset) || Math.abs(offset) > 86400 || !(bpm > 0 && bpm <= 1000))
        throw Error('MIXTAPE_INVALID_OUTPUT')
      const signature = JSON.stringify([chain, offset, bpm, tempo])
      if (processed !== undefined && processed !== signature)
        throw Error('MIXTAPE_ALREADY_PROCESSED')
      if (processed === undefined) {
        processed = 'processing'
        for (const slot of chain)
          await insertMasterEffect(
            file,
            slot,
            rate,
            frames,
            offset,
            bpm,
            tempo,
            controller.signal,
            check
          )
        processed = signature
      }
      // Feed the compressor its preroll but only report peaks in the exported range.
      const dynamics =
        settings?.compressor?.enabled && !settings.limiter
          ? new StudioDynamics(rate, { ...settings, limiter: false }, masterGainDb)
          : undefined
      const scale = dynamics ? 1 : 10 ** (masterGainDb / 20)
      const first = trim?.start ?? 0
      let peak = 0,
        peakFrame = 0
      const scratch = Buffer.alloc(blockFrames * 8)
      const end = trim?.end ?? frames
      for (let frame = dynamics ? 0 : first; frame < end; frame += blockFrames) {
        check()
        const block = scratch.subarray(0, Math.min(blockFrames, end - frame) * 8)
        await readBlock(file, block, frame * 8)
        const samples = new Float32Array(block.buffer, block.byteOffset, block.length / 4)
        dynamics?.processInterleaved(samples)
        for (let i = Math.max(0, (first - frame) * 2); i < samples.length; i++) {
          const value = Math.abs(samples[i]) * scale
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
    async finish(limiter: boolean | 'studio', settings?: MixtapeStudioMaster) {
      check()
      if (!scanned) throw Error('MIXTAPE_OUTPUT_NOT_SCANNED')
      const { outputFormat, outputPath, outputFilename, bitDepth } = destination
      const encoded = join(dir, 'render.' + outputFormat),
        ffmpeg = resolveBundledFfmpegPath()
      const processMaster =
        limiter === 'studio' || settings?.compressor?.enabled || masterGainDb !== 0
      const input = processMaster ? join(dir, 'processed.f32') : path
      if (processMaster)
        await writeProcessedMaster(
          file,
          new StudioDynamics(rate, { ...settings, limiter: limiter === 'studio' }, masterGainDb),
          input,
          frames,
          check
        )
      const filters = [
        ...(limiter === true ? ['alimiter=limit=0.98855:level=0:latency=1'] : []),
        ...(trim
          ? ['atrim=start_sample=' + trim.start + ':end_sample=' + trim.end, 'asetpts=PTS-STARTPTS']
          : [])
      ]
      await ensureExecutableOnMac(ffmpeg)
      if (outputFormat === 'mp4') {
        const assPath = join(dir, 'overlay.ass')
        const effectiveFrames = trim ? trim.end - trim.start : frames
        const totalDurationSec = Math.max(0.5, effectiveFrames / rate)
        const mixTitle = outputFilename.replace(/\.(wav|mp3|flac|mp4)$/i, '') || 'Mixtape'
        const aspect = destination.videoOptions?.aspect ?? '16:9'
        const visualizer = destination.videoOptions?.visualizer ?? 'waveform'
        const theme = destination.videoOptions?.theme ?? 'cyberBlue'
        const watermark = destination.videoOptions?.watermark ?? ''
        const showCountdown = destination.videoOptions?.showCountdown !== false
        const customCoverRaw = String(destination.videoOptions?.customCoverPath || '').trim()
        const customCoverMode =
          destination.videoOptions?.customCoverMode === 'override' ? 'override' : 'fallback'

        const coverInputs: string[] = []
        const coverIndexByPath = new Map<string, number>()
        let customInputIndex: number | undefined
        if (
          customCoverRaw &&
          /\.(png|jpe?g|webp)$/i.test(customCoverRaw) &&
          existsSync(customCoverRaw)
        ) {
          customInputIndex = coverInputs.length + 1
          coverInputs.push(customCoverRaw)
          coverIndexByPath.set(customCoverRaw, customInputIndex)
        }

        const rawSources = (destination.videoCoverSources ?? [])
          .filter(
            (src) =>
              src &&
              typeof src.filePath === 'string' &&
              src.filePath.trim().length > 0 &&
              Number.isFinite(src.startSec) &&
              src.startSec < totalDurationSec
          )
          .sort((a, b) => a.startSec - b.startSec)

        const trackInputs: { startSec: number; inputIndex?: number }[] = []
        if (!(customInputIndex !== undefined && customCoverMode === 'override')) {
          for (let i = 0; i < rawSources.length; i += 1) {
            check()
            const src = rawSources[i]
            let inputIndex = coverIndexByPath.get(src.filePath)
            if (inputIndex === undefined && existsSync(src.filePath)) {
              if (/\.(png|jpe?g|webp)$/i.test(src.filePath)) {
                inputIndex = coverInputs.length + 1
                coverInputs.push(src.filePath)
                coverIndexByPath.set(src.filePath, inputIndex)
              } else {
                try {
                  const extracted = await extractCoverOffMainThread(src.filePath)
                  if (extracted?.data?.length) {
                    const ext = /png/i.test(extracted.format) ? 'png' : 'jpg'
                    const coverPath = join(dir, `cover-${coverInputs.length}.${ext}`)
                    await writeFile(coverPath, extracted.data)
                    inputIndex = coverInputs.length + 1
                    coverInputs.push(coverPath)
                    coverIndexByPath.set(src.filePath, inputIndex)
                  }
                } catch {
                  // Skip unreadable embedded cover without blocking export
                }
              }
            }
            trackInputs.push({ startSec: src.startSec, inputIndex })
          }
        }

        const coverSegments = buildMixtapeVideoCoverSegments({
          totalDurationSec,
          trackInputs,
          customInputIndex,
          customMode: customCoverMode
        })

        const assContent = buildMixtapeVideoAssSubtitles({
          mixTitle,
          totalDurationSec,
          chapters: destination.chapters,
          aspect,
          theme,
          watermark,
          hasCovers: coverSegments.length > 0,
          showCountdown
        })
        await writeFile(assPath, assContent, 'utf8')
        const filterComplex = buildMixtapeVideoFilterComplex({
          assFilePath: assPath,
          totalDurationSec,
          audioFilters: filters,
          aspect,
          visualizer,
          theme,
          covers: coverSegments
        })
        const coverInputArgs = coverInputs.flatMap((coverPath) => ['-loop', '1', '-i', coverPath])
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
            ...coverInputArgs,
            '-filter_complex',
            filterComplex,
            '-map',
            '[vout]',
            '-map',
            '[aout]',
            ...(comment ? ['-metadata', `comment=${comment}`] : []),
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '22',
            '-pix_fmt',
            'yuv420p',
            '-movflags',
            '+faststart',
            '-c:a',
            'aac',
            '-b:a',
            '256k',
            '-shortest',
            encoded
          ],
          { signal: controller.signal }
        )
      } else {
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
            ...(filters.length ? ['-af', filters.join(',')] : []),
            ...(outputFormat === 'mp3'
              ? ['-c:a', 'libmp3lame', '-b:a', '320k']
              : outputFormat === 'flac'
                ? ['-c:a', 'flac', '-sample_fmt', 's32', '-bits_per_raw_sample', '24']
                : ['-c:a', mixtapeWavCodecs[bitDepth ?? 16], '-rf64', 'auto']),
            encoded
          ],
          { signal: controller.signal }
        )
      }
      const chapters =
        outputFormat === 'wav' && destination.cueSheet !== false ? destination.chapters : undefined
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
          if (outputFormat !== 'mp4' && destination.splitTracks && destination.chapters?.length) {
            const albumName = basename(target).replace(/\.[^.]+$/, '')
            const slices = planMixtapeSplitTrackSlices({
              chapters: destination.chapters,
              sampleRate: rate,
              totalFrames: trim ? trim.end : frames,
              trimStartFrame: trim ? trim.start : 0,
              format: outputFormat,
              album: albumName
            })
            if (slices.length > 1) {
              const splitDir = target.replace(/\.[^.]+$/, '') + '-tracks'
              await mkdir(splitDir, { recursive: true })
              const codecArgs =
                outputFormat === 'mp3'
                  ? ['-c:a', 'libmp3lame', '-b:a', '320k']
                  : outputFormat === 'flac'
                    ? ['-c:a', 'flac', '-sample_fmt', 's32', '-bits_per_raw_sample', '24']
                    : ['-c:a', mixtapeWavCodecs[bitDepth ?? 16], '-rf64', 'auto']
              for (const slice of slices) {
                check()
                const sliceFilters = [
                  ...(limiter === true ? ['alimiter=limit=0.98855:level=0:latency=1'] : []),
                  `atrim=start_sample=${slice.startSample}:end_sample=${slice.endSample}`,
                  'asetpts=PTS-STARTPTS'
                ]
                const sliceOut = join(splitDir, slice.fileName)
                await runProcess(
                  ffmpeg,
                  [
                    '-v',
                    'error',
                    '-y',
                    '-f',
                    'f32le',
                    '-ar',
                    String(rate),
                    '-ac',
                    '2',
                    '-i',
                    input,
                    '-af',
                    sliceFilters.join(','),
                    '-metadata',
                    `title=${slice.title}`,
                    ...(slice.artist ? ['-metadata', `artist=${slice.artist}`] : []),
                    '-metadata',
                    `album=${slice.album}`,
                    '-metadata',
                    `track=${slice.index}/${slice.total}`,
                    ...codecArgs,
                    sliceOut
                  ],
                  { signal: controller.signal }
                )
              }
            }
          }
          if (
            outputFormat !== 'mp4' &&
            (destination.exportBuses || destination.exportStemBuses) &&
            busFiles.size > 0
          ) {
            const busDir = target.replace(/\.[^.]+$/, '') + '-stems'
            await mkdir(busDir, { recursive: true })
            const busCodecArgs =
              outputFormat === 'mp3'
                ? ['-c:a', 'libmp3lame', '-b:a', '320k']
                : outputFormat === 'flac'
                  ? ['-c:a', 'flac', '-sample_fmt', 's32', '-bits_per_raw_sample', '24']
                  : ['-c:a', mixtapeWavCodecs[bitDepth ?? 16], '-rf64', 'auto']
            const busFilters = [
              ...(masterGainDb !== 0 ? [`volume=${masterGainDb}dB`] : []),
              ...(trim
                ? [
                    'atrim=start_sample=' + trim.start + ':end_sample=' + trim.end,
                    'asetpts=PTS-STARTPTS'
                  ]
                : [])
            ]
            for (const busId of MIXTAPE_EXPORT_BUS_ORDER) {
              const busFile = busFiles.get(busId)
              if (!busFile) continue
              check()
              const busOut = join(busDir, resolveMixtapeExportBusFileName(busId, outputFormat))
              await runProcess(
                ffmpeg,
                [
                  '-v',
                  'error',
                  '-y',
                  '-f',
                  'f32le',
                  '-ar',
                  String(rate),
                  '-ac',
                  '2',
                  '-i',
                  busFile.path,
                  ...(busFilters.length ? ['-af', busFilters.join(',')] : []),
                  ...busCodecArgs,
                  busOut
                ],
                { signal: controller.signal }
              )
            }
          }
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
      for (const entry of busFiles.values()) {
        await entry.handle.close().catch(() => {})
      }
      busFiles.clear()
      await file.close()
      await rm(dir, { recursive: true, force: true })
    }
  }
}
