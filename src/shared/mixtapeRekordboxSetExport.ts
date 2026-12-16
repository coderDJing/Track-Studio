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
  mixInSec?: number
  mixOutSec?: number
  mixOutEndSec?: number
}

export type RekordboxSetExportInput = {
  playlistName: string
  tracks: RekordboxSetTrackInput[]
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

    const marks: string[] = []
    if (track.mixInSec !== undefined && Number.isFinite(track.mixInSec) && track.mixInSec >= 0) {
      const pos = formatSec(track.mixInSec)
      marks.push(
        `      <POSITION_MARK Name="MIX-IN" Type="0" Start="${pos}" Num="0" Red="40" Green="226" Blue="20" />`
      )
      marks.push(`      <POSITION_MARK Name="MIX-IN" Type="0" Start="${pos}" Num="-1" />`)
    }
    if (track.mixOutSec !== undefined && Number.isFinite(track.mixOutSec) && track.mixOutSec >= 0) {
      const pos = formatSec(track.mixOutSec)
      marks.push(
        `      <POSITION_MARK Name="MIX-OUT" Type="0" Start="${pos}" Num="1" Red="230" Green="40" Blue="40" />`
      )
      marks.push(`      <POSITION_MARK Name="MIX-OUT" Type="0" Start="${pos}" Num="-1" />`)
    }
    if (
      track.mixOutEndSec !== undefined &&
      Number.isFinite(track.mixOutEndSec) &&
      track.mixOutEndSec > (track.mixOutSec ?? 0) + 0.5
    ) {
      marks.push(
        `      <POSITION_MARK Name="OUT-END" Type="0" Start="${formatSec(track.mixOutEndSec)}" Num="-1" />`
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
