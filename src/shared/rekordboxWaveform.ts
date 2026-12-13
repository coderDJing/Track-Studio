export type RekordboxWaveformStyle = 'rgb' | 'blue' | 'threeBand'
export type RekordboxWaveformPreference = 'usb' | RekordboxWaveformStyle

export function normalizeRekordboxWaveformPreference(value: unknown): RekordboxWaveformPreference {
  return value === 'rgb' || value === 'blue' || value === 'threeBand' ? value : 'usb'
}
