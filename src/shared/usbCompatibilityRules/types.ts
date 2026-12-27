/** Only standalone USB playback. HID, streaming, CD and SD have different limits. */
export type Device = {
  id: string
  name: string
  library: 'deviceLibrary' | 'oneLibrary' | 'either' | 'unknown'
  source: string
  /** Manual or product specification for details beyond the rekordbox summary. */
  manual: string
  /** Maximum documented sampling rate for WAV, AIFF, FLAC and ALAC. */
  maxLosslessRate: 48000 | 96000
  flac: boolean
  alac: boolean
  exFat: boolean
  /** Zero denotes no stand-alone Hot Cues, undefined means unverified. */
  hotCueCount?: number
  /** Low sample rates for compressed audio are not in the general FAQ. */
  compressed: '44/48' | '32/44/48' | 'mpeg1+2' | 'early' | 'r1'
  /** Verified specifically for folders on the physical medium. */
  physicalLimit?: { depth: number; filesPerFolder?: number; totalFiles?: number }
}

export type AudioFacts = {
  codec: string
  container: string
  sampleRate?: number
  bitDepth?: number
  /** Kilobits per second, never bits per second */
  bitrate?: number
  channels?: number
  lossless?: boolean
  extension: string
  aacProfile?: string
}

export type DriveFacts = {
  fileSystem: string
  libraries: ('deviceLibrary' | 'oneLibrary')[]
  trackCount: number
  playlistCount: number
  maxPlaylistSize: number
  /** Physical audio directory depth excluding the volume itself */
  maxFolderDepth: number
  maxFilesInFolder?: number
}

export type RuleIssue = {
  severity: 'blocked' | 'limited' | 'unknown'
  category: 'audio' | 'filesystem' | 'library' | 'cue' | 'limits' | 'firmware'
  message: string
  source?: string
}

export type RuleLanguage = 'zh' | 'en'
