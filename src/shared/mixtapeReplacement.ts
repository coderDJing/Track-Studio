import type { StudioSourceGrid } from './mixtapeStudioSourceGrid'
export type ReplacementPick = { token: string; playlistId: string; itemId: string; title: string }
export type ReplacementSong = {
  sourceSetItemId?: string
  filePath: string
  playlistId: string
  playlistPath: string
  title: string
  artist?: string
  album?: string
  genre?: string
  key?: string
  bpm?: number
  grid?: StudioSourceGrid
}
export type ReplacementPreview = ReplacementPick & {
  filePath: string
  infoJson: string
  grid?: StudioSourceGrid
}
export type ReplacementCommand =
  | { action: 'start'; playlistId: string; itemId: string }
  | { action: 'choose'; token: string; song: ReplacementSong }
  | { action: 'cancel' | 'undo' | 'redo'; token: string }
  | { action: 'apply'; token: string; limit: number; start: number }
export type ReplacementEvent =
  | { kind: 'pick'; pick: ReplacementPick }
  | { kind: 'preview'; preview: ReplacementPreview }
  | { kind: 'cancel'; token: string }
