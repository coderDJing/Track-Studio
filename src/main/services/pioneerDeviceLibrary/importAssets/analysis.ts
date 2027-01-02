import path from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import type { StructureAudioPcm } from 'rust_package'
import { analyzeBeatGridWithBeatThisSlidingWindowsFromPcm } from '../../../workers/beatThisAnalyzer'
import { isNoBpmBeatGridResultError } from '../../keyAnalysis/types'
import { analysisPcmBeats, usesAnalysisPcm } from '../../structurePcmGrid'
import { convertDynamicTimelineGridMapToAudio } from '../../../../shared/dynamicBeatGridCoordinates'
import {
  createSongBeatGridMapV2FromFixedGrid,
  createSongBeatGridRuntimeV2,
  type SongBeatGridMapV2
} from '../../../../shared/songBeatGridMapV2'
import type { TimedBeat } from '../../../../shared/songStructureEngine/beatGridInput'
import { normalizeCamelotKey } from '../../../../shared/keyDisplay'
import { createPhrase } from './phrase'
import { composeUsbImportFamily } from './container'
import type { ImportAssetJob, ImportAssetResult } from './types'

export function usbImportBeats(map: SongBeatGridMapV2, rate: number, frames: number) {
  const runtime = createSongBeatGridRuntimeV2(map, frames / rate)
  const beats: TimedBeat[] = []
  for (const line of runtime?.lines ?? []) {
    const sample = Math.round(line.sec * rate)
    if (sample >= frames - 1) break
    const offset = map.clips[line.clipIndex].downbeatBeatOffset
    const index = (line.clipBeatIndex - offset) % 4
    beats.push({
      timeMicros: Math.floor((sample * 1000000) / rate),
      position: ([1, 2, 3, 4] as const)[(index + 4) % 4],
      bpm: line.bpm
    })
  }
  return beats
}

async function measure(
  job: ImportAssetJob,
  audio: StructureAudioPcm,
  dsp: typeof import('rust_package')
) {
  const { samples, rate } = audio
  const duration = samples.length / (2 * rate)
  const stored = job.grid?.beatGridMap
  let map = stored
  const local = stored && usesAnalysisPcm(job.source, stored)
  if (stored && !local) {
    const offset = job.grid?.timeBasisOffsetMs ?? 0
    const converted = convertDynamicTimelineGridMapToAudio({
      beatGridMap: stored,
      audioDurationSec: duration,
      timeBasisOffsetMs: offset,
      timelineDurationSec: duration + offset / 1000
    })
    if (converted.status === 'error') throw new Error('无法转换音频网格 ' + converted.reason)
    map = converted.map
  }
  let key = job.key
  if ((!map || !key) && duration >= 8 && samples.some((v) => v !== 0)) {
    const fragment = samples.subarray(0, rate * 2 * 120)
    const pcm = Float32Array.from(fragment, (n) => n / 32768)
    const pcmData = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)
    if (!key) {
      const result = dsp.analyzeKeyFromPcm(pcmData, rate, 2, true)
      if (result.error) throw new Error(result.error)
      key = normalizeCamelotKey(result.keyText)
    }
    if (!map) {
      try {
        const estimate = await analyzeBeatGridWithBeatThisSlidingWindowsFromPcm({
          pcmData,
          sampleRate: rate,
          channels: 2,
          sourceFilePath: job.source
        })
        map = createSongBeatGridMapV2FromFixedGrid(estimate)
        if (!map) throw new Error('节拍分析返回了无效网格')
      } catch (error) {
        if (!(error instanceof Error && isNoBpmBeatGridResultError(error.message))) throw error
      }
    }
  }
  // A missing grid is analysed directly on the USB PCM above and needs no shift.
  const beats =
    stored && local
      ? analysisPcmBeats(
          job.source,
          stored,
          job.grid?.timeBasisOffsetMs ?? 0,
          audio,
          dsp.decodeAudioFileNativePcm
        ).beats
      : map
        ? usbImportBeats(map, rate, samples.length / 2)
        : []
  const tempo = beats.length ? (job.grid?.bpm ?? beats[0].bpm) : 0
  return { beats, key, tempo }
}

export async function analyzeUsbImportSong(job: ImportAssetJob): Promise<ImportAssetResult> {
  const dsp = require('rust_package') as typeof import('rust_package')
  const audio = dsp.decodeStructureAudio(job.source)
  const { beats, key, tempo } = await measure(job, audio, dsp)
  const waves = dsp.computeUsbWaveforms(audio.samples, audio.rate)
  // New USB analysis combines Key and Phrase. Keep the final key for the library only.
  const phrase = createPhrase(beats, audio, dsp, { mode: 'analyze' }, tempo)
  const extension = path.extname(job.source).toLowerCase()
  const duration = audio.samples.length / (2 * audio.rate)
  for (const cue of [...job.hotCues, ...job.memoryCues]) {
    if (cue.sec >= duration || (cue.loopEndSec ?? 0) > duration)
      throw new Error('Cue 或 Loop 超出音频时长')
  }
  const files = composeUsbImportFamily({
    ...job,
    waves,
    beats,
    phrase,
    mpeg: extension === '.mp3' ? await readFile(job.source) : undefined,
    flac: extension === '.flac' ? await readFile(job.source) : undefined
  })
  const write = async (extension: string, bytes: Buffer) => {
    const file = path.join(job.folder, 'ANLZ0000.' + extension)
    await writeFile(file, bytes, { flag: 'wx' })
    return file
  }
  return {
    dat: await write('DAT', files.dat),
    ext: await write('EXT', files.ext),
    twoEx: await write('2EX', files.twoEx),
    bpm: Math.round(tempo * 100),
    key,
    beats: beats.length,
    hasPhrase: !!phrase
  }
}
