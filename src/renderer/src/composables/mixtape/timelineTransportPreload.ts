import type { Ref } from 'vue'
import { RendererFilePathMap, RendererFilePathSet } from '@renderer/utils/filePathComparison'
import type {
  TransportAudioRef,
  TransportEntry,
  TransportStemAudioRef
} from '@renderer/composables/mixtape/timelineTransportAudioData'

export type PreloadAudioRef = TransportAudioRef | TransportStemAudioRef

const TRANSPORT_PRELOAD_PRIORITY_TRACK_LIMIT = 3

const resolveTransportPreloadConcurrencyCap = () => {
  const logicalCpuCount =
    typeof navigator !== 'undefined' ? Math.max(1, Number(navigator.hardwareConcurrency) || 1) : 4
  return logicalCpuCount >= 16
    ? 8
    : logicalCpuCount >= 12
      ? 6
      : logicalCpuCount >= 8
        ? 5
        : logicalCpuCount >= 4
          ? 4
          : 3
}

export type TransportPreloadSchedulerDeps = {
  playheadSec: Ref<number>
  transportPreloading: Ref<boolean>
  transportPreloadTotal: Ref<number>
  transportPreloadDone: Ref<number>
  transportPreloadFailed: Ref<number>
  isStemMixMode: () => boolean
  resolveTransportPriorityTrackLimit?: () => number
  buildTransportEntries: () => { entries: TransportEntry[] }
  entryAudioRefs: (entry: TransportEntry, stemMode?: boolean) => PreloadAudioRef[]
  ensureDecodedAudio: (audioRef: PreloadAudioRef) => Promise<AudioBuffer>
  readTransportBufferCache: (filePath: string) => AudioBuffer | null
  transportDecodedBufferCache: RendererFilePathMap<AudioBuffer>
}

