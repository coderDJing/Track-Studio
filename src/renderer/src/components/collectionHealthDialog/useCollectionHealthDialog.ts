import { useDuplicateCueReview } from './useDuplicateCueReview'
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import { t, toLibraryDisplayName } from '@renderer/utils/translate'
import confirm from '@renderer/components/confirmDialog'
import emitter from '@renderer/utils/mitt'
import { useRuntimeStore } from '@renderer/stores/runtime'
import showEditMetadataDialog from '@renderer/components/editMetadataDialog'
import { mergeQualitySnapshot } from '@shared/collectionHealth'
import type {
  CollectionHealthAcoustIdStatus,
  CollectionHealthGenreGroup,
  CollectionHealthAlbumGroup,
  CollectionHealthAlbumVariant,
  CollectionHealthActionResponse,
  CollectionHealthCheck,
  CollectionHealthCoverPreviewResponse,
  CollectionHealthCoverProposal,
  CollectionHealthCoverUndoRef,
  CollectionHealthDuplicateGroup,
  CollectionHealthQualityRequest,
  CollectionHealthSnapshot,
  CollectionHealthTrackHit,
  CollectionHealthTrackRef,
  CollectionHealthUnifyAlbumRequest,
  CollectionHealthUnifyGenreRequest
} from '@shared/collectionHealth'
import {
  isCurrentRendererWindowsPathPlatform,
  normalizeFilePathForComparison
} from '@shared/filePathComparison'
import { fetchAcoustIdKeyStatus } from '@renderer/utils/acoustid'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'

const LOW_BITRATE_STORAGE_KEY = 'FRKB_COLLECTION_HEALTH_LOW_BITRATE'
const DEFAULT_LOW_BITRATE = 192

export const LOW_BITRATE_OPTIONS = [128, 160, 192, 256, 320]

export const COLLECTION_HEALTH_CHECK_ORDER: CollectionHealthCheck[] = [
  'lowBitrate',
  'quality',
  'corrupt',
  'noCover',
  'albumTags',
  'incompleteAlbums',
  'genreTags',
  'duplicates'
]

const refOf = (hit: { listRoot: string; filePath: string }) => ({
  listRoot: hit.listRoot,
  filePath: hit.filePath
})

const filePathKey = (value: string) =>
  normalizeFilePathForComparison(value, isCurrentRendererWindowsPathPlatform())

type HealthLocateLibrary = 'FilterLibrary' | 'CuratedLibrary' | 'SetLibrary' | 'MixtapeLibrary'

const isHealthLocateLibrary = (value: string): value is HealthLocateLibrary =>
  value === 'FilterLibrary' ||
  value === 'CuratedLibrary' ||
  value === 'SetLibrary' ||
  value === 'MixtapeLibrary'

const readStoredThreshold = (): number => {
  try {
    const raw = Number(localStorage.getItem(LOW_BITRATE_STORAGE_KEY))
    if (LOW_BITRATE_OPTIONS.includes(raw)) return raw
  } catch {}
  return DEFAULT_LOW_BITRATE
}

const acoustIdNoticeText = (status: CollectionHealthAcoustIdStatus | null | undefined) => {
  if (status === 'missing') return t('collectionHealth.noCover.missingKey')
  if (status === 'invalid') return t('collectionHealth.noCover.invalidKey')
  if (status === 'unavailable') return t('collectionHealth.noCover.unavailableKey')
  return ''
}

