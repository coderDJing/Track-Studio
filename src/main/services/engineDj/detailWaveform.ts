import { decodeAudioShared } from '../audioDecodePool'
import { engineAudioForAnalysis } from './runtime'
import { UNIFIED_DISPLAY_WAVEFORM_DETAIL_RATE } from '../../../shared/unifiedDisplayWaveform'
import type { MixxxWaveformBand } from '../../waveformCodec'

function peak(band: MixxxWaveformBand, start: number, end: number) {
  let value = 0
  for (let i = start; i < end; i++) value = Math.max(value, band.peakLeft[i], band.peakRight[i])
  return value
}

// The export contains a fixed-size overview. Zoomed decks need peaks at audio time resolution.
export async function engineDetailWaveforms(root: string, paths: string[]) {
  const items = []
  for (const analyzePath of new Set(paths)) {
    const audio = engineAudioForAnalysis(root, analyzePath)
    const { mixxxWaveformData: data } = await decodeAudioShared(audio, {
      needWaveform: true,
      waveformTargetRate: UNIFIED_DISPLAY_WAVEFORM_DETAIL_RATE,
      analyzeKey: false
    })
    if (!data) throw new Error('无法生成 Engine DJ 歌曲的详细波形')
    const { all, low, mid, high } = data.bands
    // Match the 150 Hz detail grid used by the device-library deck.
    const frames = all.peakLeft.length
    const count = Math.min(frames, Math.ceil(data.duration * 150))
    const columns = Array.from({ length: count }, (_, i) => {
      const start = Math.floor((i * frames) / count)
      const end = Math.floor(((i + 1) * frames) / count)
      return {
        height: peak(all, start, end),
        colorR: peak(low, start, end),
        colorG: peak(mid, start, end),
        colorB: peak(high, start, end)
      }
    })
    items.push({
      analyzePath,
      data: { style: 'rgb', detailRate: columns.length / data.duration, columns }
    })
  }
  return { drivePath: root, items }
}
