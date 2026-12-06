import type { useMixtape } from '../useMixtape'
import type { TimelineTrackLayout } from './types'
import type { MashupSourcePhrases, SourcePhrase } from './mashupSourcePhrases'
import { localMashupAudio, type Role } from './mashupPair'
import { measureBarBands } from '@shared/mixtapePhraseBands'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { nearbyPhraseRoles } from '@shared/mixtapePhraseRoles'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { formatPlayerTime } from '@shared/playerTime'
import { vocalEndingTiming } from './mashupVocalEnding'
import { resolveTrackOverlap } from './trackOverlap'
import { transitionMusicalClock } from './timelineBeatNavigation'
export function mashupSearchSource(
  mix: ReturnType<typeof useMixtape>,
  item: TimelineTrackLayout,
  start: number,
  end: number,
  target: Role,
  bars: number,
  source?: MashupSourcePhrases,
  phrase?: SourcePhrase,
  fixed = false
) {
  let title = mix.resolveTrackTitle(item.track)
  if (source) {
    const time = formatPlayerTime(start + 0.00001)
    title +=
      ' · ' +
      (phrase
        ? mix.t('mixtape.libraryFit.phraseSpan', {
            start: time,
            end: formatPlayerTime(phrase.end + 0.00001),
            n: phrase.bars
          })
        : mix.t('mixtape.libraryFit.fromTime', { time }))
  }
  const projectTime = item.startSec + start
  const musicalClock = transitionMusicalClock(item, mix.resolveTrackSourceDurationSeconds)
  const firstBeat = musicalClock.beatAt(projectTime)
  const clock = (offset: number) => musicalClock.timeAt(firstBeat + offset)
  const reviewStart = Math.max(0, clock(-4))
  const bpm = 60 / (clock(1) - projectTime)
  const overlap = resolveTrackOverlap(
    mix.laneTracks.value.flat(),
    item.track.id,
    projectTime + 0.00001,
    (other) => mix.resolveTrackDurationSeconds(other.track)
  )
  const remaining = mix.resolveTrackDurationSeconds(item.track) - start
  const maxLength = Math.min(
    180,
    remaining,
    fixed && overlap ? overlap.end - projectTime : Infinity
  )
  const lengthAt = (n: number) => clock(4 * n) - projectTime
  const availableBars =
    phrase && source
      ? source.lengths
      : [8, 16, 32].filter((n) => lengthAt(n) > 0 && lengthAt(n) <= maxLength + 0.00001)
  const duration = phrase ? phrase.end - phrase.start : bars ? lengthAt(bars) : end - start
  if (duration > 180 || (bars && !availableBars.includes(bars))) {
    return { error: 'tooLong' } as const
  }
  let handoff: { start: number; tracks: string[]; lanes: number[] } | undefined
  if (overlap?.items.length === 2 && projectTime + duration <= overlap.end + 0.0001) {
    const other = overlap.items.find((i) => i.track.id !== item.track.id)!
    const ordered = target === 'instrumental' ? [item, other] : [other, item]
    handoff = {
      start: projectTime,
      tracks: ordered.map((i) => i.track.id),
      lanes: ordered.map((i) => i.laneIndex)
    }
  }
  if (!Number.isFinite(bpm) || !(bpm > 0)) {
    return { error: 'needTempo' } as const
  }
  const starts = [0]
  // The selection can begin between downbeats. Count each bar from the chosen start.
  for (let n = 1; ; n++) {
    const sec = lengthAt(n)
    if (!(sec > starts[n - 1] && sec < duration - 0.0001)) break
    starts.push(sec)
  }
  const boundaries = [0]
  for (let n = 1; n < 4095; n++) {
    const sec = clock(n) - projectTime
    if (!(sec > boundaries[n - 1] && sec < duration - 0.0001)) break
    boundaries.push(sec)
  }
  const endingTiming =
    target === 'instrumental' ? vocalEndingTiming(musicalClock, projectTime, duration) : undefined
  const beats = [...boundaries, duration]
  const clip: MixtapeSampleClip = {
    id: crypto.randomUUID(),
    trackId: item.track.id,
    kind: target === 'vocal' ? 'instrumental' : 'vocal',
    sourceStartSec: start,
    sourceEndSec: start + duration,
    startSec: 0,
    gainDb: 0
  }
  const { timeMap } = buildTrackRuntimeTempoSnapshot({
    track: item.track,
    sourceDurationSec: mix.resolveTrackSourceDurationSeconds(item.track)
  })
  const sourceSec = timeMap.mapLocalToSource(start)
  const radius = (8 * 60) / (item.track.originalBpm || item.track.bpm || bpm)
  const sourceRoles = nearbyPhraseRoles(item.track.hotCues ?? [], sourceSec, radius)
  const marked = target === 'vocal' ? sourceRoles.backing : sourceRoles.vocal
  if (marked) title += ' · ' + mix.t('mixtape.libraryFit.roles.' + marked)
  else if (phrase?.repeatAt !== undefined)
    title +=
      ' · ' +
      mix.t('mixtape.libraryFit.repeatTime', {
        time: formatPlayerTime(phrase.repeatAt + 0.00001)
      })
  return {
    title,
    clip,
    starts,
    bpm,
    duration,
    beats,
    availableBars,
    reviewStart,
    handoff,
    endingTiming,
    sourcePosition: {
      filePath: item.track.filePath,
      sec: sourceSec,
      radius,
      roles: sourceRoles,
      repeatedVocal: phrase?.repeatAt !== undefined,
      hasTrackCues: item.track.hotCues !== undefined
    }
  }
}
export type SearchSource = Extract<
  ReturnType<typeof mashupSearchSource>,
  { clip: MixtapeSampleClip }
