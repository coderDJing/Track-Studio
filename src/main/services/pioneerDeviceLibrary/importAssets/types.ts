import type { ISongHotCue, ISongMemoryCue } from '../../../../types/globals'
import type { SharedSongGridDefinition } from '../../sharedSongGrid'

export type UsbImportCues = { hotCues: ISongHotCue[]; memoryCues: ISongMemoryCue[] }
export type ImportAssetJob = UsbImportCues & {
  source: string
  audioPath: string
  folder: string
  key: string
  grid: SharedSongGridDefinition | null
}
export type ImportAssetResult = {
  dat: string
  ext: string
  twoEx: string
  bpm: number
  key: string
  beats: number
  hasPhrase: boolean
}
