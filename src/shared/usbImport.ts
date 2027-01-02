import type { UsbSyncState } from './pioneerUsbSync'
import type { AudioFacts, DriveFacts } from './usbCompatibilityRules'

export type UsbImportLibrary = 'deviceLibrary' | 'oneLibrary'
export type UsbImportScope = UsbImportLibrary | 'both'
/** Target pad and source Hot Cue slot are both zero-based (A–H). */
export type UsbImportBankSlot = { slot: number; filePath: string; hotCueSlot: number }
export type UsbImportBank = { name: string; slots: UsbImportBankSlot[] }
export type UsbImportInput = {
  rootPath: string
  filePaths: string[]
  libraryType?: UsbImportLibrary
  scope?: UsbImportScope
  playlistId?: number
  playlistPath?: string[]
  /** Preserve repeated playlist entries while sharing one copy of each audio file. */
  preservePlaylistOrder?: boolean
  hotCueAutoLoad?: boolean
  hotCueBank?: UsbImportBank
}

export type UsbImportPlaylist = { libraryType: UsbImportLibrary; id: number; path: string[] }
export type UsbImportTarget = {
  libraryType: UsbImportLibrary
  created: boolean
  before: number
  after: number
  added: number
  updated: number
}

export type UsbImportPreview = {
  token: string
  deviceIdentity?: string
  state: UsbSyncState | 'empty'
  scope: UsbImportScope
  playlistPath: string[]
  playlists: UsbImportPlaylist[]
  targets: UsbImportTarget[]
  newAudio: number
  reusedAudio: number
  bytes: number
  freeBytes: number
  drive: DriveFacts
  audio: (AudioFacts & { filePath?: string; hotCueSlots?: number[] })[]
  warnings: string[]
}
