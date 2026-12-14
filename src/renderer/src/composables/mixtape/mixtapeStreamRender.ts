import { activeVstSlot } from '@shared/mixtapeVst'
import { masterVstTempo } from './mixtapeGlobalTempoState'
import { entryHasExactEnd } from './timelineTransportPositionMapping'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import type { MixtapeStreamDestination } from '@shared/mixtapeStudioExport'
import {
  MIXTAPE_EXPORT_STEM_BUSES,
  assignEntryExportBus,
  type MixtapeExportBusId
} from '@shared/mixtapeExportBuses'
import { isExportTail } from './mixtapeExportPreferences'
import { materializeExit } from './timelineExitRender'
import { applyTimelineTransportSync } from './timelineTransportSync'
import { createMixtapeTempoProbe, type MixtapeTempoTarget } from './mixtapeTempoProbe'
import type { TransportEntry } from './timelineTransportAudioData'
import type { MixtapeOutputProgressPayload } from './timelineTransportRenderWav'
import { entryAudibleEndSec } from './timelineSampleEffects'
import type { MixtapeStudioMaster } from '@shared/mixtapeStudioMaster'

export type SampleExport = { id: string; clip?: MixtapeSampleClip }
export type StreamOptions = {
  studioMaster?: MixtapeStudioMaster
  sample?: SampleExport
  stemProfile?: import('@shared/mixtapeStemProfiles').MixtapeStemProfile
  range?: { start: number; end: number }
  tailSec?: number
  id: string
  destination: MixtapeStreamDestination
  shouldAbort: () => boolean
  onProgress: (progress: MixtapeOutputProgressPayload) => void
}
export type RenderPart = {
  entry: TransportEntry
  start: number
  end: number
  sampleRate: number
  targets: MixtapeTempoTarget[]
  onlyStemId?: import('./timelineTransportAudioData').TransportStemId
}
export type StreamMix = (options: StreamOptions) => Promise<{ peak: number; sec: number }>
export const streamCommand = (id: string, action: string, params: Record<string, unknown> = {}) =>
  window.electron.ipcRenderer.invoke('mixtape:output-stream', { id, action, ...params })

