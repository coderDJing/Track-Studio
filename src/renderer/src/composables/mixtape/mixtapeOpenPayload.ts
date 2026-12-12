import type { MixtapeOpenPayload } from './types'

const decodeMixtapeQueryValue = (value: string | null): string | undefined => {
  if (!value) return undefined
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}
export const resolveInitialMixtapePayload = (): MixtapeOpenPayload => {
  if (typeof window === 'undefined') return {}
  try {
    const params = new URLSearchParams(window.location.search)
    return {
      playlistId: params.get('playlistId') || undefined,
      playlistPath: decodeMixtapeQueryValue(params.get('playlistPath')),
      playlistName: decodeMixtapeQueryValue(params.get('playlistName')),
      focusItemId: params.get('focusItemId') || undefined
    }
  } catch {
    return {}
  }
}
