import { normalizeRekordboxWaveformPreference } from '../../../shared/rekordboxWaveform'
import {
  loadPioneerPreviewWaveformsByDrivePath,
  streamPioneerPreviewWaveformsByDrivePath
} from '../pioneerDeviceLibrary/waveform'
import type { RekordboxDesktopPreviewWaveformLoadItem } from './types'

export async function loadRekordboxDesktopPreviewWaveforms(
  rootPath: string,
  analyzePaths: string[],
  preference?: unknown
): Promise<{
  rootPath: string
  items: RekordboxDesktopPreviewWaveformLoadItem[]
}> {
  const style = normalizeRekordboxWaveformPreference(preference)
  const loaded = await loadPioneerPreviewWaveformsByDrivePath(
    rootPath,
    analyzePaths,
    style === 'usb' ? 'rgb' : style
  )
  return {
    rootPath: loaded.drivePath,
    items: loaded.items
  }
}

export async function streamRekordboxDesktopPreviewWaveforms(
  rootPath: string,
  analyzePaths: string[],
  onItem: (item: RekordboxDesktopPreviewWaveformLoadItem) => void,
  preference?: unknown
): Promise<{
  rootPath: string
  total: number
}> {
  const style = normalizeRekordboxWaveformPreference(preference)
  const streamed = await streamPioneerPreviewWaveformsByDrivePath(
    rootPath,
    analyzePaths,
    onItem,
    style === 'usb' ? 'rgb' : style
  )
  return {
    rootPath: streamed.drivePath,
    total: streamed.total
  }
}
