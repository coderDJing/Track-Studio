import type { ISongHotCue, ISongMemoryCue } from '../types/globals'
import {
  mergeTrackCuesWithPerformanceMarkers,
  type DjPerformanceCueMode,
  type TransitionCueDescriptor
} from './mixtapePerformanceCues'
import {
  escapeRekordboxXmlAttribute as escapeXml,
  formatRekordboxLocationUri,
  formatRekordboxSeconds as formatSec
} from './rekordboxXmlShared'

export { formatRekordboxLocationUri }

export type RekordboxSetTrackInput = {
  id: string
  title: string
  artist?: string
  filePath: string
  durationSec: number
  bpm: number
  firstBeatSec?: number
  key?: string
  hotCues?: ISongHotCue[]
  memoryCues?: ISongMemoryCue[]
  mixInSec?: number
  mixOutSec?: number
  mixOutEndSec?: number
  mixInAction?: TransitionCueDescriptor
  mixOutAction?: TransitionCueDescriptor
}

export type RekordboxSetExportInput = {
  playlistName: string
  cueMode?: DjPerformanceCueMode
  tracks: RekordboxSetTrackInput[]
}

function parseHexColorRgb(color?: string): { r: number; g: number; b: number } | null {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(color || '').trim())
  if (!m) return null
  return {
    r: parseInt(m[1], 16),
    g: parseInt(m[2], 16),
    b: parseInt(m[3], 16)
  }
}

export function buildRekordboxSetXml(input: RekordboxSetExportInput): string {
  const validTracks = input.tracks.filter((t) => Boolean(t.filePath))
  const trackNodes: string[] = []
  const playlistTrackRefs: string[] = []

  validTracks.forEach((track, idx) => {
    const trackId = idx + 1
    const bpm = Number.isFinite(track.bpm) && track.bpm > 0 ? track.bpm : 120
    const duration = Math.max(0, Math.round(track.durationSec || 0))
    const firstBeat =
      Number.isFinite(track.firstBeatSec) && (track.firstBeatSec as number) >= 0
        ? (track.firstBeatSec as number)
        : 0

    const merged = mergeTrackCuesWithPerformanceMarkers({
      bpm,
      cueMode: input.cueMode ?? 'expert',
      hotCues: track.hotCues,
      memoryCues: track.memoryCues,
      mixInSec: track.mixInSec,
      mixOutSec: track.mixOutSec,
      mixOutEndSec: track.mixOutEndSec,
      mixInAction: track.mixInAction,
      mixOutAction: track.mixOutAction
    })

    const marks: string[] = []
    for (const cue of merged.hotCues) {
      const isLoop = Boolean(
        cue.isLoop && typeof cue.loopEndSec === 'number' && cue.loopEndSec > cue.sec
      )
      const rgb = parseHexColorRgb(cue.color)
      const colorAttrs = rgb ? ` Red="${rgb.r}" Green="${rgb.g}" Blue="${rgb.b}"` : ''
      const endAttr = isLoop ? ` End="${formatSec(cue.loopEndSec!)}"` : ''
      marks.push(
        `      <POSITION_MARK Name="${escapeXml(cue.label || '')}" Type="${isLoop ? '4' : '0'}" Start="${formatSec(cue.sec)}"${endAttr} Num="${cue.slot}"${colorAttrs} />`
      )
    }

    for (const mem of merged.memoryCues) {
      const isLoop = Boolean(
        mem.isLoop && typeof mem.loopEndSec === 'number' && mem.loopEndSec > mem.sec
      )
      const endAttr = isLoop ? ` End="${formatSec(mem.loopEndSec!)}"` : ''
      marks.push(
        `      <POSITION_MARK Name="${escapeXml(mem.comment || '')}" Type="${isLoop ? '4' : '0'}" Start="${formatSec(mem.sec)}"${endAttr} Num="-1" />`
      )
    }

    const attrs = [
      `TrackID="${trackId}"`,
      `Name="${escapeXml(track.title || 'Untitled')}"`,
      `Artist="${escapeXml(track.artist || '')}"`,
      `TotalTime="${duration}"`,
      `AverageBpm="${bpm.toFixed(2)}"`,
      ...(track.key ? [`Tonality="${escapeXml(track.key)}"`] : []),
      `Location="${escapeXml(formatRekordboxLocationUri(track.filePath))}"`
    ].join(' ')

    trackNodes.push(
      [
        `    <TRACK ${attrs}>`,
        `      <TEMPO Inizio="${formatSec(firstBeat)}" Bpm="${bpm.toFixed(2)}" Metro="4/4" Battito="1" />`,
        ...marks,
        `    </TRACK>`
      ].join('\n')
    )
    playlistTrackRefs.push(`        <TRACK Key="${trackId}" />`)
  })

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<DJ_PLAYLISTS Version="1.0.0">`,
    `  <PRODUCT Name="FRKB Track Studio" Version="1.0.0" Company="FRKB" />`,
    `  <COLLECTION Entries="${validTracks.length}">`,
    ...trackNodes,
    `  </COLLECTION>`,
    `  <PLAYLISTS>`,
    `    <NODE Type="0" Name="ROOT" Count="1">`,
    `      <NODE Name="${escapeXml(input.playlistName || 'Mixtape')}" Type="1" KeyType="0" Entries="${validTracks.length}">`,
    ...playlistTrackRefs,
    `      </NODE>`,
    `    </NODE>`,
    `  </PLAYLISTS>`,
    `</DJ_PLAYLISTS>`,
    ''
  ].join('\n')
}
