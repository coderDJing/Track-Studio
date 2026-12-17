import type { ISongHotCue, ISongMemoryCue } from '../types/globals'
import {
  mergeTrackCuesWithPerformanceMarkers,
  type DjPerformanceCueMode,
  type TransitionCueDescriptor
} from './mixtapePerformanceCues'

export type TraktorSetTrackInput = {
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

export type TraktorSetExportInput = {
  playlistName: string
  cueMode?: DjPerformanceCueMode
  tracks: TraktorSetTrackInput[]
}

function escapeXml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/**
 * Formats an OS file path into Traktor NML LOCATION attributes:
 * - Windows `D:\Music\Set\Track.mp3` -> `{ volume: 'D:', dir: '/:Music/:Set/:', file: 'Track.mp3' }`
 * - POSIX `/Users/dj/Music/Track.mp3` -> `{ volume: '', dir: '/:Users/:dj/:Music/:', file: 'Track.mp3' }`
 */
export function formatTraktorLocation(filePath: string): {
  volume: string
  dir: string
  file: string
} {
  const normalized = String(filePath || '').replace(/\\/g, '/')
  let volume = ''
  let rest = normalized
  const driveMatch = rest.match(/^([A-Za-z]:)\/(.*)$/)
  if (driveMatch) {
    volume = driveMatch[1]
    rest = driveMatch[2]
  } else if (rest.startsWith('/')) {
    rest = rest.slice(1)
  }
  const parts = rest.split('/').filter((segment) => segment.length > 0)
  const file = parts.pop() || ''
  const dir = parts.length ? `/:${parts.join('/:')}/:` : '/:'
  return { volume, dir, file }
}

function formatMs(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.000000'
  return (sec * 1000).toFixed(6)
}

export function buildTraktorSetNml(input: TraktorSetExportInput): string {
  const validTracks = input.tracks.filter((track) => Boolean(track.filePath))
  const entryNodes: string[] = []
  const playlistEntries: string[] = []

  for (const track of validTracks) {
    const loc = formatTraktorLocation(track.filePath)
    const primaryKey = `${loc.volume}${loc.dir}${loc.file}`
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
      mixOutAction: track.mixOutAction,
      assignOutEndHotCue: true
    })

    const cues: string[] = [
      `      <CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="4" START="${formatMs(firstBeat)}" LEN="0.000000" REPEATS="-1" HOTCUE="-1" />`
    ]

    for (const cue of merged.hotCues) {
      const isLoop = Boolean(
        cue.isLoop && typeof cue.loopEndSec === 'number' && cue.loopEndSec > cue.sec
      )
      const cueType = isLoop ? '5' : cue.role === 'outEnd' ? '3' : '0'
      const lenMs = isLoop ? formatMs(cue.loopEndSec! - cue.sec) : '0.000000'
      const slot = Number.isInteger(cue.slot) && cue.slot >= 0 && cue.slot < 8 ? cue.slot : -1
      cues.push(
        `      <CUE_V2 NAME="${escapeXml(cue.label || '')}" DISPL_ORDER="0" TYPE="${cueType}" START="${formatMs(cue.sec)}" LEN="${lenMs}" REPEATS="-1" HOTCUE="${slot}" />`
      )
    }

    for (const mem of merged.memoryCues) {
      const coveredByHot = merged.hotCues.some(
        (hot) => Boolean(hot.isLoop) === Boolean(mem.isLoop) && Math.abs(hot.sec - mem.sec) <= 0.15
      )
      if (coveredByHot) continue
      const isLoop = Boolean(
        mem.isLoop && typeof mem.loopEndSec === 'number' && mem.loopEndSec > mem.sec
      )
      const cueType = isLoop ? '5' : mem.role === 'outEnd' ? '3' : '0'
      const lenMs = isLoop ? formatMs(mem.loopEndSec! - mem.sec) : '0.000000'
      cues.push(
        `      <CUE_V2 NAME="${escapeXml(mem.comment || '')}" DISPL_ORDER="0" TYPE="${cueType}" START="${formatMs(mem.sec)}" LEN="${lenMs}" REPEATS="-1" HOTCUE="-1" />`
      )
    }

    const infoAttrs = [
      `PLAYTIME="${duration}"`,
      ...(track.key ? [`KEY="${escapeXml(track.key)}"`] : [])
    ].join(' ')

    entryNodes.push(
      [
        `    <ENTRY TITLE="${escapeXml(track.title || 'Untitled')}" ARTIST="${escapeXml(track.artist || '')}">`,
        `      <LOCATION DIR="${escapeXml(loc.dir)}" FILE="${escapeXml(loc.file)}" VOLUME="${escapeXml(loc.volume)}" />`,
        `      <INFO ${infoAttrs} />`,
        `      <TEMPO BPM="${bpm.toFixed(6)}" BPM_QUALITY="100.000000" />`,
        ...cues,
        `    </ENTRY>`
      ].join('\n')
    )
    playlistEntries.push(
      `            <ENTRY><PRIMARYKEY TYPE="TRACK" KEY="${escapeXml(primaryKey)}" /></ENTRY>`
    )
  }

  return [
    `<?xml version="1.0" encoding="UTF-8" standalone="no"?>`,
    `<NML VERSION="19">`,
    `  <HEAD COMPANY="FRKB" PROGRAM="FRKB Track Studio" />`,
    `  <COLLECTION ENTRIES="${validTracks.length}">`,
    ...entryNodes,
    `  </COLLECTION>`,
    `  <PLAYLISTS>`,
    `    <NODE TYPE="FOLDER" NAME="$ROOT">`,
    `      <SUBNODES COUNT="1">`,
    `        <NODE TYPE="PLAYLIST" NAME="${escapeXml(input.playlistName || 'Mixtape')}">`,
    `          <PLAYLIST ENTRIES="${validTracks.length}" TYPE="LIST">`,
    ...playlistEntries,
    `          </PLAYLIST>`,
    `        </NODE>`,
    `      </SUBNODES>`,
    `    </NODE>`,
    `  </PLAYLISTS>`,
    `</NML>`,
    ''
  ].join('\n')
}
