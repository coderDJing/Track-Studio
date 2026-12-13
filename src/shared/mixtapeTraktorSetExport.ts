export type TraktorSetTrackInput = {
  id: string
  title: string
  artist?: string
  filePath: string
  durationSec: number
  bpm: number
  firstBeatSec?: number
  key?: string
  mixInSec?: number
  mixOutSec?: number
  mixOutEndSec?: number
}

export type TraktorSetExportInput = {
  playlistName: string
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

    const cues: string[] = [
      `      <CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="4" START="${formatMs(firstBeat)}" LEN="0.000000" REPEATS="-1" HOTCUE="-1" />`
    ]
    if (track.mixInSec !== undefined && Number.isFinite(track.mixInSec) && track.mixInSec >= 0) {
      cues.push(
        `      <CUE_V2 NAME="MIX-IN" DISPL_ORDER="0" TYPE="0" START="${formatMs(track.mixInSec)}" LEN="0.000000" REPEATS="-1" HOTCUE="0" />`
      )
    }
    if (track.mixOutSec !== undefined && Number.isFinite(track.mixOutSec) && track.mixOutSec >= 0) {
      cues.push(
        `      <CUE_V2 NAME="MIX-OUT" DISPL_ORDER="0" TYPE="0" START="${formatMs(track.mixOutSec)}" LEN="0.000000" REPEATS="-1" HOTCUE="1" />`
      )
    }
    if (
      track.mixOutEndSec !== undefined &&
      Number.isFinite(track.mixOutEndSec) &&
      track.mixOutEndSec > (track.mixOutSec ?? 0) + 0.5
    ) {
      cues.push(
        `      <CUE_V2 NAME="OUT-END" DISPL_ORDER="0" TYPE="3" START="${formatMs(track.mixOutEndSec)}" LEN="0.000000" REPEATS="-1" HOTCUE="2" />`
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
