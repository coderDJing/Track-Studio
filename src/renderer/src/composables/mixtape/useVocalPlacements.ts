import { onScopeDispose, ref, shallowRef, watch, type WatchStopHandle } from 'vue'
import { roundSampleSec, type MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import type { useMixtape } from '../useMixtape'
import { createVocalAnalysis } from '@shared/mixtapeVocalTimbre'
import { rankVocalPlacements, vocalPhrases } from './vocalPlacements'
import { resolveSampleLanePlacements } from './mixtapeSamplePlacement'
import { transitionBeatClock } from './timelineBeatNavigation'
import {
  mixtapeGlobalTempoEnvelope,
  mixtapeGlobalTempoPhaseOffsetSec
} from './mixtapeGlobalTempoState'
import type { TimelineTrackLayout } from './types'
import type { resolveTrackOverlap } from './trackOverlap'

type Overlap = NonNullable<ReturnType<typeof resolveTrackOverlap>>
type Span = { start: number; end: number }
export function useVocalPlacements(
  mix: ReturnType<typeof useMixtape>,
  beats: (item: TimelineTrackLayout, duration: number, downbeatsOnly: boolean) => number[],
  save: (clip: MixtapeSampleClip) => Promise<boolean>
) {
  const names = ref('')
  const phase = ref<'search' | 'empty' | 'ready' | 'render' | 'playing' | 'saving' | 'error'>(
    'search'
  )
  const phrase = ref(false)
  const clips = shallowRef<MixtapeSampleClip[]>([])
  const selected = ref(-1)
  let unwatch: WatchStopHandle | undefined
  let generation = 0
  let voice: AudioBufferSourceNode | undefined
  function stop() {
    if (voice) {
      voice.onended = null
      voice.stop()
      voice.disconnect()
      voice = undefined
    }
  }
  function close() {
    unwatch?.()
    unwatch = undefined
    generation++
    stop()
    names.value = ''
    clips.value = []
    selected.value = -1
  }
  let active: { pair: Overlap; time: number; reverse: boolean } | undefined
  function swap() {
    if (active && phase.value !== 'saving') void open(active.pair, active.time, !active.reverse)
  }
  async function open(pair: Overlap, time: number, reverse = false) {
    close()
    mix.handleTransportStop()
    const id = generation
    active = { pair, time, reverse }
    const [a, b] = reverse ? [pair.items[1], pair.items[0]] : pair.items
    names.value = a.track.title + ' → ' + b.track.title
    phase.value = 'search'
    unwatch = watch(
      [
        mix.tracks,
        mix.mixtapePlaylistId,
        mix.mixtapeMixMode,
        mixtapeGlobalTempoEnvelope,
        mixtapeGlobalTempoPhaseOffsetSec
      ],
      () => {
        if (names.value) close()
      },
      { deep: true, flush: 'sync' }
    )
    function bars(item: TimelineTrackLayout, from: number, to: number, count: number) {
      const dur = mix.resolveTrackDurationSeconds(item.track)
      return beats(item, dur, true)
        .filter((s) => s >= from - 0.0001 && s < to)
        .map((start) => ({
          start,
          end: transitionBeatClock(item, start, mix.resolveTrackSourceDurationSeconds)(count * 4)
        }))
        .filter((bar) => bar.end <= to + 0.0001 && bar.end > bar.start)
    }
    const sourceFrom = Math.max(
      a.startSec,
      transitionBeatClock(a, time, mix.resolveTrackSourceDurationSeconds)(reverse ? -8 : -64)
    )
    const bClock = transitionBeatClock(b, time, mix.resolveTrackSourceDurationSeconds)
    const targetFrom = Math.max(0, pair.start, bClock(-32)),
      targetEnd = Math.min(pair.end, bClock(32))
    const sourceEnd = Math.min(
      a.startSec + mix.resolveTrackDurationSeconds(a.track),
      bClock(reverse ? 64 : 8)
    )
    try {
      for (const count of [0, 2, 1]) {
        const sources = count
            ? bars(a, sourceFrom, sourceEnd, count)
            : [{ start: sourceFrom, end: sourceEnd }],
          targets = bars(b, targetFrom, targetEnd, count || 1)
        if (!sources.length || !targets.length) continue
        async function profile(
          item: TimelineTrackLayout,
          spans: Span[],
          kind: 'vocal' | 'instrumental'
        ) {
          const start = spans[0].start,
            end = spans[spans.length - 1].end
          const peaks = await mix.loadSampleWaveform(
            {
              id: 'analysis',
              trackId: item.track.id,
              ...(item.track.studioCuts?.length && {
                sourceCuts: item.track.studioCuts.map((c) => ({ ...c }))
              }),
              kind,
              startSec: 0,
              sourceStartSec: Math.max(0, start - item.startSec),
              sourceEndSec: end - item.startSec,
              gainDb: 0
            },
            kind === 'vocal' ? Math.ceil((end - start) / 0.04) : 144,
            () => generation !== id,
            kind === 'vocal' ? createVocalAnalysis() : undefined
          )
          if (!peaks.length) throw Error('Stem data unavailable')
          return { start, end, peaks }
        }
        const [vocal, incoming, backing] = await Promise.all([
          profile(a, sources, 'vocal'),
          profile(b, targets, 'vocal'),
          profile(b, targets, 'instrumental')
        ])
        if (id !== generation) return
        const choices = count
          ? rankVocalPlacements(sources, targets, vocal, incoming, backing)
          : vocalPhrases(vocal, Math.max(0.1, bClock(1) - time))
              .flatMap((source) =>
                rankVocalPlacements(
                  [source],
                  targets.map((t) => ({
                    start: t.start,
                    end: t.start + source.end - source.start
                  })),
                  vocal,
                  incoming,
                  backing
                )
              )
              .slice(0, 3)
        if (!choices.length) continue
        phrase.value = count === 0
        clips.value = choices
          .filter((c) => c.source === choices[0].source)
          .map(({ source, start }) => ({
            id: crypto.randomUUID(),
            trackId: a.track.id,
            ...(a.track.studioCuts?.length && {
              sourceCuts: a.track.studioCuts.map((c) => ({ ...c }))
            }),
            kind: 'vocal',
            sourceStartSec: roundSampleSec(Math.max(0, source.start - a.startSec)),
            sourceEndSec: roundSampleSec(source.end - a.startSec),
            startSec: roundSampleSec(start),
            gainDb: 0,
            fadeInSec: 0.006,
            fadeOutSec: 0.012
          }))
        phase.value = 'ready'
        return
      }
      if (id === generation) phase.value = 'empty'
    } catch {
      if (id === generation) phase.value = 'error'
    }
  }
  async function listen(index: number) {
    const clip = clips.value[index]
    if (!clip || phase.value === 'saving') return
    stop()
    const token = ++generation
    if (selected.value === index && phase.value === 'playing') {
      phase.value = 'ready'
      return
    }
    selected.value = index
    phase.value = 'render'
    try {
      const { context, output } = mix.transitionAudio.output()
      await context.resume()
      if (generation !== token) return
      const start = clip.startSec,
        end = start + clip.sourceEndSec - clip.sourceStartSec
      if (!active) return
      const target = active.pair.items[active.reverse ? 0 : 1]
      const backing: MixtapeSampleClip = {
        ...clip,
        id: 'backing-' + clip.id,
        kind: 'instrumental',
        trackId: target.track.id,
        ...(target.track.studioCuts?.length && {
          sourceCuts: target.track.studioCuts.map((c) => ({ ...c }))
        }),
        sourceStartSec: Math.max(0, start - target.startSec),
        sourceEndSec: end - target.startSec
      }
      const trackIds = [clip, backing].map((c) => 'sample:' + c.id)
      const buffer = await mix.transitionAudio.render(
        { start, end, trackIds, previewSample: [clip, backing] },
        () => token !== generation
      )
      if (generation !== token) return
      voice = context.createBufferSource()
      voice.buffer = buffer
      voice.connect(output)
      voice.onended = () => {
        if (generation === token) {
          voice?.disconnect()
          voice = undefined
          phase.value = 'ready'
        }
      }
      voice.start()
      phase.value = 'playing'
    } catch {
      if (token === generation) {
        stop()
        phase.value = 'error'
        selected.value = -1
      }
    }
  }
  async function insert() {
    const clip = clips.value[selected.value]
    if (!clip || !['playing', 'ready'].includes(phase.value)) return
    stop()
    const token = ++generation
    phase.value = 'saving'
    const lanes = resolveSampleLanePlacements(
      [...mix.sampleClips.clips.value, clip],
      mix.laneTracks.value,
      mix.resolveTrackDurationSeconds,
      true
    )
    const laneIndex = lanes.get(clip.id)
    const saved = laneIndex !== undefined && (await save({ ...clip, laneIndex }))
    if (token !== generation) return
    if (saved) close()
    else phase.value = 'ready'
  }
  watch(mix.sampleClips.clips, () => {
    if (names.value && phase.value !== 'saving') close()
  })
  watch(
    [
      mix.transportPlaying,
      mix.transportDecoding,
      mix.outputDialogVisible,
      mix.beatAlignDialogVisible,
      mix.autoGainDialogVisible
    ],
    (flags) => {
      if (names.value && flags.some(Boolean)) close()
    }
  )
  onScopeDispose(close)
  return { names, phrase, phase, clips, selected, swap, open, close, listen, insert }
}