// Compute sync once for the entire set. Individual voices can then render from start to
// finish with continuous R3, EQ and effect state, even across many disk-write blocks.
export async function streamMixEntries(
  entries: TransportEntry[],
  rate: number,
  options: StreamOptions,
  render: (part: RenderPart) => Promise<Pick<AudioBuffer, 'getChannelData'>>,
  release: (entry: TransportEntry) => void,
  muted: ReadonlySet<TransportEntry> = new Set()
) {
  const { id, onProgress, shouldAbort } = options
  const check = () => {
    if (shouldAbort()) throw Error('mixtape.outputCancelled')
  }
  if (options.tailSec !== undefined && !isExportTail(options.tailSec))
    throw Error('mixtape.exportTailInvalid')
  const naturalEnd = Math.max(
    ...entries.filter((entry) => !muted.has(entry)).map(entryAudibleEndSec),
    0
  )
  const clipEnd = entries.reduce(
    (end, e) => (e.echoTap ? end : Math.max(end, e.startSec + e.duration)),
    0
  )
  const end = clipEnd + (options.tailSec ?? Math.max(0, naturalEnd - clipEnd))
  const firstStart = Math.min(...entries.map((e) => e.startSec))
  const origin = options.sample ? firstStart : Math.min(0, firstStart)
  const { range } = options
  const requestedStart = range ? Math.round((range.start - origin) * rate) : 0
  const requestedEnd = range
    ? Math.round((range.end - origin) * rate)
    : Math.ceil((end - origin) * rate)
  if (
    range &&
    (options.sample ||
      range.start < 0 ||
      !Number.isSafeInteger(requestedStart) ||
      !Number.isSafeInteger(requestedEnd) ||
      requestedEnd <= requestedStart)
  )
    throw Error('mixtape.outputNoTracks')
  // Keep the original tempo clock and render voices from their true start. Include
  // limiter release and lookahead on both sides, then trim after mastering.
  const guard = range && options.studioMaster?.limiter
  const compressor = options.studioMaster?.compressor
  const preroll = range && compressor?.enabled ? Math.ceil(0.01 * compressor.release * rate) : 0
  // Stateful plug-ins (delays, reverbs) need the whole history for a range export.
  const hasVst = options.studioMaster?.vst?.some(activeVstSlot)
  const bpm = entries.find((e) => !e.sampleClip && e.bpm > 0)?.bpm ?? 120
  const firstFrame = hasVst
    ? 0
    : Math.max(0, requestedStart - Math.max(preroll, guard ? 2 * rate : 0))
  const stopFrame = requestedEnd + (guard ? Math.ceil(0.01 * rate) : 0)
  const renderEnd = Math.min(range ? origin + stopFrame / rate : end, naturalEnd)
  const frames = stopFrame - firstFrame
  const destination = range
    ? {
        ...options.destination,
        trimFrames: { start: requestedStart - firstFrame, end: requestedEnd - firstFrame }
      }
    : options.destination
  const context = new OfflineAudioContext(2, 128, rate)
  const probes = entries.map((e) =>
    createMixtapeTempoProbe({ buffer: null, initialTempo: e.tempoRatio })
  )
  const nodes = entries.map((entry, i) => ({
    trackId: entry.trackId,
    entry: entry.exitRender
      ? materializeExit({ ...entry, audioRef: undefined, stemAudioById: undefined })
      : entry,
    source: probes[i].source
  }))
  let master = ''
  await streamCommand(id, 'open', { destination, rate, frames })
  try {
    for (let n = 0; n <= Math.ceil((renderEnd - origin) * 120); n++) {
      const time = origin + Math.min(renderEnd - origin, n * (1 / 120))
      master = applyTimelineTransportSync({
        nodes,
        timelineSec: time,
        masterTrackId: master,
        audioCtx: context,
        automationAtSec: time - origin
      }).masterTrackId
      if (n % 512 === 0) {
        check()
        await new Promise((r) => setTimeout(r, 0))
      }
    }
    const trackDeckMap = new Map<string, 'deckA' | 'deckB'>()
    for (const [i, entry] of entries.entries()) {
      check()
      if (muted.has(entry) || entry.startSec >= renderEnd) continue
      const exportBus = options.destination.exportBuses
        ? assignEntryExportBus(entry, trackDeckMap)
        : undefined
      const startFrame = Math.max(0, Math.floor(((entry.startSec - origin) * rate) / 128) * 128)
      const lastFrame = Math.min(
        Math.ceil((renderEnd - origin) * rate),
        Math.ceil(
          (entryAudibleEndSec(entry) - origin + (entryHasExactEnd(entry) ? 0 : 0.02)) * rate
        )
      )
      const writeFrom = Math.max(startFrame, firstFrame)
      const writeUntil = Math.min(lastFrame, stopFrame)
      if (writeUntil <= writeFrom) continue
      // A render begins on the same 128-frame quantum as the complete master.
      const basePart: RenderPart = {
        entry,
        start: origin + startFrame / rate,
        end: origin + lastFrame / rate,
        sampleRate: rate,
        targets: probes[i]
          .readTargets()
          .map((target) => ({ ...target, time: target.time + origin }))
      }
      const rendered = await render(basePart)
      async function writeRenderedToStream(
        buf: Pick<AudioBuffer, 'getChannelData'>,
        bus?: MixtapeExportBusId,
        busOnly = false
      ) {
        const l = buf.getChannelData(0),
          r = buf.getChannelData(1)
        for (let from = writeFrom - startFrame; from < writeUntil - startFrame; from += 65536) {
          check()
          const count = Math.min(65536, writeUntil - startFrame - from),
            block = new Float32Array(count * 2)
          for (let k = 0; k < count; k++) {
            block[2 * k] = l[from + k]
            block[2 * k + 1] = r[from + k]
          }
          await streamCommand(id, 'add', {
            frame: startFrame + from - firstFrame,
            samples: block,
            ...(bus ? { bus } : {}),
            ...(busOnly ? { busOnly: true } : {})
          })
        }
      }
      await writeRenderedToStream(rendered, exportBus, false)
      if (options.destination.exportStemBuses) {
        if (entry.sampleClip) {
          if (!exportBus) await writeRenderedToStream(rendered, 'samples', true)
        } else if (entry.stemAudioById) {
          for (const stemId of MIXTAPE_EXPORT_STEM_BUSES) {
            if (!entry.stemAudioById[stemId]) continue
            check()
            const stemRendered = await render({ ...basePart, onlyStemId: stemId })
            await writeRenderedToStream(stemRendered, stemId, true)
          }
        } else {
          await writeRenderedToStream(rendered, 'inst', true)
        }
      }
      release(entry)
      onProgress({
        stageKey: 'mixtape.outputProgressRendering',
        done: i + 1,
        total: entries.length,
        percent: Math.round((94 * (i + 1)) / entries.length)
      })
    }
    const peak = await streamCommand(
      id,
      'peak',
      hasVst
        ? {
            studioMaster: options.studioMaster,
            offset: origin + firstFrame / rate,
            bpm,
            tempo: masterVstTempo(bpm)
          }
        : options.studioMaster?.compressor?.enabled && !options.studioMaster.limiter
          ? { studioMaster: options.studioMaster }
          : {}
    )
    return { peak: peak.peak, sec: peak.sec + origin + firstFrame / rate }
  } catch (err) {
    await streamCommand(id, 'cancel')
    throw err
  }
}
