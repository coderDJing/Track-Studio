import { stemAutomationSpans, type ReadGain } from './timelineStemAutomationSpans'
import { mergeTrackRanges } from '@shared/mixtapeVocalOnly'
import { WINDOW_SAMPLE_RATE, type WindowStem } from '@shared/mixtapeLibraryMatch'
import { readStemWindowBuffers } from './mixtapeStemWindowBuffers'
import { resolveTransportEntryTimeMap } from './timelineTransportPlaybackRate'
import type { TransportEntry } from './timelineTransportAudioData'

export function stereoPcm(bytes: Uint8Array, start = 0) {
  const pcm = new Float32Array(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  )
  const offset = Math.round(start * WINDOW_SAMPLE_RATE),
    frames = Math.floor(pcm.length / 2)
  if (!frames) throw Error('Empty preview audio')
  const buffer = new AudioBuffer({
    sampleRate: WINDOW_SAMPLE_RATE,
    numberOfChannels: 2,
    length: offset + frames
  })
  for (let ch = 0; ch < 2; ch++) {
    const out = buffer.getChannelData(ch)
    for (let i = 0; i < frames; i++) out[offset + i] = pcm[2 * i + ch]
  }
  return buffer
}
export async function prepareAuditionStems(
  entries: TransportEntry[],
  range: { start: number; end: number },
  stale?: () => boolean,
  gain?: ReadGain
) {
  for (const e of entries) {
    if (!e.windowSource || stale?.()) continue
    const map = resolveTransportEntryTimeMap(e)
    const from = e.localStartSec + (e.exitRender ? 0 : Math.max(0, range.start - e.startSec))
    const to = e.localStartSec + Math.min(e.duration, range.end - e.startSec)
    if (e.rangeStems && gain) {
      // Keep the full original for unedited bars. Only run separation around
      // unequal stem faders, including automation underneath a restored range.
      const spans = stemAutomationSpans(
        { entry: e, end: Math.min(range.end, e.startSec + e.duration) },
        gain
      )
      const windows = spans.flatMap((span) => {
        const lo = Math.max(from, e.localStartSec + span.start)
        const hi = Math.min(to, e.localStartSec + span.end)
        if (lo >= hi) return []
        const feed = e.exitRender ? e.exitRender.beat * (e.exitRender.kind === 'roll' ? 2 : 1) : 0
        const window = sourceWindow(
          map,
          feed ? e.localStartSec : lo,
          feed ? e.localStartSec + feed : hi,
          e.sourceDuration
        )
        return [{ startSec: window.start, endSec: window.end }]
      })
      if (!windows.length) {
        e.originalOnly = true
        e.stemAudioById = undefined
      } else {
        const compact = mergeTrackRanges(windows).map((r) => ({ start: r.startSec, end: r.endSec }))
        Object.assign(
          e,
          await readStemWindowBuffers(
            e,
            compact,
            (start, end) =>
              window.electron.ipcRenderer.invoke('mixtape:audition-stems', {
                filePath: e.windowSource,
                start,
                end
              }),
            stale
          )
        )
      }
      continue
    }
    const { start, end } = sourceWindow(map, from, to, e.sourceDuration)
    if (e.sampleClip) {
      const buffers = await readStemWindowBuffers(
        e,
        [{ start, end }],
        (left, right) =>
          window.electron.ipcRenderer.invoke('mixtape:audition-stems', {
            filePath: e.windowSource,
            start: left,
            end: right
          }),
        stale
      )
      if (stale?.()) return
      Object.assign(e, buffers)
      continue
    }
    // Sequenced loops explicitly address frames in the full source. Other previews
    // can use the compact slice directly, even near the end of a long recording.
    e.windowOrigin = (e.playbackSequence?.segments?.length ?? 0) > 1 ? 0 : start
    const data: Record<WindowStem | 'original', Uint8Array> =
      await window.electron.ipcRenderer.invoke('mixtape:audition-stems', {
        filePath: e.windowSource,
        start,
        end
      })
    if (stale?.()) return
    if (e.audioRef && !e.sampleClip)
      e.audioRef = { ...e.audioRef, audioBuffer: stereoPcm(data.original, start - e.windowOrigin) }
    const stems: TransportEntry['stemAudioById'] = {}
    for (const stemId of Object.keys(data) as WindowStem[]) {
      if (!e.stemAudioById?.[stemId]) continue
      stems[stemId] = {
        stemId,
        filePath: e.filePath + '#' + stemId + '@' + start,
        decodeMode: 'browser',
        audioBuffer: stereoPcm(data[stemId], start - e.windowOrigin)
      }
    }
    e.stemAudioById = stems
  }
}

export function sourceWindow(
  map: { mapLocalToSource: (sec: number) => number },
  from: number,
  to: number,
  duration: number
) {
  let min = Infinity,
    max = 0
  for (let pos = from; pos < to + 0.051; pos += 0.05) {
    const sec = map.mapLocalToSource(Math.min(pos, to))
    min = Math.min(sec, min)
    max = Math.max(sec, max)
  }
  return { start: Math.max(0, Math.floor(min) - 1), end: Math.min(duration, Math.ceil(max) + 1) }
}
