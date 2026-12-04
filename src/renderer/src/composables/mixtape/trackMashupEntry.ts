import type { useMixtape } from '../useMixtape'
import type { TimelineTrackLayout } from './types'
import { createMashupSourcePhrases } from './mashupSourcePhrases'
import { transitionBeatClock } from './timelineBeatNavigation'
import type { useLibraryBackings } from './useLibraryBackings'
import type { useTransitionAudition } from './useTransitionAudition'

export function createTrackMashupEntry(
  mix: ReturnType<typeof useMixtape>,
  finder: ReturnType<typeof useLibraryBackings>,
  audition: ReturnType<typeof useTransitionAudition>,
  closeVocals: () => void,
  downbeats: (item: TimelineTrackLayout, duration: number, downbeatsOnly: boolean) => number[],
  showToast: (message: string) => void
) {
  function openTrack(location?: { trackId: string; time: number } | null) {
    if (mix.outputRunning.value || finder.status.value === 'saving') return
    const layout = mix.laneTracks.value.flat()
    const time = location?.time ?? mix.playheadSec.value
    const selected = mix.arrangementSelection.value
    const candidates = location
      ? layout.filter((item) => item.track.id === location.trackId)
      : selected.size
        ? layout.filter((item) => selected.has(item.track.id))
        : layout.filter(
            (item) =>
              time >= item.startSec &&
              time < item.startSec + mix.resolveTrackDurationSeconds(item.track)
          )
    mix.closeTrackContextMenu()
    if (candidates.length !== 1) {
      showToast(mix.t('mixtape.libraryFit.selectTrack'))
      return
    }
    const item = candidates[0]
    const duration = mix.resolveTrackDurationSeconds(item.track)
    if (!(duration > 0)) return
    const end = item.startSec + duration
    const bars = downbeats(item, duration, true).filter((b) => b >= item.startSec && b < end - 0.05)
    const point = time >= item.startSec && time < end ? time : item.startSec
    const barStart = bars.filter((b) => b <= point + 0.00001).pop() ?? item.startSec
    const offset = barStart - item.startSec
    const clock = transitionBeatClock(item, barStart, mix.resolveTrackSourceDurationSeconds)
    const eightBars = clock(32) - barStart
    audition.close()
    closeVocals()
    void finder.open(item, offset, duration, 'instrumental', {
      bars: eightBars > 0 && eightBars <= Math.min(180, duration - offset) + 0.00001 ? 8 : 0,
      source: createMashupSourcePhrases(mix, item, duration, bars)
    })
  }
  function findTransitionBacking() {
    const pair = audition.session.value?.pair
    if (!pair) return
    const layout = mix.laneTracks.value.flat()
    const a = layout.find((i) => i.track.id === pair.outgoing)
    const b = layout.find((i) => i.track.id === pair.incoming)
    if (!a || !b) return
    const start = Math.max(pair.start, a.startSec, b.startSec)
    const clock = transitionBeatClock(a, start, mix.resolveTrackSourceDurationSeconds)
    const end = Math.min(
      pair.end,
      a.startSec + mix.resolveTrackDurationSeconds(a.track),
      b.startSec + mix.resolveTrackDurationSeconds(b.track),
      clock(32)
    )
    if (!(end - start >= 0.05)) return
    audition.close()
    void finder.open(a, start - a.startSec, end - a.startSec, 'instrumental', {
      targetTrack: b.track
    })
  }
  return { openTrack, findTransitionBacking }
}
