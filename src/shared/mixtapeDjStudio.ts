import type { ISongHotCue, ISongMemoryCue } from '../types/globals'

export interface DjStudioAudio {
  filePath: string
  title: string
  artist: string
  durationSec: number
  duration: string
}

export interface DjStudioTrack {
  key: string
  location: string
  audio: DjStudioAudio | null
  edit?: DjStudioEdit
  hotCues: ISongHotCue[]
  memoryCues: ISongMemoryCue[]
}

export interface DjStudioProject {
  key: string
  name: string
  count: number
}

export type DjStudioEffect = { name: string; params: Record<string, number> }
export type DjStudioCurve = { time: number; value: number }
export type DjStudioSide = Partial<Record<'volume' | 'low' | 'mid' | 'high', DjStudioCurve[]>>
export type DjStudioEdit = {
  beats: { time: number; duration: number; index: number }[]
  entry: number
  exit: number
  tempo: number
  fixedTempo?: number
  pitchSemitones?: number
  gain: number
  automation?: DjStudioSide
  transition: {
    beats: number
    rampStart: number
    rampEnd: number
    effects: DjStudioEffect[]
    sides: [DjStudioSide, DjStudioSide]
  }
  omissions: string[]
}
