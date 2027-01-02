import { normalizePioneerUsbLoopBeatFields } from '@shared/pioneerUsbLoopBeats'
import { resolveSongCueTimelineDefinition } from '@shared/songCueTimeBasis'
import type { HorizontalBrowseTransportDeckInput } from '@shared/horizontalBrowseTransport'
import type { ISongInfo } from 'src/types/globals'

/** Stored rekordbox points use the source clock. Native playback uses the decoded timeline. */
export const activeLoopInput = (
  song: ISongInfo | null
): Pick<
  HorizontalBrowseTransportDeckInput,
  'activeLoopStartSec' | 'activeLoopEndSec' | 'activeLoopBeats'
> => {
  if (!song || song.pioneerUsbSource?.libraryType === 'engineLibrary') return {}
  const cue = song.memoryCues?.find((item) => item.activeLoop && item.isLoop && !item.engineCue)
  if (!cue) return {}
  const range = resolveSongCueTimelineDefinition(cue, song.timeBasisOffsetMs)
  if (!range?.isLoop || range.loopEndSec === undefined) return {}
  const { loopNumerator, loopDenominator } = normalizePioneerUsbLoopBeatFields(cue, true)
  return {
    activeLoopStartSec: range.sec,
    activeLoopEndSec: range.loopEndSec,
    ...(loopNumerator && loopDenominator
      ? { activeLoopBeats: loopNumerator / loopDenominator }
      : {})
  }
}
