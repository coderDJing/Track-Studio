import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  createEmptySongCartState,
  normalizeSongCartState,
  reorderSongCartIds,
  resolveSongCartLocalPath,
  songCartIdentityKey,
  type SongCartItem,
  type SongCartPathsMovedPayload
} from '@shared/songCart'
import { isWindowsPathPlatform, normalizeFilePathForComparison } from '@shared/filePathComparison'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import { useRuntimeStore } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import { toIpcCloneablePayload } from '@renderer/utils/ipcCloneablePayload'
import { t } from '@renderer/utils/translate'
import {
  buildSongCartDraft,
  hasCheckableLocalFile,
  type SongCartDraft
} from '@renderer/utils/songCart/songCartOrigin'

const SAVE_DEBOUNCE_MS = 250

const createItemId = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `cart-${Date.now()}-${Math.random().toString(36).slice(2)}`

const baseName = (filePath: string) => filePath.split(/[/\\]/).pop() || filePath

export const useSongCartStore = defineStore('songCart', () => {
  const runtime = useRuntimeStore()
  const items = ref<SongCartItem[]>([])
  const autoRemoveOnDragOut = ref(false)
  const loaded = ref(false)
  const selectedIds = ref<string[]>([])
  /** 条目 id → 不可用原因的文案键（文件丢失、设备未连接） */
  const unavailable = ref<Record<string, string>>({})
  const flash = ref<{ ids: string[]; token: number }>({ ids: [], token: 0 })
  const toast = ref<{ text: string; tone: 'ok' | 'warn'; token: number } | null>(null)
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  let loadGeneration = 0
  let toastToken = 0

  const caseInsensitive = () => isWindowsPathPlatform(runtime.setting.platform || runtime.platform)
  const pathKey = (value: string) => normalizeFilePathForComparison(value, caseInsensitive())
  const identityOf = (item: Pick<SongCartItem, 'originKind' | 'song'>) =>
    songCartIdentityKey(item, caseInsensitive())

  const count = computed(() => items.value.length)
  const itemById = (id: string) => items.value.find((item) => item.id === id)

  const flushSave = async () => {
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
    }
    if (!loaded.value) return
    try {
      await window.electron.ipcRenderer.invoke(
        'song-cart:save',
        toIpcCloneablePayload({
          version: 1,
          items: items.value,
          autoRemoveOnDragOut: autoRemoveOnDragOut.value
        })
      )
    } catch (error) {
      console.error('[song-cart] save failed', error)
    }
  }

  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => void flushSave(), SAVE_DEBOUNCE_MS)
  }

  const showToast = (text: string, tone: 'ok' | 'warn' = 'ok') => {
    toastToken += 1
    toast.value = { text, tone, token: toastToken }
  }

  const refreshAvailability = async () => {
    const checkable = items.value.filter(hasCheckableLocalFile)
    const paths = checkable.map((item) => resolveSongCartLocalPath(item)).filter(Boolean)
    const next: Record<string, string> = {}
    if (paths.length) {
      try {
        const existsMap = (await window.electron.ipcRenderer.invoke(
          'check-paths-exist',
          paths
        )) as Record<string, boolean>
        for (const item of checkable) {
          if (existsMap?.[resolveSongCartLocalPath(item)]) continue
          next[item.id] =
            item.originKind === 'dj'
              ? 'songCart.reason.deviceOffline'
              : 'songCart.reason.fileMissing'
        }
      } catch (error) {
        console.error('[song-cart] availability check failed', error)
        return
      }
    }
    unavailable.value = next
  }

  const load = async () => {
    const generation = ++loadGeneration
    loaded.value = false
    try {
      const raw = await window.electron.ipcRenderer.invoke('song-cart:load')
      if (generation !== loadGeneration) return
      const state = normalizeSongCartState(raw)
      items.value = state.items
      autoRemoveOnDragOut.value = state.autoRemoveOnDragOut
    } catch (error) {
      console.error('[song-cart] load failed', error)
      const empty = createEmptySongCartState()
      items.value = empty.items
      autoRemoveOnDragOut.value = empty.autoRemoveOnDragOut
    }
    selectedIds.value = []
    loaded.value = true
    void refreshAvailability()
  }

  const triggerFlash = (ids: string[]) => {
    if (!ids.length) return
    flash.value = { ids, token: flash.value.token + 1 }
  }

  /**
   * 放入一批歌。已在车里的歌不新增，只更新出身；给了落点时，新旧条目一起挪到落点，
   * 没给落点（丢在悬浮球上）时新条目追加到末尾、旧条目留在原位。
   */
  const addDrafts = (drafts: SongCartDraft[], insertIndex?: number) => {
    if (!drafts.length) return { added: 0, updated: 0 }
    const byIdentity = new Map(items.value.map((item) => [identityOf(item), item]))
    const touchedIds: string[] = []
    const newItems: SongCartItem[] = []
    let updated = 0
    const now = Date.now()
    for (const draft of drafts) {
      const identity = identityOf(draft)
      const existing = byIdentity.get(identity)
      if (existing) {
        Object.assign(existing, { ...draft, id: existing.id, addedAtMs: existing.addedAtMs })
        if (!touchedIds.includes(existing.id)) touchedIds.push(existing.id)
        updated += 1
        continue
      }
      const item: SongCartItem = { ...draft, id: createItemId(), addedAtMs: now }
      byIdentity.set(identity, item)
      newItems.push(item)
      touchedIds.push(item.id)
    }
    const merged = [...items.value, ...newItems]
    if (typeof insertIndex === 'number') {
      const orderedIds = reorderSongCartIds(
        merged.map((item) => item.id),
        touchedIds,
        insertIndex
      )
      const map = new Map(merged.map((item) => [item.id, item]))
      items.value = orderedIds.map((id) => map.get(id)!).filter(Boolean)
    } else {
      items.value = merged
    }
    triggerFlash(touchedIds)
    scheduleSave()
    void refreshAvailability()
    return { added: newItems.length, updated }
  }

  const removeItems = (ids: readonly string[]) => {
    if (!ids.length) return
    const removeSet = new Set(ids)
    items.value = items.value.filter((item) => !removeSet.has(item.id))
    selectedIds.value = selectedIds.value.filter((id) => !removeSet.has(id))
    const nextUnavailable = { ...unavailable.value }
    for (const id of ids) delete nextUnavailable[id]
    unavailable.value = nextUnavailable
    scheduleSave()
  }

  const removeUnavailable = () => removeItems(Object.keys(unavailable.value))

  const clear = () => {
    items.value = []
    selectedIds.value = []
    unavailable.value = {}
    scheduleSave()
  }

  const reorder = (movingIds: readonly string[], targetIndex: number) => {
    const currentIds = items.value.map((item) => item.id)
    const nextIds = reorderSongCartIds(currentIds, movingIds, targetIndex)
    if (nextIds.every((id, index) => id === currentIds[index])) return
    const map = new Map(items.value.map((item) => [item.id, item]))
    items.value = nextIds.map((id) => map.get(id)!).filter(Boolean)
    scheduleSave()
  }

  const setAutoRemove = (value: boolean) => {
    autoRemoveOnDragOut.value = value
    scheduleSave()
  }

  const findSongListUuidByDirPath = (dirPath: string) => {
    const target = pathKey(dirPath)
    if (!target) return ''
    for (const uuid of libraryUtils.getAllUuids(runtime.libraryTree)) {
      const node = libraryUtils.getLibraryTreeByUUID(uuid)
      if (node?.type !== 'songList') continue
      if (pathKey(libraryUtils.findDirPathByUuid(uuid)) === target) return uuid
    }
    return ''
  }

  /** 主进程移动 / 回收了文件：跟着改路径与出身，条目继续可用。 */
  const applyPathsMoved = (payload: SongCartPathsMovedPayload) => {
    const moves = new Map(payload.entries.map((entry) => [pathKey(entry.from), entry.to]))
    if (!moves.size) return
    const targetUuid = payload.targetDirPath ? findSongListUuidByDirPath(payload.targetDirPath) : ''
    let changed = false
    items.value = items.value.map((item) => {
      if (item.originKind === 'neteaseDownloaded') return item
      const nextPath = moves.get(pathKey(item.song.filePath))
      if (!nextPath) return item
      changed = true
      const song = { ...item.song, filePath: nextPath, fileName: baseName(nextPath) }
      if (item.originKind === 'set' || item.originKind === 'mixtape') return { ...item, song }
      const sourceListUuid = payload.recycled ? RECYCLE_BIN_UUID : targetUuid
      if (!sourceListUuid) return { ...item, song }
      delete song.waveformPreviewListRoot
      const draft = buildSongCartDraft(song, sourceListUuid)
      return draft ? { ...item, ...draft } : { ...item, song }
    })
    if (!changed) return
    scheduleSave()
    void refreshAvailability()
  }

  /** Set / Mixtape 条目被移出原列表后降级为散文件，仍可继续使用。 */
  const handleListEntriesRemoved = (listUuid: string, entryIds: readonly string[]) => {
    if (!listUuid || !entryIds.length) return
    const removed = new Set(entryIds)
    let changed = false
    items.value = items.value.map((item) => {
      if (item.sourceListUuid !== listUuid) return item
      const entryId =
        item.originKind === 'set'
          ? item.song.setItemId
          : item.originKind === 'mixtape'
            ? item.song.mixtapeItemId
            : ''
      if (!entryId || !removed.has(entryId)) return item
      changed = true
      const song = { ...item.song }
      delete song.setItemId
      delete song.mixtapeItemId
      return {
        ...item,
        song,
        originKind: 'file' as const,
        sourceListUuid: '',
        sourceLibraryName: '',
        originLabel: t('songCart.origin.file')
      }
    })
    if (changed) scheduleSave()
  }

  return {
    items,
    autoRemoveOnDragOut,
    loaded,
    selectedIds,
    unavailable,
    flash,
    toast,
    count,
    itemById,
    load,
    flushSave,
    addDrafts,
    removeItems,
    removeUnavailable,
    clear,
    reorder,
    setAutoRemove,
    applyPathsMoved,
    handleListEntriesRemoved,
    refreshAvailability,
    showToast
  }
})
