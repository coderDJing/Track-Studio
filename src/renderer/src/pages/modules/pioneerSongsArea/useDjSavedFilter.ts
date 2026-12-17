import { computed, onScopeDispose, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { IPioneerPlaylistTrack, IPioneerPlaylistTreeNode, ISongInfo } from 'src/types/globals'
import type { SavedSongFilter, UsbSavedFilterSource } from '@renderer/stores/savedSongFilters'
import type { ExternalLibraryKind } from '@shared/externalLibrary'
import { buildRekordboxSourceChannel } from '@shared/rekordboxSources'
import {
  getDjSavedFilterOptions,
  loadDjSavedFilterTracks,
  readDjSourceRevision,
  resolveDjSavedFilterSources
} from './djSavedFilterSources'
import { t, toLibraryDisplayName } from '@renderer/utils/translate'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import emitter from '@renderer/utils/mitt'

export function useDjSavedFilter(params: {
  query: ComputedRef<SavedSongFilter | undefined>
  sourceKey: ComputedRef<string>
  rootPath: ComputedRef<string>
  cacheKey: ComputedRef<string>
  externalKind: ComputedRef<ExternalLibraryKind | null>
  usb: ComputedRef<UsbSavedFilterSource | undefined>
  treeNodes: ComputedRef<IPioneerPlaylistTreeNode[]>
  applyUsbTree: (tree: IPioneerPlaylistTreeNode[]) => void
  originalTracks: Ref<IPioneerPlaylistTrack[]>
  visibleSongs: Ref<ISongInfo[]>
  selectedKeys: Ref<string[]>
  loading: Ref<boolean>
  project: (tracks: IPioneerPlaylistTrack[]) => Promise<boolean>
}) {
  const plan = computed(() => {
    const query = params.query.value
    return query
      ? resolveDjSavedFilterSources(
          query,
          getDjSavedFilterOptions(params.treeNodes.value),
          t('pioneer.allTracks'),
          params.externalKind.value,
          params.usb.value
        )
      : { sources: [], missing: 0 }
  })
  const labelById = computed(() => new Map(plan.value.sources.map(({ id, label }) => [id, label])))
  const getPlaylistPath = (id: number) => labelById.value.get(id)
  const loadError = ref(false)
  const usbOffline = ref(false)
  const changingScope = ref(false)
  const listKey = computed(() =>
    params.query.value
      ? JSON.stringify([params.query.value.id, params.cacheKey.value, params.rootPath.value])
      : ''
  )
  const requestKey = computed(() =>
    listKey.value ? JSON.stringify([listKey.value, plan.value.sources]) : ''
  )
  let appliedRequest = ''
  let appliedRevision = ''
  let checkedUsbTree = ''
  let running = false
  let pending = false
  let pendingForce = false
  let disposed = false
  const requestRevision = ref(0)
  let retriedRevision = -1
  watch(
    requestKey,
    () => {
      requestRevision.value++
    },
    { flush: 'sync' }
  )

  async function load(force = false) {
    const key = requestKey.value
    if (!key) return
    const started = requestRevision.value
    const isCurrent = () => !disposed && requestRevision.value === started
    const retryChangedSource = () => {
      if (!isCurrent()) return
      if (retriedRevision === started) throw new Error('DJ library kept changing during refresh')
      retriedRevision = started
      pending = true
    }
    try {
      const { sources } = plan.value
      const externalKind = params.externalKind.value
      const rootPath = params.rootPath.value
      const usb = params.usb.value
      const readRevision = () => readDjSourceRevision(externalKind, rootPath, usb)
      const shouldCheckRevision = Boolean(sources.length || usb)
      const revision = shouldCheckRevision ? await readRevision() : ''
      if (!isCurrent()) return
      usbOffline.value = Boolean(usb && !revision)
      if (usbOffline.value) {
        loadError.value = true
        return
      }
      if (sources.length && !revision) throw new Error('DJ library source revision is empty')
      const usbTreeKey = JSON.stringify([params.cacheKey.value, rootPath, revision])
      if (usb && checkedUsbTree !== usbTreeKey) {
        const response = (await window.electron.ipcRenderer.invoke(
          buildRekordboxSourceChannel('usb', 'load-tree'),
          rootPath,
          usb.libraryType,
          usb.uuid
        )) as { treeNodes?: IPioneerPlaylistTreeNode[] }
        if (!isCurrent()) return
        if (!Array.isArray(response?.treeNodes)) throw new Error('Pioneer USB tree is unavailable')
        if ((await readRevision()) !== revision) {
          retryChangedSource()
          return
        }
        if (!isCurrent()) return
        checkedUsbTree = usbTreeKey
        params.applyUsbTree(response.treeNodes)
        if (!isCurrent()) {
          pending = true
          return
        }
      }
      if (!force && key === appliedRequest && revision === appliedRevision) {
        loadError.value = false
        return
      }
      const tracks = await loadDjSavedFilterTracks(
        sources,
        {
          key: params.sourceKey.value,
          rootPath,
          cacheKey: params.cacheKey.value,
          externalKind,
          usb,
          revision,
          bypassCache: force
        },
        isCurrent
      )
      if (!isCurrent()) return
      if (shouldCheckRevision && (await readRevision()) !== revision) {
        retryChangedSource()
        return
      }
      if (!isCurrent()) return
      const tracksChanged = JSON.stringify(tracks) !== JSON.stringify(params.originalTracks.value)
      if (tracksChanged) params.originalTracks.value = tracks
      if (tracksChanged || key !== appliedRequest) await params.project(params.originalTracks.value)
      if (!isCurrent()) return
      const visibleKeys = new Set(
        params.visibleSongs.value.map((song) => song.mixtapeItemId || song.filePath)
      )
      const nextSelection = params.selectedKeys.value.filter((key) => visibleKeys.has(key))
      if (nextSelection.length !== params.selectedKeys.value.length)
        params.selectedKeys.value = nextSelection
      appliedRequest = key
      appliedRevision = revision
      loadError.value = false
    } catch (error) {
      if (!isCurrent()) return
      console.error('[djSavedFilter] load tracks failed', error)
      loadError.value = true
    } finally {
      if (isCurrent() && !pending) {
        params.loading.value = false
        changingScope.value = false
      }
    }
  }

  const refreshing = ref(false)
  const refresh = async (options?: { force?: boolean }) => {
    if (disposed || !requestKey.value) return
    pending = true
    if (options?.force) pendingForce = true
    if (running) return
    running = true
    refreshing.value = true
    retriedRevision = -1
    try {
      while (pending && !disposed) {
        const force = pendingForce
        pending = false
        pendingForce = false
        await load(force)
      }
    } finally {
      running = false
      refreshing.value = false
    }
  }

  watch(
    [listKey, requestKey, requestRevision],
    ([list, key, revision], [previousList, previousKey, previousRevision]) => {
      if (!list) {
        if (previousList) {
          params.loading.value = false
          changingScope.value = false
          usbOffline.value = false
        }
        return
      }
      if (list !== previousList) {
        appliedRequest = ''
        params.originalTracks.value = []
        params.loading.value = true
        loadError.value = false
      }
      if (key !== previousKey || revision !== previousRevision) changingScope.value = true
      void refresh()
    },
    { immediate: true }
  )

  const handleWindowFocus = () => {
    void refresh()
  }
  const handleTreeNodesChanged = () => {
    void refresh()
  }
  window.addEventListener('focus', handleWindowFocus)
  watch(params.treeNodes, handleTreeNodesChanged)
  const refreshWrittenPlaylist = (payload: unknown) => {
    if (
      typeof payload === 'string' &&
      payload &&
      (payload === params.cacheKey.value || params.cacheKey.value.startsWith(payload))
    ) {
      void refresh()
    }
  }
  const handleUsbChanged = (payload: unknown) => {
    if (!params.usb.value || !payload || typeof payload !== 'object' || !('rootPath' in payload))
      return
    if (sameRendererFilePath(payload.rootPath, params.rootPath.value)) {
      void refresh({ force: true })
    }
  }
  emitter.on('rekordbox-desktop:playlist-content-changed', refreshWrittenPlaylist)
  emitter.on('pioneerUsb/changed', handleUsbChanged)
  onScopeDispose(() => {
    disposed = true
    window.removeEventListener('focus', handleWindowFocus)
    emitter.off('rekordbox-desktop:playlist-content-changed', refreshWrittenPlaylist)
    emitter.off('pioneerUsb/changed', handleUsbChanged)
  })

  const notice = computed(() => {
    const source = params.query.value?.sourceLibrary
    if (usbOffline.value) return t('savedFilters.usbOffline')
    if (loadError.value && source)
      return t('savedFilters.djLoadError', { library: toLibraryDisplayName(source) })
    if (plan.value.missing)
      return t('savedFilters.unavailableTargets', { count: plan.value.missing })
    if (!plan.value.sources.length) return t('savedFilters.emptyFolder')
    return ''
  })
  return { getPlaylistPath, refresh, refreshing, notice, loadError, changingScope, usbOffline }
}
