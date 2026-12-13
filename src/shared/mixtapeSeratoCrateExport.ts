export type DjSetExportTrack = {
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

export type DjSetExportInput = {
  playlistName: string
  tracks: DjSetExportTrack[]
}

function encodeUtf16Be(text: string): Buffer {
  const buf = Buffer.alloc(text.length * 2)
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    buf[i * 2] = (code >> 8) & 0xff
    buf[i * 2 + 1] = code & 0xff
  }
  return buf
}

function encodeTlv(tag: string, payload: Buffer): Buffer {
  const header = Buffer.alloc(8)
  header.write(tag.slice(0, 4), 0, 4, 'ascii')
  header.writeUInt32BE(payload.length, 4)
  return Buffer.concat([header, payload])
}

/**
 * Formats an absolute file path to Serato Crate's drive-relative POSIX path:
 * - `D:\Music\Club\Track.mp3` -> `Music/Club/Track.mp3`
 * - `/Users/dj/Music/Track.mp3` -> `Users/dj/Music/Track.mp3`
 */
export function formatSeratoCratePath(filePath: string): string {
  const posix = String(filePath || '').replace(/\\/g, '/')
  const strippedDrive = posix.replace(/^[A-Za-z]:\//, '')
  return strippedDrive.replace(/^\/+/, '')
}

export function buildSeratoCrateBuffer(
  tracks: readonly Pick<DjSetExportTrack, 'filePath'>[]
): Buffer {
  const chunks: Buffer[] = [encodeTlv('vrsn', encodeUtf16Be('1.0/Serato ScratchLive Crate'))]
  for (const track of tracks) {
    if (!track.filePath) continue
    const relPath = formatSeratoCratePath(track.filePath)
    if (!relPath) continue
    const ptrk = encodeTlv('ptrk', encodeUtf16Be(relPath))
    chunks.push(encodeTlv('otrk', ptrk))
  }
  return Buffer.concat(chunks)
}

function formatCueTimestamp(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.000'
  return sec.toFixed(3)
}

export function buildM3u8SetPlaylist(input: DjSetExportInput): string {
  const validTracks = input.tracks.filter((t) => Boolean(t.filePath))
  const lines: string[] = [
    '#EXTM3U',
    `#PLAYLIST:${String(input.playlistName || 'Mixtape').replace(/[\r\n]+/g, ' ')}`
  ]
  for (const track of validTracks) {
    const duration = Math.max(-1, Math.round(track.durationSec || 0))
    const label = [track.artist?.trim(), track.title?.trim() || 'Untitled']
      .filter(Boolean)
      .join(' - ')
      .replace(/[\r\n]+/g, ' ')
    lines.push(`#EXTINF:${duration},${label}`)
    const cueParts: string[] = []
    if (track.mixInSec !== undefined && Number.isFinite(track.mixInSec) && track.mixInSec >= 0) {
      cueParts.push(`MIX-IN=${formatCueTimestamp(track.mixInSec)}`)
    }
    if (track.mixOutSec !== undefined && Number.isFinite(track.mixOutSec) && track.mixOutSec >= 0) {
      cueParts.push(`MIX-OUT=${formatCueTimestamp(track.mixOutSec)}`)
    }
    if (
      track.mixOutEndSec !== undefined &&
      Number.isFinite(track.mixOutEndSec) &&
      track.mixOutEndSec > (track.mixOutSec ?? 0) + 0.5
    ) {
      cueParts.push(`OUT-END=${formatCueTimestamp(track.mixOutEndSec)}`)
    }
    if (cueParts.length) {
      lines.push(`#EXT-X-FRKB-CUE:${cueParts.join(';')}`)
    }
    lines.push(track.filePath)
  }
  lines.push('')
  return lines.join('\n')
}
