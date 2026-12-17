import type { ISongHotCue, ISongMemoryCue } from '../types/globals'
import {
  mergeTrackCuesWithPerformanceMarkers,
  type DjPerformanceCueMode,
  type TransitionCueDescriptor
} from './mixtapePerformanceCues'

export type VirtualDjSetTrackInput = {
  id: string
  title: string
  artist?: string
  genre?: string
  filePath: string
  fileSize?: number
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

export type VirtualDjSetExportInput = {
  playlistName: string
  cueMode?: DjPerformanceCueMode
  tracks: VirtualDjSetTrackInput[]
}

function escapeXml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.000000'
  return sec.toFixed(6)
}

export function buildVirtualDjSetXml(input: VirtualDjSetExportInput): string {
  const validTracks = input.tracks.filter((track) => Boolean(track.filePath?.trim()))
  const songNodes: string[] = []

  for (const track of validTracks) {
    const bpm = Number.isFinite(track.bpm) && track.bpm > 0 ? track.bpm : 120
    const beatPeriod = 60 / bpm
    const firstBeat =
      typeof track.firstBeatSec === 'number' &&
      Number.isFinite(track.firstBeatSec) &&
      track.firstBeatSec >= 0
        ? track.firstBeatSec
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
      assignPrepHotCue: input.cueMode === 'guided',
      assignOutEndHotCue: true
    })

    const pois: string[] = [`    <Poi Pos="${formatSec(firstBeat)}" Type="beatgrid" />`]

    for (const cue of merged.hotCues) {
      const slotNum = Number.isInteger(cue.slot) && cue.slot >= 0 && cue.slot < 8 ? cue.slot + 1 : 1
      if (cue.isLoop && typeof cue.loopEndSec === 'number' && cue.loopEndSec > cue.sec) {
        const loopBeats = Math.max(0.25, (cue.loopEndSec - cue.sec) / beatPeriod)
        pois.push(
          `    <Poi Name="${escapeXml(cue.label || `Loop ${slotNum}`)}" Pos="${formatSec(cue.sec)}" Num="${slotNum}" Type="loop" Size="${loopBeats.toFixed(3)}" />`
        )
      } else {
        pois.push(
          `    <Poi Name="${escapeXml(cue.label || `Cue ${slotNum}`)}" Pos="${formatSec(cue.sec)}" Num="${slotNum}" />`
        )
      }
    }

    // VirtualDJ Automix transition boundary points
    if (
      typeof track.mixInSec === 'number' &&
      Number.isFinite(track.mixInSec) &&
      track.mixInSec >= 0
    ) {
      pois.push(`    <Poi Pos="${formatSec(track.mixInSec)}" Type="automix" Point="fadeStart" />`)
    }
    if (
      typeof track.mixOutSec === 'number' &&
      Number.isFinite(track.mixOutSec) &&
      track.mixOutSec >= 0
    ) {
      const outEnd =
        typeof track.mixOutEndSec === 'number' &&
        Number.isFinite(track.mixOutEndSec) &&
        track.mixOutEndSec > track.mixOutSec
          ? track.mixOutEndSec
          : track.mixOutSec
      pois.push(`    <Poi Pos="${formatSec(track.mixOutSec)}" Type="automix" Point="fadeEnd" />`)
      if (outEnd > track.mixOutSec + 0.1) {
        pois.push(`    <Poi Pos="${formatSec(outEnd)}" Type="automix" Point="realEnd" />`)
      }
    }

    const songAttrs = [
      `FilePath="${escapeXml(track.filePath)}"`,
      ...(typeof track.fileSize === 'number' && track.fileSize > 0
        ? [`FileSize="${Math.round(track.fileSize)}"`]
        : [])
    ].join(' ')

    const tagAttrs = [
      `Title="${escapeXml(track.title || 'Untitled')}"`,
      ...(track.artist ? [`Author="${escapeXml(track.artist)}"`] : []),
      ...(track.genre ? [`Genre="${escapeXml(track.genre)}"`] : []),
      `Bpm="${beatPeriod.toFixed(6)}"`,
      ...(track.key ? [`Key="${escapeXml(track.key)}"`] : [])
    ].join(' ')

    const commentText = input.playlistName ? `Set: ${input.playlistName}` : ''

    songNodes.push(
      [
        `  <Song ${songAttrs}>`,
        `    <Tags ${tagAttrs} />`,
        `    <Infos SongLength="${formatSec(Math.max(0, track.durationSec || 0))}" />`,
        ...(commentText ? [`    <Comment>${escapeXml(commentText)}</Comment>`] : []),
        `    <Scan Version="801" Bpm="${beatPeriod.toFixed(6)}" />`,
        ...pois,
        `  </Song>`
      ].join('\n')
    )
  }

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<VirtualDJ_Database Version="8.5">`,
    ...songNodes,
    `</VirtualDJ_Database>`,
    ''
  ].join('\n')
}
