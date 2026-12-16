import type { InjectionKey } from 'vue'
import { formatSongHotCueTime } from '@shared/hotCues'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { virtualDjClipSources, type VirtualDjFadeEntry } from '@shared/mixtapeVirtualDj'
import { resolveSongCueTimelineSec } from '@shared/songCueTimeBasis'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { createTrackTimeMap } from './trackTimeMapFactory'
import { normalizeVolumeMuteSegments } from './volumeMuteSegments'
import type { MixtapeTrack } from './types'

type CueChoice = { sec: number; labels: string[]; name: string }
export type FadeRow = VirtualDjFadeEntry & { title: string; duration: number; cues?: CueChoice[] }
export const virtualDjFadeRows: InjectionKey<() => FadeRow[]> = Symbol(
  'VirtualDJ Automix source positions'
)

function sourceCues(track: MixtapeTrack): CueChoice[] {
  const hot = (track.hotCues ?? []).map((c) => ({
    ...c,
    name: c.label || 'Hot Cue ' + String.fromCharCode(65 + c.slot)
  }))
  const memory = (track.memoryCues ?? []).map((c) => ({
    ...c,
    label: '',
    name: c.comment || 'Memory Cue'
  }))
  const offset = Math.max(0, track.timeBasisOffsetMs ?? 0)
  return [...hot, ...memory].flatMap((c) => {
    const timeline = resolveSongCueTimelineSec(c.sec, c, offset)
    if (c.isLoop || timeline === null) return []
    return [
      {
        sec: Math.max(0, timeline - offset / 1000),
        labels: [c.label || '', c.comment || ''],
        name: c.name
      }
    ]
  })
}
function cuePoint(cues: CueChoice[], role: 'in' | 'out') {
  const named = new RegExp('^mix[ _-]*' + role + '$', 'i')
  const seconds = new Set(
    cues.filter((c) => c.labels.some((s) => named.test(s.trim()))).map((c) => c.sec)
  )
  if (seconds.size === 1) return [...seconds][0]
}
export function parseFadeTime(text: string) {
  const raw = text.trim()
  if (!raw) return undefined
  if (/^\d+(?:\.\d+)?$/.test(raw)) return Number(raw)
  if (!/^(?:\d+:)?\d+:[0-5]\d(?:\.\d+)?$/.test(raw)) return NaN
  const parts = raw.split(':').map(Number)
  if (parts.length === 3 && parts[1] >= 60) return NaN
  return parts.reduce((total, value) => total * 60 + value, 0)
}

export function stepFadeTimeText(
  text: string,
  fallbackSec: number | undefined,
  durationSec: number,
  deltaSec: number
): string | null {
  const parsed = parseFadeTime(text)
  const base =
    parsed !== undefined && Number.isFinite(parsed)
      ? parsed
      : fallbackSec !== undefined && Number.isFinite(fallbackSec)
        ? fallbackSec
        : 0
  const maxSec = durationSec > 0 ? durationSec : Infinity
  const next = Math.max(0, Math.min(maxSec, Number((base + deltaSec).toFixed(3))))
  if (parsed !== undefined && Number.isFinite(parsed) && Math.abs(next - parsed) < 0.0005) {
    return null
  }
  return formatSongHotCueTime(next)
}

export function collectVirtualDjFadeRows(
  tracks: readonly MixtapeTrack[],
  clips: readonly MixtapeSampleClip[],
  durationOf: (track: MixtapeTrack) => number
): FadeRow[] {
  const rows: FadeRow[] = tracks.map((track) => {
    const duration = durationOf(track)
    const cues = sourceCues(track)
    const row: FadeRow = {
      cues,
      id: 'track:' + track.id,
      filePath: track.filePath,
      title: track.title,
      duration,
      fadeStart: cuePoint(cues, 'in'),
      fadeEnd: cuePoint(cues, 'out')
    }
    if (duration > 0 && track.volumeMuteSegments?.length) {
      const snapshot = buildTrackRuntimeTempoSnapshot({ track, sourceDurationSec: duration })
      const base = snapshot.baseDurationSec
      const segments = normalizeVolumeMuteSegments(track.volumeMuteSegments, base)
      const first = segments[0],
        last = segments.at(-1)
      if (first && last && !(first.startSec <= 0.0001 && first.endSec >= base - 0.0001)) {
        const map = createTrackTimeMap({
          ...snapshot.timeMapInput,
          localCuts: undefined,
          loopSegments: undefined,
          loopSegment: undefined
        })
        // Edge mutes are stored before loop expansion in local track time.
        if (first.startSec <= 0.0001) row.fadeStart = map.mapLocalToSource(first.endSec)
        if (last.endSec >= base - 0.0001) row.fadeEnd = map.mapLocalToSource(last.startSec)
      }
    }
    return row
  })
  return rows.concat(virtualDjClipSources(clips))
}
