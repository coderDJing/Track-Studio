import { entryHasExactEnd } from './timelineTransportPositionMapping'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import type { MixtapeStreamDestination } from '@shared/mixtapeStudioExport'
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
  const renderEnd = Math.min(end, naturalEnd)
  const firstStart = Math.min(...entries.map((e) => e.startSec))
  const origin = options.sample ? firstStart : Math.min(0, firstStart)
  const frames = Math.ceil((end - origin) * rate)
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
  await streamCommand(id, 'open', { destination: options.destination, rate, frames })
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
    for (const [i, entry] of entries.entries()) {
      check()
      if (muted.has(entry) || entry.startSec >= renderEnd) continue
      const startFrame = Math.max(0, Math.floor(((entry.startSec - origin) * rate) / 128) * 128)
      const lastFrame = Math.min(
        Math.ceil((renderEnd - origin) * rate),
        Math.ceil(
          (entryAudibleEndSec(entry) - origin + (entryHasExactEnd(entry) ? 0 : 0.02)) * rate
        )
      )
      if (lastFrame <= startFrame) continue
      // A render begins on the same 128-frame quantum as the complete master.
      const rendered = await render({
        entry,
        start: origin + startFrame / rate,
        end: origin + lastFrame / rate,
        sampleRate: rate,
        targets: probes[i]
          .readTargets()
          .map((target) => ({ ...target, time: target.time + origin }))
      })
      const l = rendered.getChannelData(0),
        r = rendered.getChannelData(1)
      for (let from = 0; from < lastFrame - startFrame; from += 65536) {
        check()
        const count = Math.min(65536, lastFrame - startFrame - from),
          block = new Float32Array(count * 2)
        for (let k = 0; k < count; k++) {
          block[2 * k] = l[from + k]
          block[2 * k + 1] = r[from + k]
        }
        await streamCommand(id, 'add', { frame: startFrame + from, samples: block })
      }
      release(entry)
      onProgress({
        stageKey: 'mixtape.outputProgressRendering',
        done: i + 1,
        total: entries.length,
        percent: Math.round((94 * (i + 1)) / entries.length)
      })
    }
    const peak = await streamCommand(id, 'peak')
    return { peak: peak.peak, sec: peak.sec + origin }
  } catch (err) {
    await streamCommand(id, 'cancel')
    throw err
  }
}
