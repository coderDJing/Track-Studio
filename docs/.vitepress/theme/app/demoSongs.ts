import type { ISongInfo } from 'src/types/globals'
import type { UnifiedDisplayWaveformDetailData } from '@shared/unifiedDisplayWaveform'
import type { SongBeatGridMapV2 } from '@shared/songBeatGridMapV2'
import captures from './desktopDecks.json'

// build_docs_hero_waveforms.ts verifies both captures and strips local paths before packing.
type CapturedDeck = {
  id: string
  waveformHash: string
  durationSec: number
  startSec: number
  song: Pick<
    ISongInfo,
    | 'fileName'
    | 'fileFormat'
    | 'title'
    | 'artist'
    | 'duration'
    | 'key'
    | 'album'
    | 'energyScore'
    | 'songStructure'
    | 'timeBasisOffsetMs'
    | 'hotCues'
    | 'memoryCues'
  > & { beatGridMap: SongBeatGridMapV2 }
}

export const DEMO_TRACKS = (captures as CapturedDeck[]).map((track) => {
  const song: ISongInfo = {
    ...track.song,
    filePath: `demo://track-studio/${track.id}/${track.song.fileName}`,
    cover: null,
    genre: undefined,
    label: undefined,
    bitrate: undefined,
    container: track.song.fileFormat,
    bpm: track.song.beatGridMap.clips[0].bpm
  }
  return { ...track, song, bpm: track.song.beatGridMap.clips[0].bpm }
})

type UnifiedManifestEntry = {
  waveformHash: string
  file: string
  version: number
  parameterVersion: number
  duration: number
  sampleRate: number
  detailRate: number
  overviewRate: number
  bodyRateDivisor: number
  fields: (keyof UnifiedDisplayWaveformDetailData)[]
  lengths: number[]
}

// 读回脚本原样打包的 unified display 数据
export const loadDemoUnifiedWaveforms = async (baseUrl: string) => {
  const revision = DEMO_TRACKS.map((track) => track.waveformHash).join('-')
  const res = await fetch(`${baseUrl}manifest.json?v=${revision}`)
  if (!res.ok) throw new Error(`unified waveform manifest ${res.status}`)
  const manifest = (await res.json()) as Record<string, UnifiedManifestEntry>
  return Promise.all(
    DEMO_TRACKS.map(async (track) => {
      const entry = manifest[track.id]
      if (entry?.waveformHash !== track.waveformHash)
        throw new Error(`unified waveform ${track.id} does not match the track`)
      const binRes = await fetch(`${baseUrl}${entry.file}?v=${track.waveformHash}`)
      if (!binRes.ok) throw new Error(`unified waveform ${track.id} ${binRes.status}`)
      const bytes = new Uint8Array(await binRes.arrayBuffer())
      if (bytes.length !== entry.lengths.reduce((sum, length) => sum + length, 0)) {
        throw new Error(`Incomplete waveform data for ${track.id}`)
      }
      const fields: Partial<Record<keyof UnifiedDisplayWaveformDetailData, Uint8Array>> = {}
      let offset = 0
      entry.fields.forEach((field, index) => {
        const length = entry.lengths[index] ?? 0
        fields[field] = bytes.subarray(offset, offset + length)
        offset += length
      })
      const pick = (name: keyof UnifiedDisplayWaveformDetailData) => {
        const value = fields[name]
        if (!value) throw new Error(`unified waveform field ${String(name)} missing`)
        return value
      }
      const data: UnifiedDisplayWaveformDetailData = {
        version: entry.version,
        parameterVersion: entry.parameterVersion,
        duration: entry.duration,
        sampleRate: entry.sampleRate,
        detailRate: entry.detailRate,
        overviewRate: entry.overviewRate,
        bodyRateDivisor: entry.bodyRateDivisor,
        height: pick('height'),
        attack: pick('attack'),
        colorIndex: pick('colorIndex'),
        colorLow: pick('colorLow'),
        colorMid: pick('colorMid'),
        colorHigh: pick('colorHigh'),
        colorRed: pick('colorRed'),
        colorGreen: pick('colorGreen'),
        colorBlue: pick('colorBlue'),
        body: pick('body'),
        overviewHeight: pick('overviewHeight')
      }
      return { filePath: track.song.filePath, data }
    })
  )
}
