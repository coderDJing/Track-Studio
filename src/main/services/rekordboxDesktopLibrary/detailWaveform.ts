import { normalizeRekordboxWaveformPreference } from '../../../shared/rekordboxWaveform'
import { loadPioneerDetailWaveformsByDrivePath } from '../pioneerDeviceLibrary/detailWaveform'

export async function loadRekordboxDesktopDetailWaveforms(
  rootPath: string,
  analyzePaths: string[],
  preference?: unknown
) {
  const style = normalizeRekordboxWaveformPreference(preference)
  const loaded = await loadPioneerDetailWaveformsByDrivePath(
    rootPath,
    analyzePaths,
    style === 'usb' ? 'rgb' : style
  )
  return {
    rootPath: loaded.drivePath,
    items: loaded.items
  }
}
