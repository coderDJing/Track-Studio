import {
  normalizeSongBeatGridMapV2,
  type SongBeatGridMapV2
} from '../../../shared/songBeatGridMapV2'

export function encodeSeratoBeatGrid(input: SongBeatGridMapV2 | undefined) {
  if (!input) return undefined
  const grid = normalizeSongBeatGridMapV2(input, { allowSingleClip: true })
  if (!grid) throw new Error('Serato 拍网无效。')
  const clips = grid.clips
  const data = Buffer.alloc(7 + 8 * clips.length)
  data[0] = 1
  data.writeUInt32BE(clips.length, 2)
  data[data.length - 1] = 0x37
  let ordinal = 0
  for (const [i, c] of clips.entries()) {
    const downbeat = c.anchorSec + (c.downbeatBeatOffset * 60) / c.bpm
    const position = i
      ? c.startSec
      : downbeat + (Math.max(0, Math.ceil((-downbeat * c.bpm) / 240)) * 240) / c.bpm
    const beatsFromDownbeat = ((position - downbeat) * c.bpm) / 60
    if (
      Math.abs(beatsFromDownbeat - ordinal - 4 * Math.round((beatsFromDownbeat - ordinal) / 4)) >
      0.0001
    )
      throw new Error('此拍网的段落拍号不能用 Serato BeatGrid 精确表示。')
    const offset = 6 + 8 * i
    data.writeFloatBE(position, offset)
    const next = clips[i + 1]
    if (!next) {
      data.writeFloatBE(c.bpm, offset + 4)
      continue
    }
    const beats = ((next.startSec - position) * c.bpm) / 60
    if (beats < 1 || Math.abs(beats - Math.round(beats)) > 0.001)
      throw new Error('此拍网的速度切换点不在整拍，无法写入 Serato BeatGrid。')
    data.writeUInt32BE(Math.round(beats), offset + 4)
    ordinal += Math.round(beats)
  }
  return data
}