>
export function mashupQueryAudio(
  ctx: SearchSource,
  audio: Awaited<ReturnType<typeof localMashupAudio>>
) {
  if (!audio.chroma.some(Boolean)) return
  const vocal = ctx.clip.kind === 'vocal'
  const bands = ctx.starts.map((start, i) =>
    measureBarBands(
      vocal ? audio.tonal : undefined,
      vocal ? undefined : audio.tonal,
      audio.removed,
      start,
      ctx.starts[i + 1] ?? ctx.duration
    )
  )
  return { starts: ctx.starts, chroma: audio.chroma, bands }
}

// Reuse short source renders as the scorer alternates between songs. Keep only
// the most recent large phrase if one render alone exceeds the PCM budget.
export function mashupSourceAudioCache(mix: ReturnType<typeof useMixtape>) {
  type Entry = { audio: ReturnType<typeof localMashupAudio>; bytes: number }
  const entries = new Map<SearchSource, Entry>()
  return {
    clear: () => entries.clear(),
    get(source: SearchSource, stale: () => boolean) {
      const hit = entries.get(source)
      if (hit) {
        entries.delete(source)
        entries.set(source, hit)
        return hit.audio
      }
      const audio = localMashupAudio(mix, source.clip, source.starts, stale)
      const entry = { audio, bytes: 0 }
      entries.set(source, entry)
      return audio.then(
        (result) => {
          if (entries.get(source) !== entry) return result
          const { audio: part, tonal, removed } = result
          entry.bytes =
            part.length * part.numberOfChannels * 4 +
            tonal.samples.byteLength +
            (tonal.right?.byteLength ?? 0) +
            (removed?.samples.byteLength ?? 0) +
            (removed?.right?.byteLength ?? 0)
          let total = Array.from(entries.values()).reduce((sum, e) => sum + e.bytes, 0)
          for (const [key, other] of entries) {
            if (total <= 64 * 1024 * 1024) break
            if (key !== source && other.bytes) {
              entries.delete(key)
              total -= other.bytes
            }
          }
          return result
        },
        (error) => {
          if (entries.get(source) === entry) entries.delete(source)
          throw error
        }
      )
    }
  }
}
