import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { encodeInterleavedPcmToWavBytes } from '../../../shared/audioEditPcm'
import type { CueAuditionClip } from '../../../shared/duplicateCueMerge'
import { resolveBundledFfmpegPath } from '../../ffmpeg'

import {
  buildUnifiedDisplayWaveformDetailFromPersistedMixxx,
  UNIFIED_DISPLAY_WAVEFORM_DETAIL_RATE
} from '../../../shared/unifiedDisplayWaveform'
import { buildWaveformSurfaceCacheDataFromUnifiedDisplay } from '../../../shared/waveformSurfaceCache'

const exec = promisify(execFile)
const rate = 44100
const channels = 2
export async function decodeCueAudition(
  filePath: string,
  cueSec: number,
  loopEnd?: number
): Promise<CueAuditionClip> {
  const start = Math.max(0, cueSec - 1.5)
  const length = cueSec + 4.5 - start
  const { stdout } = await exec(
    resolveBundledFfmpegPath(),
    [
      '-nostdin',
      '-v',
      'error',
      '-xerror',
      '-ss',
      String(start),
      '-i',
      filePath,
      '-t',
      String(length),
      '-map',
      '0:a:0',
      '-ar',
      String(rate),
      '-ac',
      String(channels),
      '-f',
      'f32le',
      'pipe:1'
    ],
    { encoding: 'buffer', maxBuffer: rate * channels * 4 * 7, timeout: 15000, windowsHide: true }
  )
  const samples = new Float32Array(
    stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.byteLength)
  )
  const duration = samples.length / (rate * channels)
  if (!duration || cueSec - start > duration + 0.001) throw Error('cue-outside-audio')
  const { computeMixxxWaveformWithRate } =
    require('rust_package') as typeof import('rust_package/index')
  const bands = computeMixxxWaveformWithRate(
    stdout,
    rate,
    channels,
    UNIFIED_DISPLAY_WAVEFORM_DETAIL_RATE
  )
  const detail = buildUnifiedDisplayWaveformDetailFromPersistedMixxx(bands)
  const waveform = buildWaveformSurfaceCacheDataFromUnifiedDisplay(detail)?.listPreview
  if (!waveform) throw Error('cue-waveform-unavailable')
  return {
    wav: encodeInterleavedPcmToWavBytes(samples, rate, channels),
    waveform,
    start,
    duration,
    cueSec,
    loopEnd
  }
}