export const createTransportPreloadScheduler = (deps: TransportPreloadSchedulerDeps) => {
  let transportPreloadVersion = 0
  let transportPreloadTimer: ReturnType<typeof setTimeout> | null = null

  const clearTransportPreloadTimer = () => {
    if (!transportPreloadTimer) return
    clearTimeout(transportPreloadTimer)
    transportPreloadTimer = null
  }

  const resetTransportPreloadProgress = () => {
    deps.transportPreloadTotal.value = 0
    deps.transportPreloadDone.value = 0
    deps.transportPreloadFailed.value = 0
  }

  const cancelTransportPreload = () => {
    transportPreloadVersion += 1
    deps.transportPreloading.value = false
    clearTransportPreloadTimer()
  }

  const collectUniqueTransportAudios = (entries: TransportEntry[]): PreloadAudioRef[] => {
    const unique = new RendererFilePathMap<PreloadAudioRef>()
    for (const entry of entries) {
      if (entry.windowSource) continue
      for (const ref of deps.entryAudioRefs(entry)) unique.set(ref.filePath, ref)
    }
    return Array.from(unique.values())
  }

  const collectPriorityPreloadPaths = (entries: TransportEntry[]): Set<string> => {
    const selectedEntries: TransportEntry[] = []
    const selectedTrackIds = new Set<string>()
    const focusSec = Math.max(0, Number(deps.playheadSec.value) || 0)
    const baseTrackLimit = deps.isStemMixMode() ? 2 : TRANSPORT_PRELOAD_PRIORITY_TRACK_LIMIT
    // 展开到 4 轨时，同时发声的曲目会多于 3 首，预加载优先级窗口要跟着放大。
    const requestedTrackLimit = Math.floor(Number(deps.resolveTransportPriorityTrackLimit?.()) || 0)
    const priorityTrackLimit = Math.max(
      baseTrackLimit,
      Number.isFinite(requestedTrackLimit) ? requestedTrackLimit : baseTrackLimit
    )
    const overlapping: TransportEntry[] = []
    const upcoming: TransportEntry[] = []
    const previous: TransportEntry[] = []

    for (const entry of entries) {
      const startSec = Math.max(0, Number(entry.startSec) || 0)
      const endSec = startSec + Math.max(0, Number(entry.duration) || 0)
      if (focusSec >= startSec && focusSec < endSec) {
        overlapping.push(entry)
        continue
      }
      if (startSec >= focusSec) {
        upcoming.push(entry)
        continue
      }
      previous.push(entry)
    }

    overlapping.sort((a, b) => a.startSec - b.startSec)
    upcoming.sort((a, b) => a.startSec - b.startSec)
    previous.sort((a, b) => b.startSec - a.startSec)

    const appendEntries = (candidates: TransportEntry[]) => {
      for (const entry of candidates) {
        if (selectedEntries.length >= priorityTrackLimit) return
        if (selectedTrackIds.has(entry.trackId)) continue
        selectedTrackIds.add(entry.trackId)
        selectedEntries.push(entry)
      }
    }

    appendEntries(overlapping)
    appendEntries(upcoming)
    appendEntries(previous)
    if (!selectedEntries.length) {
      appendEntries([...entries].sort((a, b) => a.startSec - b.startSec))
    }

    return new Set(collectUniqueTransportAudios(selectedEntries).map((ref) => ref.filePath))
  }

  const runTransportPreloadBatch = async (
    audioRefs: PreloadAudioRef[],
    version: number,
    trackVisibleProgress: boolean
  ) => {
    if (!audioRefs.length) return
    let cursor = 0
    const workerCount = Math.max(
      1,
      Math.min(resolveTransportPreloadConcurrencyCap(), audioRefs.length)
    )
    const workers = Array.from({ length: workerCount }, async () => {
      while (true) {
        if (version !== transportPreloadVersion) return
        const index = cursor
        cursor += 1
        if (index >= audioRefs.length) return
        const audioRef = audioRefs[index]
        try {
          await deps.ensureDecodedAudio(audioRef)
        } catch (error) {
          console.error('[mixtape-transport] 预解码失败:', audioRef.filePath, error)
          if (trackVisibleProgress && version === transportPreloadVersion) {
            deps.transportPreloadFailed.value += 1
          }
        } finally {
          if (trackVisibleProgress && version === transportPreloadVersion) {
            deps.transportPreloadDone.value += 1
          }
        }
      }
    })
    await Promise.all(workers)
  }

  const preloadTransportBuffers = async () => {
    const version = ++transportPreloadVersion
    const plan = deps.buildTransportEntries()
    const uniqueAudios = collectUniqueTransportAudios(plan.entries)
    const keepPaths = new RendererFilePathSet(uniqueAudios.map((item) => item.filePath))
    for (const key of Array.from(deps.transportDecodedBufferCache.keys())) {
      if (!keepPaths.has(key)) {
        deps.transportDecodedBufferCache.delete(key)
      }
    }
    if (!uniqueAudios.length) {
      deps.transportPreloading.value = false
      resetTransportPreloadProgress()
      return
    }
    const priorityPaths = collectPriorityPreloadPaths(plan.entries)
    let visibleDone = 0
    const priorityPending: PreloadAudioRef[] = []
    const backgroundPending: PreloadAudioRef[] = []
    for (const audioRef of uniqueAudios) {
      const cached = deps.readTransportBufferCache(audioRef.filePath)
      if (cached) {
        audioRef.audioBuffer = cached
        if (priorityPaths.has(audioRef.filePath)) {
          visibleDone += 1
        }
        continue
      }
      if (priorityPaths.has(audioRef.filePath)) {
        priorityPending.push(audioRef)
      } else {
        backgroundPending.push(audioRef)
      }
    }
    deps.transportPreloadTotal.value = visibleDone + priorityPending.length
    deps.transportPreloadDone.value = visibleDone
    deps.transportPreloadFailed.value = 0
    if (!priorityPending.length) {
      deps.transportPreloading.value = false
      resetTransportPreloadProgress()
      if (backgroundPending.length) {
        await runTransportPreloadBatch(backgroundPending, version, false)
      }
      return
    }
    deps.transportPreloading.value = true
    await runTransportPreloadBatch(priorityPending, version, true)
    if (version !== transportPreloadVersion) return
    deps.transportPreloading.value = false
    resetTransportPreloadProgress()
    if (!backgroundPending.length) return
    await runTransportPreloadBatch(backgroundPending, version, false)
  }

  const scheduleTransportPreload = () => {
    clearTransportPreloadTimer()
    transportPreloadTimer = setTimeout(() => {
      transportPreloadTimer = null
      void preloadTransportBuffers()
    }, 80)
  }

  return {
    scheduleTransportPreload,
    cancelTransportPreload
  }
}