export function useCollectionHealthDialog(props: { libraryName: string }) {
  const runtime = useRuntimeStore()

  // Revisions are immutable. Avoid creating deep proxies for every measured track.
  const snapshot = shallowRef<CollectionHealthSnapshot | null>(null)
  const loading = ref(true)
  const actionBusy = ref(false)
  const loadError = ref('')
  const coverPreview = ref<CollectionHealthCoverPreviewResponse | null>(null)
  const coverUndo = ref<CollectionHealthCoverUndoRef[]>([])
  let wroteInCurrentReview = false
  const acoustIdStatus = ref<CollectionHealthAcoustIdStatus | null>(null)
  const threshold = ref<number>(readStoredThreshold())

  const libraryDisplayName = computed(() => toLibraryDisplayName(props.libraryName))

  const enabledChecks = computed<CollectionHealthCheck[]>(() => {
    if (props.libraryName === 'CuratedLibrary') return [...COLLECTION_HEALTH_CHECK_ORDER]
    if (props.libraryName === 'FilterLibrary')
      return ['lowBitrate', 'quality', 'corrupt', 'genreTags', 'duplicates']
    return ['lowBitrate', 'quality', 'corrupt', 'duplicates']
  })

  const activeCheck = ref<CollectionHealthCheck>('lowBitrate')
  watch(enabledChecks, (list) => {
    if (!list.includes(activeCheck.value)) activeCheck.value = list[0]
  })

  const scanToken = ref('')
  let disposed = false
  const requestId = computed(() =>
    !loading.value && snapshot.value?.clientToken === scanToken.value
      ? (snapshot.value?.requestId ?? 0)
      : 0
  )

  const checkResult = (check: CollectionHealthCheck) => snapshot.value?.checks[check] ?? null
  const qualityRunning = computed(() => checkResult('quality')?.status === 'working')
  const qualityPending = ref(false)

  const probeTotal = computed(
    () =>
      (snapshot.value?.checks.duplicates.total ?? 0) + (snapshot.value?.checks.corrupt.total ?? 0)
  )
  const probeDone = computed(
    () => (snapshot.value?.checks.duplicates.done ?? 0) + (snapshot.value?.checks.corrupt.done ?? 0)
  )
  const probePercent = computed(() =>
    probeTotal.value > 0 ? Math.round((probeDone.value / probeTotal.value) * 100) : 0
  )
  const probing = computed(() => {
    const duplicateStatus = snapshot.value?.checks.duplicates.status
    const corruptStatus = snapshot.value?.checks.corrupt.status
    return (
      duplicateStatus === 'working' ||
      duplicateStatus === 'waiting-idle' ||
      corruptStatus === 'working' ||
      corruptStatus === 'waiting-idle'
    )
  })

  const thresholdOptions = LOW_BITRATE_OPTIONS.map((value) => ({
    label: t('collectionHealth.lowBitrate.thresholdOption', { kbps: value }),
    value
  }))

  const checkCount = (check: CollectionHealthCheck): number => checkResult(check)?.hitCount ?? 0

  let recovery: { id: number; revision: number } | undefined
  async function refreshSnapshot(id: number, revision: number) {
    if (recovery?.id === id) {
      recovery.revision = Math.max(recovery.revision, revision)
      return
    }
    const request = { id, revision }
    recovery = request
    try {
      const full = (await window.electron.ipcRenderer.invoke('collection-health:quality', {
        requestId: id,
        action: 'snapshot'
      })) as CollectionHealthSnapshot | null
      if (disposed || recovery !== request || !full || full.qualityDelta) return
      setSnapshot(full)
      if (
        request.revision > revision &&
        requestId.value === id &&
        (snapshot.value?.revision ?? 0) < request.revision
      ) {
        recovery = undefined
        void refreshSnapshot(id, request.revision)
      }
    } catch (error) {
      if (!disposed) console.error('[collection-health] could not restore quality results', error)
    } finally {
      if (recovery === request) recovery = undefined
    }
  }

  const setSnapshot = (next: CollectionHealthSnapshot | null) => {
    if (
      disposed ||
      !next ||
      next.libraryName !== props.libraryName ||
      next.clientToken !== scanToken.value
    )
      return
    const current = snapshot.value
    if (current?.requestId === next.requestId && (next.revision ?? 0) <= (current.revision ?? 0))
      return
    if (
      next.qualityDelta &&
      (current?.requestId !== next.requestId || current.revision !== next.qualityDelta.from)
    ) {
      void refreshSnapshot(next.requestId, next.revision ?? 0)
      return
    }
    snapshot.value = mergeQualitySnapshot(current, next)
    loadError.value = ''
    loading.value = false
  }

  const startScan = async (options?: { forceCorruptRecheck?: boolean }) => {
    if (disposed || actionBusy.value || qualityRunning.value || qualityPending.value) return
    const token = uuidV4()
    scanToken.value = token
    if (snapshot.value?.libraryName !== props.libraryName) {
      snapshot.value = null
      coverUndo.value = []
    }
    coverPreview.value = null
    loading.value = true
    loadError.value = ''
    try {
      const result = (await window.electron.ipcRenderer.invoke('collection-health:start', {
        libraryName: props.libraryName,
        clientToken: token,
        lowBitrateThresholdKbps: threshold.value,
        forceCorruptRecheck: options?.forceCorruptRecheck === true
      })) as CollectionHealthSnapshot | null
      if (disposed || token !== scanToken.value) return
      if (result?.clientToken === token) setSnapshot(result)
      else loadError.value = t('collectionHealth.startFailed')
    } catch (error) {
      if (disposed || token !== scanToken.value) return
      loadError.value =
        error instanceof Error && error.message.trim()
          ? error.message.trim()
          : t('collectionHealth.startFailed')
    } finally {
      if (!disposed && token === scanToken.value) loading.value = false
    }
  }

  watch(threshold, (value) => {
    try {
      localStorage.setItem(LOW_BITRATE_STORAGE_KEY, String(value))
    } catch {}
    void startScan()
  })

  const handleSnapshotUpdated = (_event: unknown, next: CollectionHealthSnapshot) => {
    setSnapshot(next)
  }

  const handleStop = () => {
    const clientToken = scanToken.value
    if (!clientToken) return
    void window.electron.ipcRenderer
      .invoke('collection-health:stop', { clientToken })
      .catch(() => {})
  }

  onMounted(() => {
    window.electron.ipcRenderer.on('collection-health:snapshot-updated', handleSnapshotUpdated)
    void startScan()
    void fetchAcoustIdKeyStatus().then((status) => {
      if (disposed || acoustIdStatus.value !== null) return
      if (!status.hasAppKey) acoustIdStatus.value = 'unavailable'
      else acoustIdStatus.value = status.hasUserKey ? 'ready' : 'missing'
    })
  })

  onUnmounted(() => {
    window.electron.ipcRenderer.removeListener(
      'collection-health:snapshot-updated',
      handleSnapshotUpdated
    )
    disposed = true
    handleStop()
  })

  const writeIgnore = async (
    id: number,
    check: CollectionHealthCheck,
    hit: CollectionHealthTrackHit,
    ignored: boolean
  ) => {
    if (requestId.value !== id) return false
    try {
      const next = (await window.electron.ipcRenderer.invoke('collection-health:set-ignore', {
        requestId: id,
        check,
        ...refOf(hit),
        ignored
      })) as CollectionHealthSnapshot | null
      setSnapshot(next)
      return next?.clientToken === scanToken.value && requestId.value === id
    } catch (error) {
      console.error('[collection-health] set ignore failed', error)
      return false
    }
  }

  let confirmPending = false

  const captureActionOpener = () => {
    if (typeof document === 'undefined' || typeof HTMLElement === 'undefined') return null
    return document.activeElement instanceof HTMLElement ? document.activeElement : null
  }

  const restoreActionFocus = async (opener: HTMLElement | null) => {
    if (!opener || typeof document === 'undefined') return
    await nextTick()
    if (
      document.activeElement === document.body &&
      opener.isConnected &&
      !opener.matches(':disabled')
    ) {
      opener.focus({ preventScroll: true })
    }
  }

  const showActionFailure = async (content: string) => {
    if (disposed) return
    await confirm({ title: t('common.error'), content: [content], confirmShow: false })
  }

  const controlQuality = async (
    action: CollectionHealthQualityRequest['action'],
    tracks?: CollectionHealthTrackRef[]
  ) => {
    const id = requestId.value
    if (!id || disposed || actionBusy.value || confirmPending || qualityPending.value) return
    if ((action === 'cancel') !== qualityRunning.value || tracks?.length === 0) return
    const request: CollectionHealthQualityRequest = { requestId: id, action }
    if (tracks) request.tracks = tracks.map(refOf)
    qualityPending.value = true
    try {
      const next = (await window.electron.ipcRenderer.invoke(
        'collection-health:quality',
        request
      )) as CollectionHealthSnapshot | null
      if (disposed || requestId.value !== id) return
      if (!next) await showActionFailure(t('collectionHealth.actionUnavailable'))
      else setSnapshot(next)
    } catch (error) {
      if (disposed || requestId.value !== id) return
      console.error('[collection-health] quality check failed', error)
      await showActionFailure(t('collectionHealth.actionUnavailable'))
    } finally {
      qualityPending.value = false
    }
  }

  const toggleIgnore = async (
    check: CollectionHealthCheck,
    hit: CollectionHealthTrackHit,
    ignored: boolean
  ) => {
    const id = requestId.value
    if (!id || actionBusy.value || confirmPending) return false
    const opener = captureActionOpener()
    actionBusy.value = true
    try {
      const updated = await writeIgnore(id, check, hit, ignored)
      if (!updated) await showActionFailure(t('collectionHealth.ignoreFailed'))
      return updated
    } finally {
      actionBusy.value = false
      await restoreActionFocus(opener)
    }
  }

  const ignoreTracks = async (check: CollectionHealthCheck, hits: CollectionHealthTrackHit[]) => {
    const id = requestId.value
    if (!id || !hits.length || actionBusy.value || confirmPending) return
    const opener = captureActionOpener()
    actionBusy.value = true
    try {
      let failed = 0
      for (const hit of hits) {
        if (!(await writeIgnore(id, check, hit, true))) failed += 1
      }
      if (failed)
        await showActionFailure(t('collectionHealth.ignoreBatchFailed', { count: failed }))
    } finally {
      actionBusy.value = false
      await restoreActionFocus(opener)
    }
  }

  const locateTrack = async (hit: CollectionHealthTrackHit): Promise<boolean> => {
    if (!requestId.value || actionBusy.value || confirmPending) return false
    const songListUUID = String(hit.songListUuid || '').trim()
    if (!songListUUID || !isHealthLocateLibrary(props.libraryName)) {
      await confirm({
        title: t('collectionHealth.locateFailedTitle'),
        content: [
          t('collectionHealth.locateFailedNoPlaylist', { name: hit.title || hit.fileName })
        ],
        confirmShow: false
      })
      return false
    }
    runtime.lastSongListUUIDByLibrary[props.libraryName] = songListUUID
    runtime.libraryAreaSelected = props.libraryName
    if (runtime.songsArea.songListUUID !== songListUUID) {
      runtime.songsArea.songListUUID = songListUUID
    }
    await nextTick()
    emitter.emit('songsArea/focus-song', {
      pane: runtime.songsAreaPanels.activePane,
      songListUUID,
      filePath: hit.filePath,
      autoPlay: false,
      flash: true
    })
    return true
  }

  const editTrack = async (hit: CollectionHealthTrackHit) => {
    if (
      !requestId.value ||
      actionBusy.value ||
      confirmPending ||
      qualityRunning.value ||
      qualityPending.value
    )
      return
    confirmPending = true
    let result: Awaited<ReturnType<typeof showEditMetadataDialog>>
    try {
      result = await showEditMetadataDialog({ filePath: hit.filePath })
    } finally {
      confirmPending = false
    }
    if (result === 'cancel') return
    emitter.emit('metadataBatchUpdated', {
      updates: [{ song: result.updatedSongInfo, oldFilePath: result.oldFilePath }]
    })
    if (!disposed) await startScan()
  }

  const sameRef = (left: CollectionHealthTrackRef, right: CollectionHealthTrackRef) =>
    filePathKey(left.listRoot) === filePathKey(right.listRoot) &&
    filePathKey(left.filePath) === filePathKey(right.filePath)

  const applyHealthUpdates = (response: CollectionHealthActionResponse | null) => {
    if (!response) return
    setSnapshot(response.snapshot)
    if (response.updates?.length) {
      emitter.emit('metadataBatchUpdated', { updates: response.updates })
    }
  }

  const previewCovers = async (hits: CollectionHealthTrackHit[]) => {
    const id = requestId.value
    if (!hits.length || !id || actionBusy.value || confirmPending) return
    if (runtime.isProgressing) return showActionFailure(t('import.waitForTask'))
    const opener = captureActionOpener()
    if (hits.length > 120) {
      confirmPending = true
      let result: Awaited<ReturnType<typeof confirm>>
      try {
        result = await confirm({
          confirmText: t('collectionHealth.noCover.tooManyTitle'),
          title: t('collectionHealth.noCover.tooManyTitle'),
          content: [t('collectionHealth.noCover.tooManyConfirm', { count: hits.length })],
          textAlign: 'left'
        })
      } finally {
        confirmPending = false
      }
      if (result !== 'confirm' || disposed || requestId.value !== id) return
      if (runtime.isProgressing) return showActionFailure(t('import.waitForTask'))
    }
    actionBusy.value = true
    let probingCovers = false
    try {
      runtime.isProgressing = true
      probingCovers = true
      const response = (await window.electron.ipcRenderer.invoke(
        'collection-health:preview-covers',
        {
          requestId: id,
          tracks: hits.map(refOf)
        }
      )) as CollectionHealthCoverPreviewResponse | null
      if (disposed || requestId.value !== id || response?.cancelled) return
      if (!response) {
        await showActionFailure(t('collectionHealth.actionUnavailable'))
        return
      }
      acoustIdStatus.value = response.acoustIdStatus
      const preview = { ...response, misses: response.misses || [] }
      if (!preview.proposals.length && hits.length === 1) {
        const content = [t('collectionHealth.noCover.noneLeadOne')]
        if (preview.unmatched > 0) {
          content.push(t('collectionHealth.noCover.noneUnmatchedOne'))
        }
        if (preview.skippedWav > 0) {
          content.push(t('collectionHealth.noCover.noneWavOne'))
        }
        if (preview.failed > 0) {
          content.push(t('collectionHealth.noCover.noneFailedOne'))
        }
        if (preview.misses.some((miss) => miss.reason === 'covered')) {
          content.push(t('collectionHealth.coverPreview.missCovered'))
        }
        const notice = acoustIdNoticeText(preview.acoustIdStatus)
        if (notice) content.push(notice)
        await confirm({
          title: t('collectionHealth.noCover.noneTitle'),
          content,
          confirmShow: false,
          textAlign: 'left'
        })
        return
      }
      wroteInCurrentReview = false
      coverPreview.value = preview
    } catch (error) {
      if (disposed) return
      await confirm({
        title: t('common.error'),
        content: [
          error instanceof Error && error.message.trim()
            ? error.message.trim()
            : t('common.unknownError')
        ],
        confirmShow: false
      })
    } finally {
      if (probingCovers) runtime.isProgressing = false
      actionBusy.value = false
      await restoreActionFocus(opener)
    }
  }

  const closeCoverPreview = () => {
    if (actionBusy.value) return
    coverPreview.value = null
  }

  const applyCoverProposals = async (proposals: CollectionHealthCoverProposal[]) => {
    const id = requestId.value
    if (!proposals.length || !id || actionBusy.value || confirmPending) return
    if (runtime.isProgressing) return showActionFailure(t('import.waitForTask'))
    const opener = captureActionOpener()
    actionBusy.value = true
    runtime.isProgressing = true
    try {
      const response = (await window.electron.ipcRenderer.invoke('collection-health:apply-covers', {
        requestId: id,
        covers: proposals.map((proposal) => ({
          listRoot: proposal.listRoot,
          filePath: proposal.filePath,
          coverDataUrl: proposal.coverDataUrl,
          sourceRevision: proposal.sourceRevision
        }))
      })) as CollectionHealthActionResponse | null
      if (!response) {
        await showActionFailure(t('collectionHealth.actionUnavailable'))
        return
      }
      applyHealthUpdates(response)
      if (disposed || requestId.value !== id) return
      const applied = response.applied ?? []
      const receipts = response.coverUndo ?? []
      if (receipts.length) {
        const previous = wroteInCurrentReview
          ? coverUndo.value.filter((ref) => !receipts.some((item) => sameRef(ref, item)))
          : []
        coverUndo.value = [...previous, ...receipts]
        wroteInCurrentReview = true
      }
      if (coverPreview.value) {
        const remaining = coverPreview.value.proposals.filter(
          (proposal) => !applied.some((ref) => sameRef(ref, proposal))
        )
        coverPreview.value =
          remaining.length || coverPreview.value.misses.length
            ? { ...coverPreview.value, proposals: remaining }
            : null
      }
      if (response.failed.length) {
        const content = [
          t('collectionHealth.noCover.applyFailed', { count: response.failed.length })
        ]
        if (
          response.failed.some(({ error }) =>
            ['COVER_ALREADY_PRESENT', 'METADATA_FILE_CHANGED', 'REVIEW_CHANGED'].includes(error)
          )
        ) {
          content.push(t('collectionHealth.noCover.applySourceChanged'))
        }
        await confirm({
          title: t('common.error'),
          content,
          confirmShow: false
        })
      }
    } catch (error) {
      if (disposed) return
      await confirm({
        title: t('common.error'),
        content: [
          error instanceof Error && error.message.trim()
            ? error.message.trim()
            : t('common.unknownError')
        ],
        confirmShow: false
      })
    } finally {
      runtime.isProgressing = false
      actionBusy.value = false
      await restoreActionFocus(opener)
    }
  }

  const undoCoverWrite = async () => {
    const id = requestId.value
    if (!coverUndo.value.length || !id || actionBusy.value || confirmPending) return
    if (runtime.isProgressing) return showActionFailure(t('import.waitForTask'))
    const opener = captureActionOpener()
    confirmPending = true
    let result: Awaited<ReturnType<typeof confirm>>
    try {
      result = await confirm({
        confirmText: t('collectionHealth.noCover.undoTitle'),
        title: t('collectionHealth.noCover.undoTitle'),
        content: [t('collectionHealth.noCover.undoConfirm', { count: coverUndo.value.length })],
        textAlign: 'left'
      })
    } finally {
      confirmPending = false
    }
    if (result !== 'confirm' || disposed || requestId.value !== id) return
    if (runtime.isProgressing) return showActionFailure(t('import.waitForTask'))
    actionBusy.value = true
    let writing = false
    try {
      runtime.isProgressing = true
      writing = true
      const response = (await window.electron.ipcRenderer.invoke('collection-health:drop-covers', {
        requestId: id,
        tracks: coverUndo.value
      })) as CollectionHealthActionResponse | null
      if (!response) {
        await showActionFailure(t('collectionHealth.actionUnavailable'))
        return
      }
      applyHealthUpdates(response)
      if (disposed || requestId.value !== id) return
      const applied = response.applied ?? []
      const changed = response.failed.filter(({ error }) => error === 'COVER_CHANGED')
      const changedPaths = new Set(changed.map(({ filePath }) => filePathKey(filePath)))
      coverUndo.value = coverUndo.value.filter(
        (ref) =>
          !applied.some((item) => sameRef(ref, item)) &&
          !changedPaths.has(filePathKey(ref.filePath))
      )
      const incomplete = response.failed.length - changed.length
      if (changed.length || incomplete) {
        const content: string[] = []
        if (changed.length) {
          content.push(t('collectionHealth.noCover.undoCoverChanged', { count: changed.length }))
        }
        if (incomplete)
          content.push(t('collectionHealth.noCover.undoFailed', { count: incomplete }))
        await confirm({ title: t('common.error'), content, confirmShow: false })
      }
    } catch (error) {
      if (disposed) return
      await confirm({
        title: t('common.error'),
        content: [
          error instanceof Error && error.message.trim()
            ? error.message.trim()
            : t('common.unknownError')
        ],
        confirmShow: false
      })
    } finally {
      if (writing) runtime.isProgressing = false
      actionBusy.value = false
      await restoreActionFocus(opener)
    }
  }

  const ignoreCoverProposal = async (proposal: CollectionHealthCoverProposal) => {
    const hit: CollectionHealthTrackHit = {
      kind: 'track',
      listRoot: proposal.listRoot,
      filePath: proposal.filePath,
      fileName: proposal.displayName,
      title: proposal.displayName,
      artist: proposal.artist,
      songListName: '',
      songListPath: '',
      songListUuid: ''
    }
    if (!(await toggleIgnore('noCover', hit, true)) || !coverPreview.value) return
    const remaining = coverPreview.value.proposals.filter((item) => !sameRef(item, proposal))
    coverPreview.value =
      remaining.length || coverPreview.value.misses.length
        ? { ...coverPreview.value, proposals: remaining }
        : null
  }

  const markGroupNotDuplicate = async (group: CollectionHealthDuplicateGroup) => {
    const id = requestId.value
    if (!id || actionBusy.value || confirmPending) return
    const opener = captureActionOpener()
    const versions = group.confidence === 'versions'
    confirmPending = true
    let result: Awaited<ReturnType<typeof confirm>>
    try {
      result = await confirm({
        confirmText: t(
          versions
            ? 'collectionHealth.duplicates.markVersions'
            : 'collectionHealth.duplicates.markNotDuplicate'
        ),
        title: t(
          versions
            ? 'collectionHealth.duplicates.markVersions'
            : 'collectionHealth.duplicates.markNotDuplicate'
        ),
        content: [
          t(
            versions
              ? 'collectionHealth.duplicates.markVersionsConfirm'
              : 'collectionHealth.duplicates.markConfirm',
            { count: group.tracks.length }
          ),
          t(
            versions
              ? 'collectionHealth.duplicates.markVersionsHint'
              : 'collectionHealth.duplicates.markHint'
          )
        ],
        textAlign: 'left'
      })
    } finally {
      confirmPending = false
    }
    if (result !== 'confirm' || disposed || requestId.value !== id) return
    actionBusy.value = true
    try {
      const next = (await window.electron.ipcRenderer.invoke(
        'collection-health:mark-not-duplicate',
        { requestId: id, groupId: group.groupId }
      )) as CollectionHealthSnapshot | null
      setSnapshot(next)
      if (!next) await showActionFailure(t('collectionHealth.actionUnavailable'))
    } catch (error) {
      console.error('[collection-health] mark not duplicate failed', error)
      await showActionFailure(t('collectionHealth.actionUnavailable'))
    } finally {
      actionBusy.value = false
      await restoreActionFocus(opener)
    }
  }

  const publishRemovedTracks = (response: CollectionHealthActionResponse | null) => {
    const paths = response?.removed?.filter(Boolean) || []
    if (!paths.length) return
    emitter.emit('songsRemoved', { paths })
    const uuids = [
      ...new Set([...(response?.removedPlaylistUuids || []).filter(Boolean), RECYCLE_BIN_UUID])
    ]
    emitter.emit('playlistContentChanged', { uuids })
    if (coverUndo.value.length) {
      const removedKeys = new Set(paths.map((item) => filePathKey(item)))
      coverUndo.value = coverUndo.value.filter(
        (item) => !removedKeys.has(filePathKey(item.filePath))
      )
    }
  }

  const cueMerge = useDuplicateCueReview(requestId, actionBusy, setSnapshot, publishRemovedTracks)

  const removeTrack = async (hit: CollectionHealthTrackHit) => {
    const id = requestId.value
    if (!id || actionBusy.value || confirmPending) return
    if (runtime.isProgressing) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('import.waitForTask')],
        confirmShow: false
      })
      return
    }
    const opener = captureActionOpener()
    confirmPending = true
    let result: Awaited<ReturnType<typeof confirm>>
    try {
      result = await confirm({
        title: t('collectionHealth.removeTrackTitle'),
        content: [
          t('collectionHealth.removeTrackConfirm', { name: hit.title || hit.fileName }),
          t('collectionHealth.removeTrackHint')
        ],
        confirmText: t('collectionHealth.removeTrack'),
        destructive: true,
        confirmOnEnter: false
      })
    } finally {
      confirmPending = false
    }
    if (result !== 'confirm' || disposed || requestId.value !== id) return
    if (runtime.isProgressing) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('import.waitForTask')],
        confirmShow: false
      })
      return
    }
    actionBusy.value = true
    runtime.isProgressing = true
    try {
      const response = (await window.electron.ipcRenderer.invoke(
        'collection-health:remove-tracks',
        { requestId: id, tracks: [refOf(hit)] }
      )) as CollectionHealthActionResponse | null
      if (!response) {
        await showActionFailure(t('collectionHealth.actionUnavailable'))
        return
      }
      setSnapshot(response?.snapshot ?? null)
      publishRemovedTracks(response)
      if (response?.failed?.length) {
        if (disposed) return
        await confirm({
          title: t('common.error'),
          content: [
            t('collectionHealth.removeTrackFailed', { count: response.failed.length }),
            ...response.failed.slice(0, 5).map((item) => `${item.filePath}: ${item.error}`)
          ],
          confirmShow: false,
          textAlign: 'left',
          canCopyText: true
        })
      }
    } catch (error) {
      console.error('[collection-health] remove track failed', error)
      await showActionFailure(t('collectionHealth.actionUnavailable'))
    } finally {
      runtime.isProgressing = false
      actionBusy.value = false
      await restoreActionFocus(opener)
    }
  }

  const writeReviewedTags = async (
    payload: CollectionHealthUnifyAlbumRequest | CollectionHealthUnifyGenreRequest,
    prompt: Parameters<typeof confirm>[0],
    failureKey: string
  ) => {
    if (
      disposed ||
      actionBusy.value ||
      confirmPending ||
      !payload.requestId ||
      !payload.tracks.length
    )
      return
    if (runtime.isProgressing) return showActionFailure(t('import.waitForTask'))
    const id = payload.requestId
    const opener = captureActionOpener()
    confirmPending = true
    let answer: Awaited<ReturnType<typeof confirm>>
    try {
      answer = await confirm(prompt)
    } finally {
      confirmPending = false
    }
    if (answer !== 'confirm' || disposed || requestId.value !== id) return
    if (runtime.isProgressing) return showActionFailure(t('import.waitForTask'))
    actionBusy.value = true
    let writing = false
    try {
      runtime.isProgressing = true
      writing = true
      const channel =
        'album' in payload ? 'collection-health:unify-album' : 'collection-health:unify-genre'
      const response = (await window.electron.ipcRenderer.invoke(
        channel,
        payload
      )) as CollectionHealthActionResponse | null
      if (!response) throw new Error('REVIEW_CHANGED')
      applyHealthUpdates(response)
      if (disposed || requestId.value !== id) return
      const content: string[] = []
      if (response.failed.length) {
        content.push(t(failureKey, { count: response.failed.length }))
        for (const { filePath, error } of response.failed) {
          const changed = error === 'REVIEW_CHANGED' || error === 'METADATA_FILE_CHANGED'
          content.push(filePath + ' · ' + (changed ? t('collectionHealth.tagChanged') : error))
        }
      }
      const cacheFailures = response.libraryUpdateFailed ?? []
      if (cacheFailures.length) {
        content.push(
          t('collectionHealth.tagCacheFailed', { count: cacheFailures.length }),
          ...cacheFailures
        )
      }
      if (content.length) {
        await confirm({
          title: t('collectionHealth.tagWriteResult'),
          content,
          confirmShow: false,
          textAlign: 'left',
          canCopyText: true
        })
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      await showActionFailure(
        message && message !== 'REVIEW_CHANGED' ? message : t('collectionHealth.tagChanged')
      )
    } finally {
      if (writing) runtime.isProgressing = false
      actionBusy.value = false
      await restoreActionFocus(opener)
    }
  }

  const unifyGenre = (group: CollectionHealthGenreGroup, genre: string) => {
    const tracks = group.variants
      .filter((v) => v.genre !== genre)
      .flatMap((v) => v.tracks.map((hit) => ({ ...refOf(hit), expectedGenre: v.genre })))
    return writeReviewedTags(
      { requestId: requestId.value, groupKey: group.groupKey, genre, tracks },
      {
        title: t('collectionHealth.checks.genreTags'),
        confirmText: t('collectionHealth.genre.apply', { count: tracks.length, genre }),
        content: [t('collectionHealth.genre.confirm', { count: tracks.length, genre })],
        textAlign: 'left'
      },
      'collectionHealth.genre.failed'
    )
  }

  const unifyAlbum = (group: CollectionHealthAlbumGroup, variant: CollectionHealthAlbumVariant) => {
    const album = variant.album.trim()
    const tracks = group.variants
      .filter((v) => v.album !== album)
      .flatMap((v) => v.tracks.map((hit) => ({ ...refOf(hit), expectedAlbum: v.album })))
    return writeReviewedTags(
      { requestId: requestId.value, groupKey: group.groupKey, album: variant.album, tracks },
      {
        confirmText: t('collectionHealth.album.unifyTitle'),
        title: t('collectionHealth.album.unifyTitle'),
        content: [
          t('collectionHealth.album.unifyConfirm', { count: tracks.length, album }),
          t('collectionHealth.album.unifyHint')
        ],
        textAlign: 'left'
      },
      'collectionHealth.album.unifyFailed'
    )
  }

  return {
    snapshot,
    loading,
    actionBusy,
    loadError,
    threshold,
    thresholdOptions,
    libraryDisplayName,
    enabledChecks,
    activeCheck,
    requestId,
    checkResult,
    checkCount,
    probeTotal,
    probeDone,
    probePercent,
    probing,
    qualityPending,
    qualityRunning,
    controlQuality,
    scanQualityTracks: (tracks: CollectionHealthTrackRef[]) => controlQuality('start', tracks),
    startScan,
    recheckCorrupt: () => startScan({ forceCorruptRecheck: true }),
    toggleIgnore,
    ignoreTracks,
    locateTrack,
    editTrack,
    coverPreview,
    coverUndo,
    acoustIdStatus,
    previewCovers,
    closeCoverPreview,
    applyCoverProposals,
    undoCoverWrite,
    ignoreCoverProposal,
    markGroupNotDuplicate,
    cueMerge,
    removeTrack,
    unifyGenre,
    unifyAlbum
  }
}
