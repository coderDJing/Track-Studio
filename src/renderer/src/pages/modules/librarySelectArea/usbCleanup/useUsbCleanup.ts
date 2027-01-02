import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type {
  UsbArtworkApplyRequest,
  UsbArtworkApplied,
  UsbMediaRepairApplied,
  UsbMediaRepairPreview,
  UsbCleanupItem,
  UsbCleanupPlan,
  UsbCleanupProgress,
  UsbCleanupReport,
  UsbCleanupRequest,
  UsbCleanupResponse,
  UsbCleanupSelection
} from '@shared/pioneerUsbCleanup'
import emitter from '@renderer/utils/mitt'
import { clearRekordboxSourceCachesByKind } from '@renderer/utils/rekordboxLibraryCache'
import type { PioneerDriveIcon } from '../useRekordboxSourceIcons'
import { cleanupAudioPath } from './usbCleanupMedia'
import { art, formatSpace, isAudio, summarize, tr } from './usbCleanupRows'

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

function unwrap<T>(response: UsbCleanupResponse<T>) {
  if (!response.ok) throw new Error(response.error)
  return response.result
}

export function useUsbCleanup(drive: PioneerDriveIcon) {
  const ipc = window.electron.ipcRenderer
  const source = { rootPath: drive.path, usbUuid: drive.usbUuid ?? '' }
  const runId = ref('')
  const mode = ref<'idle' | 'scanning' | 'preparing' | 'applying' | 'identifying'>('idle')
  const changed = ref(false)
  const actionBusy = ref(false)
  const repairing = ref(false)
  const busy = computed(() => actionBusy.value || !['idle', 'scanning'].includes(mode.value))
  const scanning = computed(() => mode.value === 'scanning')
  const report = shallowRef<UsbCleanupReport>()
  const progress = shallowRef<UsbCleanupProgress>()
  const items = shallowRef<UsbCleanupItem[]>([])
  const checked = shallowRef(new Set<string>())
  const summary = computed(() => summarize(items.value, checked.value))
  const selectedTracks = computed(() => summary.value.selection.filter(isAudio))
  const plan = shallowRef<UsbCleanupPlan>()
  const mediaPlan = shallowRef<UsbMediaRepairPreview>()
  const error = ref('')
  const notice = ref('')
  const complete = computed(() => !!runId.value && !!report.value?.complete && !error.value)
  const canPrepare = computed(
    () =>
      complete.value &&
      !busy.value &&
      !plan.value &&
      !mediaPlan.value &&
      summary.value.selection.length > 0
  )

  // Coalesce streamed batches; only the final report can enable a mutation.
  const partial = new Map<string, UsbCleanupItem>()
  let flushTimer: ReturnType<typeof setTimeout> | undefined
  function flush() {
    clearTimeout(flushTimer)
    flushTimer = undefined
    items.value = [...partial.values()]
  }
  const unsubscribe = ipc.on(
    'pioneer-device-library:cleanup-progress',
    (_event: unknown, data: UsbCleanupProgress) => {
      if (
        !runId.value ||
        data.runId !== runId.value ||
        (mode.value === 'idle' && !actionBusy.value)
      )
        return
      progress.value = data
      if (!scanning.value || !data.items?.length) return
      for (const item of data.items) partial.set(item.id, item)
      flushTimer ??= setTimeout(flush, 180)
    }
  )

  function release() {
    clearTimeout(flushTimer)
    flushTimer = undefined
    partial.clear()
    const id = runId.value
    runId.value = ''
    mode.value = 'idle'
    plan.value = undefined
    mediaPlan.value = undefined
    if (id) {
      void ipc.invoke('pioneer-device-library:cleanup-cancel', id).catch((err: unknown) => {
        console.error('[usb-cleanup] cancel failed', err)
      })
    }
  }
  function invalidate(err: unknown) {
    // A failed write may have been partially committed. A fresh scan is the only
    // way to enable another operation, even if an IPC failure has no message.
    release()
    error.value = message(err).trim() || tr('failed')
  }
  function stopScan() {
    if (!scanning.value) return
    flush()
    release()
    notice.value = tr('stopped')
  }

  async function scan(status = '') {
    if (busy.value || scanning.value) return
    release()
    const request: UsbCleanupRequest = { ...source, runId: crypto.randomUUID() }
    runId.value = request.runId
    mode.value = 'scanning'
    progress.value = { runId: request.runId, phase: 'library', checked: 0 }
    error.value = ''
    notice.value = status
    report.value = undefined
    items.value = []
    checked.value = new Set()
    try {
      const response: UsbCleanupResponse<UsbCleanupReport> = await ipc.invoke(
        'pioneer-device-library:cleanup-scan',
        request
      )
      if (request.runId !== runId.value) return
      report.value = unwrap(response)
      items.value = report.value.items
      return report.value
    } catch (err) {
      if (request.runId !== runId.value) return
      flush()
      invalidate(err)
    } finally {
      if (request.runId === runId.value) {
        clearTimeout(flushTimer)
        flushTimer = undefined
        partial.clear()
        mode.value = 'idle'
      }
    }
  }

  async function prepare() {
    if (!canPrepare.value) return
    const request: UsbCleanupSelection = {
      ...source,
      runId: runId.value,
      ids: summary.value.selection.map((item) => item.id)
    }
    notice.value = ''
    mode.value = 'preparing'
    progress.value = { runId: runId.value, phase: 'verify', checked: 0 }
    try {
      const response: UsbCleanupResponse<UsbCleanupPlan> = await ipc.invoke(
        'pioneer-device-library:cleanup-prepare',
        request
      )
      if (request.runId === runId.value) plan.value = unwrap(response)
    } catch (err) {
      if (request.runId === runId.value) invalidate(err)
    } finally {
      if (request.runId === runId.value) mode.value = 'idle'
    }
  }

  function notifyChanged() {
    changed.value = true
    clearRekordboxSourceCachesByKind('usb')
    emitter.emit('pioneerUsb/changed', { rootPath: drive.path })
  }

  function stopIdentifying() {
    if (mode.value !== 'identifying') return
    release()
    void scan(tr('media.stopped'))
  }

  async function identifyMedia() {
    if (!complete.value || busy.value || plan.value || repairing.value || mediaPlan.value) return
    const id = runId.value
    notice.value = ''
    mode.value = 'identifying'
    progress.value = { runId: id, phase: 'identify', checked: 0 }
    try {
      const response: UsbCleanupResponse<UsbMediaRepairPreview> = await ipc.invoke(
        'pioneer-device-library:cleanup-media-preview',
        { runId: id }
      )
      if (runId.value === id) mediaPlan.value = unwrap(response)
    } catch (err) {
      if (runId.value === id) invalidate(err)
    } finally {
      if (runId.value === id) mode.value = 'idle'
    }
  }

  async function applyMedia() {
    const preview = mediaPlan.value
    if (!complete.value || busy.value || !preview?.token) return
    const id = runId.value
    mode.value = 'applying'
    progress.value = { runId: id, phase: 'verify', checked: 0 }
    let applied: UsbMediaRepairApplied | undefined
    let failure = ''
    try {
      const response: UsbCleanupResponse<UsbMediaRepairApplied> = await ipc.invoke(
        'pioneer-device-library:cleanup-media-apply',
        { runId: id, token: preview.token }
      )
      applied = unwrap(response)
    } catch (err) {
      failure = [tr('media.failed'), message(err)].filter(Boolean).join(' · ')
    }
    if (runId.value !== id) return
    release()
    notifyChanged()
    const fresh = await scan(failure || tr('media.checking'))
    if (!applied) return
    if (!fresh || fresh !== report.value) {
      if (error.value) notice.value = tr('media.unverified')
      return
    }
    const targets = new Set(
      [
        ...preview.renames.map((entry) => entry.to),
        ...preview.artwork.map((entry) => entry.path)
      ].map((p) => p.toLowerCase())
    )
    const verified =
      fresh.complete &&
      applied.renamed === preview.renames.length &&
      applied.created === preview.artwork.length &&
      !fresh.items.some((item) => item.issue && targets.has(item.path.toLowerCase()))
    notice.value = verified
      ? tr('media.done', { ...applied, skipped: preview.skipped.length })
      : tr('media.unverified')
  }

  async function repairArtwork(selections: UsbArtworkApplyRequest['selections'], paths: string[]) {
    if (!complete.value || busy.value || !selections.length) return
    const request: UsbArtworkApplyRequest = { runId: runId.value, selections }
    const targets = new Set(paths.map((path) => path.toLowerCase()))
    actionBusy.value = true
    progress.value = { runId: request.runId, phase: 'verify', checked: 0 }
    let applied: UsbArtworkApplied | undefined
    let failure = ''
    try {
      const response: UsbCleanupResponse<UsbArtworkApplied> = await ipc.invoke(
        'pioneer-device-library:cleanup-artwork-apply',
        request
      )
      applied = unwrap(response)
    } catch (err) {
      failure = [art('failed'), message(err)].filter(Boolean).join(' · ')
    } finally {
      actionBusy.value = false
    }
    if (request.runId !== runId.value) return
    // A write consumes its scan session, even if only some images reached the drive.
    repairing.value = false
    release()
    notifyChanged()
    const fresh = await scan(failure || art('checking'))
    if (!applied) return
    if (!fresh || fresh !== report.value) {
      if (!fresh && error.value) notice.value = art('notVerified')
      return
    }
    notice.value =
      fresh.complete &&
      applied.files === targets.size &&
      applied.groups === selections.length &&
      !fresh.items.some((item) => targets.has(item.path.toLowerCase()))
        ? art('done', { count: applied.groups, files: applied.files })
        : art('notVerified')
  }

  async function apply() {
    const preview = plan.value
    if (!complete.value || !preview || busy.value) return
    const id = runId.value
    mode.value = 'applying'
    progress.value = { runId: id, phase: 'verify', checked: 0 }
    try {
      const response: UsbCleanupResponse<boolean> = await ipc.invoke(
        'pioneer-device-library:cleanup-apply',
        { runId: id, token: preview.token }
      )
      if (runId.value !== id) return
      if (!unwrap(response)) throw new Error(tr('failed'))
      const paths = new Set(preview.paths)
      const filePaths = selectedTracks.value
        .filter((item) => paths.has(item.path))
        .map((item) => cleanupAudioPath(drive, item))
      if (filePaths.length)
        emitter.emit('pioneerUsb/tracks-deleted', { rootPath: drive.path, filePaths })
    } catch (err) {
      if (runId.value === id) invalidate(err)
    } finally {
      plan.value = undefined
      mode.value = 'idle'
      // A write error can also mean that part of the plan reached the drive.
      notifyChanged()
    }
    if (runId.value === id) {
      void scan(
        [
          tr('done', { count: preview.files, size: formatSpace(preview.bytes) }),
          preview.localBytes && tr('local', { size: formatSpace(preview.localBytes) })
        ]
          .filter(Boolean)
          .join(' · ')
      )
    }
  }

  onMounted(() => {
    void scan()
  })
  onBeforeUnmount(() => {
    unsubscribe()
    release()
  })
  return {
    items,
    report,
    progress,
    error,
    notice,
    mode,
    busy,
    actionBusy,
    scanning,
    complete,
    runId,
    checked,
    summary,
    selectedTracks,
    plan,
    canPrepare,
    changed,
    scan,
    stopScan,
    release,
    prepare,
    apply,
    repairing,
    repairArtwork,
    mediaPlan,
    identifyMedia,
    stopIdentifying,
    applyMedia,
    notifyChanged
  }
}
