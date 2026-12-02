export type PlayerTag = {
  id: string
  name: string
  key: string
  pinned: boolean
  remoteDb?: string
  remoteId?: string
  category?: string
  remoteCategory?: string
}

export type PlayerTagTrack = { filePath: string; hash: string; selected: string[] }
export type PlayerTagTarget = { filePath: string; hash?: string }
export type PlayerTagSelection = { tags: PlayerTag[]; tracks: PlayerTagTrack[] }
export type PlayerTagView = {
  tags: PlayerTag[]
  groups: string[]
  track?: PlayerTagTrack
}
export type PlayerTagEdit =
  | { kind: 'add'; name: string; category?: string }
  | { kind: 'addGroup'; name: string }
  | { kind: 'move'; id: string; category: string }
  | { kind: 'delete'; id: string }
  | { kind: 'key'; id: string; key: string }
  | { kind: 'pin'; id: string; pinned: boolean }
// Letters used by transport, crossfader, cue and edit shortcuts stay with the player.
export const playerTagKeyAvailable = (key: string) =>
  /^[A-Z]$/.test(key) && !'ACDEFQRSWX'.includes(key)
