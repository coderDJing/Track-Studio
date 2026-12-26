import type { CueTemplate } from './cueTemplates'
import type { CuePair } from './cueOwnership'
import type { CueSkipReason } from './cueGenerator'

export type CueTarget = { filePath: string; setItemId?: string }
export type CueMode = 'fill' | 'skip' | 'update'
export type CueBatchRequest = { template: CueTemplate; mode: CueMode }
export type CueBatchStatus = 'ready' | 'partial' | 'missing' | 'unchanged' | 'unavailable'
export type CueBatchPreview = {
  status: CueBatchStatus
  added: number
  removed: number
  fallback: number
  memoryPreserved?: boolean
  missing: ('grid' | 'structure')[]
  reasons: CueSkipReason[]
  signature?: string
  points: { name: string; sec: number; end?: number }[]
}
export type CueWrite = CueTarget & { signature: string }
export type CueDeckWrite = CueWrite & { before: CuePair; after: CuePair }
export type CueBatchResult = { changed: number; skipped: number; failed: number; canceled: boolean }
export const unavailablePreview = (): CueBatchPreview => ({
  status: 'unavailable',
  added: 0,
  removed: 0,
  fallback: 0,
  missing: [],
  reasons: [],
  points: []
})
