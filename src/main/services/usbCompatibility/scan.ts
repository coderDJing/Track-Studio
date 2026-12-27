import { setImmediate as yieldTurn } from 'node:timers/promises'
import type { Catalog, CatalogTrack } from '../../../shared/usbCompatibilityCatalog'
import type { CompatibilityProgress, CompatibilityReport } from '../../../shared/usbCompatibility'
import { inspectAudio } from './audio'
import type { AudioCache } from './cache'
import { probeHotCueSlots } from '../pioneerDeviceLibrary/compatibility/slots'
import { runPlaybackAwareBackgroundFileIo } from '../playbackForegroundActivity'

type ScanOptions = {
  catalog: Catalog
  fileSystem: string
  root: string
  cache?: AudioCache
  force: boolean
  runId: string
  signal: AbortSignal
  onProgress: (progress: CompatibilityProgress) => void
}

async function inspectCues(track: CatalogTrack, root: string, signal: AbortSignal) {
  const slots = new Map<string, number[] | undefined>()
  for (const entry of Object.values(track.entries)) {
    signal.throwIfAborted()
    if (!entry?.analyzePath || entry.ambiguous) continue
    const file = entry.analyzePath
    if (!slots.has(file)) slots.set(file, await probeHotCueSlots(root, file, signal, track.id))
    const observed = slots.get(file)
    if (observed) entry.hotCueSlots = [...new Set([...(entry.hotCueSlots ?? []), ...observed])]
  }
}

export async function scanAudioAndCues(options: ScanOptions) {
  const { catalog, fileSystem, root, cache, force, runId, signal, onProgress } = options
  const audio: CompatibilityReport['audio'] = Object.create(null)
  const revisions = new Map<string, string>()
  let cursor = 0,
    checked = 0,
    cached = 0,
    lastUpdate = 0
  const total = catalog.tracks.length
  const publish = () => onProgress({ runId, phase: 'tracks', checked, total, cached })
  publish()
  // At most two sequential readers. Yield between songs so playback and
  // cancellation can run, even on a warm volume.
  async function reader() {
    while (cursor < total) {
      signal.throwIfAborted()
      const track = catalog.tracks[cursor++]
      const probe = await runPlaybackAwareBackgroundFileIo(
        'usb-compatibility',
        {},
        async () => {
          signal.throwIfAborted()
          const result = await inspectAudio(root, track.path, cache, force, signal)
          await inspectCues(track, root, signal)
          return result
        },
        { priority: 'maintenance' }
      )
      if (probe.revision) revisions.set(track.id, probe.revision)
      audio[track.id] = probe.audio
      if (probe.cached) cached++
      signal.throwIfAborted()
      checked++
      if (Date.now() - lastUpdate >= 150) {
        publish()
        lastUpdate = Date.now()
      }
      await yieldTurn()
    }
  }
  const results = await Promise.allSettled([reader(), reader()])
  for (const r of results) if (r.status === 'rejected') throw r.reason
  signal.throwIfAborted()
  publish()
  const report: CompatibilityReport = {
    catalog,
    fileSystem,
    audio,
    cached,
    cacheAvailable: !!cache?.available
  }
  return { report, revisions }
}
