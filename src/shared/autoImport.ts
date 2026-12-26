export type AutoImportConfig = {
  enabled: boolean
  folder: string
  playlistId: string
  recursive: boolean
  deduplicate: boolean
  analyze: boolean
  mode: 'prompt' | 'automatic'
}

export const defaultAutoImportConfig = (): AutoImportConfig => ({
  enabled: false,
  folder: '',
  playlistId: '',
  recursive: true,
  deduplicate: true,
  analyze: true,
  mode: 'prompt'
})

export type AutoImportFile = {
  path: string
  revision: string
  size: number
  mtimeMs: number
  fingerprint?: { mode: 'pcm' | 'file'; hash: string }
}

export type AutoImportRunner = (job: {
  playlistId: string
  files: AutoImportFile[]
  deduplicate: boolean
  analyze: boolean
  validate: (file: AutoImportFile) => Promise<boolean>
}) => Promise<{ imported: string[]; duplicates: string[]; failed: string[] }>

// The renderer can only return IDs for this exact on-disk revision, never source paths.
export type AutoImportEntry = {
  id: string
  path: string
  size: number
  reason: 'new' | 'existing' | 'failed'
  duplicate?: boolean
}
export type AutoImportReceipt = {
  id: string
  playlistId: string
  imported: number
  duplicates: number
  failed: number
}
export type AutoImportState = {
  sessionId: string
  version: number
  config: AutoImportConfig
  status:
    'disabled' | 'watching' | 'scanning' | 'importing' | 'offline' | 'missing-playlist' | 'failed'
  playlistName: string
  pending: AutoImportEntry[]
  receipt?: AutoImportReceipt
}
export const emptyAutoImportState = (): AutoImportState => ({
  sessionId: '',
  version: 0,
  config: defaultAutoImportConfig(),
  status: 'disabled',
  playlistName: '',
  pending: []
})

export type AutoImportAction = { action: 'ignore' | 'import'; ids: string[] }
export type AutoImportError =
  'busy' | 'invalid-folder' | 'offline' | 'overlap' | 'missing-playlist' | 'stale' | 'failed'
export type AutoImportResponse = { state: AutoImportState; error?: AutoImportError }
export type AutoImportRequest =
  | { action: 'state' | 'refresh' }
  | { action: 'configure'; config: AutoImportConfig }
  | AutoImportAction
