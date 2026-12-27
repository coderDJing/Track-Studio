import type { Catalog, CatalogSource } from './usbCompatibilityCatalog'
import type { AudioFacts } from './usbCompatibilityRules'

export type CompatibilityRequest = CatalogSource & { runId: string; force: boolean }
export type CompatibilityProgress = {
  runId: string
  phase: 'catalog' | 'tracks'
  checked: number
  total: number
  cached: number
}
export type CompatibilityAudio = {
  facts?: AudioFacts
  issue?: 'missing' | 'unreadable' | 'changed'
}
export type CompatibilityReport = {
  catalog: Catalog
  fileSystem: string
  audio: Record<string, CompatibilityAudio>
  cached: number
  cacheAvailable: boolean
}
export type CompatibilityResult<T> = { ok: true; result: T } | { ok: false; error: string }
export type DeviceSelection = { id: string; firmware: string }
