import { readStudioPhrases, type StudioPhrase } from '@shared/mixtapeStudioPhrases'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { GRID_BEAT_LINE_ZOOM } from './constants'
import type { MixtapeTrack } from './types'

export type PhraseChange =
  | { action: 'split' | 'fill'; at: number }
  | { action: 'remove' | 'clearFill' }
  | { action: 'update'; value: StudioPhrase }

export function phraseSourcePoint(
  track: MixtapeTrack,
  sourceDurationSec: number,
  visible: { start: number; end: number },
  ratio: number,
  free: boolean
) {
  const { timeMap } = buildTrackRuntimeTempoSnapshot({ track, sourceDurationSec })
  const local = visible.start + (visible.end - visible.start) * Math.min(1, Math.max(0, ratio))
  const nearest =
    !free &&
    timeMap.resolveNearestGridLine(local, GRID_BEAT_LINE_ZOOM, {
      minLocalSec: visible.start + 0.001,
      maxLocalSec: visible.end - 0.001
    })
  const point =
    nearest && nearest.sec > visible.start && nearest.sec < visible.end ? nearest.sec : local
  return { local: point, source: timeMap.mapLocalToSource(point) }
}

function trimFill(section: StudioPhrase) {
  if (section.fillStartSec !== undefined) {
    if (section.fillStartSec >= section.endSec) delete section.fillStartSec
    else section.fillStartSec = Math.max(section.startSec, section.fillStartSec)
  }
  return section
}

// Update shared edges atomically. A deliberately deleted label leaves an
// unlabelled interval, never an audio cut or a shift of the remaining music.
export function changeStudioPhrase(list: StudioPhrase[], index: number, change: PhraseChange) {
  const next = list.map((p) => ({ ...p }))
  const current = next[index]
  if (!current) return null
  switch (change.action) {
    case 'split': {
      const at = change.at
      if (!(at > current.startSec + 0.001 && at < current.endSec - 0.001)) return null
      next.splice(
        index,
        1,
        trimFill({ ...current, endSec: at }),
        trimFill({ ...current, startSec: at })
      )
      break
    }
    case 'fill':
      current.fillStartSec = change.at
      break
    case 'clearFill':
      delete current.fillStartSec
      break
    case 'remove':
      next.splice(index, 1)
      break
    case 'update': {
      const { value } = change
      const left = next[index - 1],
        right = next[index + 1]
      if (left?.endSec === current.startSec)
        next[index - 1] = trimFill({ ...left, endSec: value.startSec })
      if (right?.startSec === current.endSec)
        next[index + 1] = trimFill({ ...right, startSec: value.endSec })
      next[index] = trimFill({ ...value })
      break
    }
  }
  return readStudioPhrases(next)
}
