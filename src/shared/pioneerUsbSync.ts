export type UsbCountedStage =
  | 'files'
  | 'resources'
  | 'prepare'
  | 'backup'
  | 'precommit'
  | 'publish'
  | 'readback'
  | 'recovery'
  | 'undoCheck'
  | 'restoreFiles'
export type UsbInspectionProgress =
  | { stage: 'detect' | 'catalog' | 'compare' | 'verify' | 'saving' | 'stageCatalog' }
  | { stage: UsbCountedStage; completed: number; total: number }

export type UsbSyncState =
  | 'single'
  | 'separate'
  | 'unified'
  | 'pending'
  | 'conflict'
  | 'repair'
  | 'protected'
  | 'interrupted'
export type UsbSyncChoice = 'device' | 'one' | 'both'
export type UsbCompareItem = {
  id: number
  title: string
  artist?: string
  album?: string
  plays?: number
  added?: string
  rating?: number
  colorId?: number
  colorName?: string
  comment?: string
  path?: string
  seconds?: number
  bpm?: number
  key?: string
  count?: number
  slot?: number
  start?: number
  end?: number
}
export type UsbComparison = {
  device: UsbCompareItem[]
  one: UsbCompareItem[]
  base?: UsbCompareItem[]
}
export type UsbSyncConflict = {
  key: string
  field:
    | 'name'
    | 'members'
    | 'parent'
    | 'order'
    | 'existence'
    | 'rating'
    | 'color'
    | 'analysis'
    | 'comment'
    | 'metadata'
    | 'playlist'
    | 'bank'
    | 'tags'
    | 'history'
  name: string
  device: string
  one: string
  allowBoth?: boolean
  copyName?: string
  baseline?: string
  lists?: UsbComparison
  track?: UsbCompareItem
  versions?: { device: UsbCompareItem; one: UsbCompareItem }
  context?: string
}
export type UsbSyncAction =
  'sync' | 'merge' | 'complete' | 'repair' | 'undo' | 'continue' | 'restore'
export type UsbSyncReport = {
  state: UsbSyncState
  revision: string
  actions: UsbSyncAction[]
  conflicts: UsbSyncConflict[]
  detail?: string
  tracks: number
  playlists: number
  deviceOnly?: number
  oneOnly?: number
  mergedTracks?: number
  exclusive?: UsbComparison
  operationId?: string
}
export type UsbSyncRequest = {
  rootPath: string
  usbUuid?: string
  revision: string
  action: UsbSyncAction
  choices: Record<string, UsbSyncChoice>
}
export type UsbTreeEdit =
  | { type: 'create'; parentId: number; name: string; isFolder: boolean }
  | { type: 'rename'; id: number; name: string; expectedName: string }
  | { type: 'move'; id: number; parentId: number; beforeId?: number; expectedName: string }
