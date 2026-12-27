import { nextTick, shallowRef, type ComputedRef, type Ref, type ShallowRef } from 'vue'
import confirm from '@renderer/components/confirmDialog'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import { runSetCueImport } from '@renderer/utils/setCueSelection'
import type { SetBridgeOptions } from '@shared/setAutoOrderBridge'
import type { HarmonyMode } from '@shared/mixtapeHarmony'
import {
  DEFAULT_SET_AUTO_ORDER_PRIORITY,
  buildSetAutoOrderPlans,
  isSetAutoOrderPriority,
  type SetAutoOrderHarmonyOption,
  type SetAutoOrderMode,
  type SetAutoOrderOptions,
  type SetAutoOrderPlans,
  type SetAutoOrderPriority,
  type SetAutoOrderRequest,
  type SetAutoOrderResult,
  type SetAutoOrderSong,
  type SetAutoOrderUndo,
  type SetAutoOrderView
} from '@shared/setAutoOrder'
import type { SetOrderBlock } from '@shared/setOrderBlocks'

const undoByPlaylist = new Map<string, SetAutoOrderUndo>()

export function useSetAutoOrderSession(options: {
  usb?: import('../../pioneerSongsArea/usbOrderSession').UsbOrderSession
  playlistUuid: string
  libraryTreeUuid: string
  rowHeight: number
  dialogVisible: Readonly<Ref<boolean>>
  closeWithAnimation: (done: () => void) => void
  onClose: () => void
  onResetBridge: () => void
  onLocate: (rowKey: string) => void
  panel: Readonly<Ref<HTMLElement | null>>
  viewport: Readonly<Ref<HTMLElement | null>>
  syncViewportMetrics: () => void
  mode: Ref<SetAutoOrderMode>
  priority: Ref<SetAutoOrderPriority>
  keepFirst: Ref<boolean>
  keepLast: Ref<boolean>
  harmonyMode: Ref<SetAutoOrderHarmonyOption>
  tracks: ShallowRef<SetAutoOrderSong[]>
  blocks: ShallowRef<SetOrderBlock[]>
  selectedIds: Ref<string[]>
  selectionAnchor: Ref<number>
  selectionFocus: Ref<number>
  previewOrderIds: Ref<string[] | null>
  baseOrder: ComputedRef<string[]>
  songsInOrder: (ids: readonly string[]) => SetAutoOrderSong[]
  rangeRunning: Ref<boolean>
  draggingIds: Ref<string[]>
  blocksDirty: Ref<boolean>
  plans: ShallowRef<SetAutoOrderPlans | undefined>
  loading: Ref<boolean>
  busy: Ref<boolean>
  confirmingDiscard: Ref<boolean>
  notice: Ref<string>
  previewError: Ref<'retry' | 'restart' | null>
  virtual: ComputedRef<boolean>
  changed: ComputedRef<boolean>
  hasUnsavedManualEdits: ComputedRef<boolean>
  preview: ComputedRef<Array<{ song: SetAutoOrderSong; index: number; hint: string }>>
  tableRows: ComputedRef<Array<{ isHint: boolean; song: SetAutoOrderSong }>>
}) {
  const {
    playlistUuid,
    libraryTreeUuid,
    rowHeight,
    dialogVisible,
    closeWithAnimation,
    onClose,
    onLocate,
    panel,
    viewport,
    syncViewportMetrics,
    mode,
    priority,
    keepFirst,
    keepLast,
    harmonyMode,
    tracks,
    blocks,
    selectedIds,
    selectionAnchor,
    selectionFocus,
    previewOrderIds,
    draggingIds,
    blocksDirty,
    plans,
    loading,
    busy,
    confirmingDiscard,
    notice,
    previewError,
    virtual,
    changed,
    hasUnsavedManualEdits,
    preview,
    tableRows
  } = options

  const undoKey = JSON.stringify(options.usb?.undoKey ?? [libraryTreeUuid, playlistUuid])
  const undo = shallowRef(undoByPlaylist.get(undoKey))
  let disposed = false
  let previewRequestSeq = 0

  function disposeSession() {
    disposed = true
    previewRequestSeq += 1
    if (loading.value) {
      void invoke({ action: 'cancel-preview' }).catch(() => {})
    }
  }

  const currentOrderOptions = (): SetAutoOrderOptions => ({
    priority: priority.value,
    keepFirst: keepFirst.value,
    keepLast: keepLast.value,
    harmonyMode: harmonyMode.value
  })

  const invoke = (
    request:
      | Omit<Extract<SetAutoOrderRequest, { action: 'bridge' }>, 'playlistUuid'>
      | Omit<Extract<SetAutoOrderRequest, { action: 'preview' }>, 'playlistUuid'>
      | Omit<Extract<SetAutoOrderRequest, { action: 'cancel-preview' }>, 'playlistUuid'>
      | Omit<Extract<SetAutoOrderRequest, { action: 'set-blocks' }>, 'playlistUuid'>
      | Omit<Extract<SetAutoOrderRequest, { action: 'remember-view' }>, 'playlistUuid'>
      | Omit<Extract<SetAutoOrderRequest, { action: 'apply' }>, 'playlistUuid'>
      | Omit<Extract<SetAutoOrderRequest, { action: 'undo' }>, 'playlistUuid'>
  ): Promise<SetAutoOrderResult> =>
    options.usb
      ? options.usb.invoke({ playlistUuid, ...request })
      : window.electron.ipcRenderer.invoke('setList:auto-order', {
          playlistUuid,
          ...request
        })

  function captureView(selectedRow?: HTMLTableRowElement): SetAutoOrderView | undefined {
    const host = viewport.value
    if (!host || !plans.value || loading.value || previewError.value) return
    const contentTop = host.scrollTop + (host.querySelector('thead')?.offsetHeight ?? 0)
    const row =
      selectedRow ??
      Array.from(host.querySelectorAll<HTMLTableRowElement>('tr[data-set-item-id]')).find(
        (item) => item.offsetTop + item.offsetHeight > contentTop
      )
    return {
      harmonyMode: harmonyMode.value,
      mode: mode.value,
      priority: priority.value,
      keepFirst: keepFirst.value,
      keepLast: keepLast.value,
      rowKey: row?.dataset.setItemId ?? '',
      rowOffset: row ? row.offsetTop - host.scrollTop : 0,
      scrollTop: host.scrollTop,
      scrollLeft: host.scrollLeft
    }
  }

  async function restorePreviewPosition(view: SetAutoOrderView, focus = true) {
    const host = viewport.value
    const table = host?.querySelector('table')
    if (!host || !table) return
    const selector = `tr[data-set-item-id="${CSS.escape(view.rowKey)}"]`
    let top = view.scrollTop
    if (virtual.value) {
      const index = tableRows.value.findIndex(
        (row) => !row.isHint && row.song.setItemId === view.rowKey
      )
      if (index >= 0) top = (table.tHead?.offsetHeight ?? 0) + index * rowHeight - view.rowOffset
    } else {
      const row = table.querySelector<HTMLTableRowElement>(selector)
      if (row) top = row.offsetTop - view.rowOffset
    }
    host.scrollLeft = view.scrollLeft
    host.scrollTop = top
    syncViewportMetrics()
    if (!focus) return
    await nextTick()
    table.querySelector<HTMLButtonElement>(selector + ' button')?.focus({ preventScroll: true })
  }

  async function centerPreviewRow(id: string) {
    await nextTick()
    const host = viewport.value
    if (!host) return
    const header = host.querySelector('thead')?.offsetHeight ?? 0
    await restorePreviewPosition(
      {
        mode: mode.value,
        rowKey: id,
        rowOffset: Math.max(header, (host.clientHeight + header - rowHeight) / 2),
        scrollTop: host.scrollTop,
        scrollLeft: host.scrollLeft
      },
      false
    )
  }

  // Keep locks created on a preview contiguous, while leaving source indices intact for apply.
  const draft = () => ({
    draftOrderIds: [...options.baseOrder.value],
    draftBlocks: blocks.value.map(({ id, itemIds }) => ({ id, itemIds: [...itemIds] }))
  })

  async function recalculateLocalPlans() {
    if (!tracks.value.length) return
    if (!options.usb && tracks.value.length <= 9) {
      const songs = blocksDirty.value ? options.songsInOrder(options.baseOrder.value) : tracks.value
      plans.value = buildSetAutoOrderPlans(songs, blocks.value, currentOrderOptions())
      previewOrderIds.value = null
      return
    }
    const seq = ++previewRequestSeq
    loading.value = true
    previewError.value = null
    try {
      const result = await invoke({
        action: 'preview',
        options: currentOrderOptions(),
        ...(blocksDirty.value ? draft() : {})
      })
      if (disposed || seq !== previewRequestSeq) return
      if (result.status !== 'preview') {
        if (result.status === 'canceled') return
        previewError.value = 'retry'
        notice.value = t(
          result.status === 'conflict'
            ? 'playlist.setAutoOrderPreviewConflict'
            : 'playlist.setAutoOrderPreviewFailed'
        )
        return
      }
      if (
        result.tracks.length !== tracks.value.length ||
        result.tracks.some((song, i) => song.setItemId !== tracks.value[i].setItemId)
      ) {
        previewError.value = 'retry'
        notice.value = t('playlist.setAutoOrderPreviewConflict')
        return
      }
      tracks.value = result.tracks
      if (!blocksDirty.value) blocks.value = result.blocks ?? []
      plans.value = result.plans
      previewOrderIds.value = null
    } catch (error) {
      if (disposed || seq !== previewRequestSeq) return
      console.error('[setList] recalculate auto-order plans failed', error)
      previewError.value = 'retry'
      notice.value = t('playlist.setAutoOrderPreviewFailed')
    } finally {
      if (!disposed && seq === previewRequestSeq) loading.value = false
    }
  }

  async function loadPreview(message = '', preserveDraft = false) {
    const previous = tracks.value.map((s) => s.setItemId)
    const manual = previewOrderIds.value
    const locks = blocks.value
    const dirty = blocksDirty.value
    options.onResetBridge()
    const seq = ++previewRequestSeq
    let viewToRestore = captureView()
    const isReload = Boolean(viewToRestore)
    loading.value = true
    previewError.value = null
    notice.value = message
    try {
      const result = await invoke({
        action: 'preview',
        ...(preserveDraft && dirty ? draft() : {}),
        ...(isReload
          ? {
              options: {
                priority: priority.value,
                keepFirst: keepFirst.value,
                keepLast: keepLast.value,
                harmonyMode: harmonyMode.value
              }
            }
          : {})
      })
      if (disposed || seq !== previewRequestSeq) return
      if (result.status !== 'preview') {
        if (result.status === 'canceled') return
        previewError.value = 'retry'
        notice.value = t(
          result.status === 'conflict'
            ? 'playlist.setAutoOrderPreviewConflict'
            : 'playlist.setAutoOrderPreviewFailed'
        )
        return
      }
      if (!result.plans || !Object.hasOwn(result, 'savedView')) {
        previewError.value = 'restart'
        notice.value = t('playlist.setAutoOrderRestartRequired')
        return
      }
      if (
        preserveDraft &&
        (previous.length !== result.tracks.length ||
          previous.some((id, i) => id !== result.tracks[i].setItemId))
      ) {
        previewError.value = 'retry'
        notice.value = t('playlist.setAutoOrderPreviewConflict')
        return
      }
      plans.value = result.plans
      tracks.value = result.tracks
      blocks.value = preserveDraft && dirty ? locks : (result.blocks ?? [])
      blocksDirty.value = preserveDraft && dirty
      previewOrderIds.value = preserveDraft ? manual : null
      draggingIds.value = []
      selectedIds.value = selectedIds.value.filter((id) =>
        result.tracks.some((song) => song.setItemId === id)
      )
      if (!selectedIds.value.length) {
        selectionAnchor.value = -1
        selectionFocus.value = -1
      }
      if (!isReload) harmonyMode.value = 'auto'
      viewToRestore ??= result.savedView ?? undefined
      if (viewToRestore) {
        harmonyMode.value = viewToRestore.harmonyMode ?? harmonyMode.value
        mode.value = viewToRestore.mode
        priority.value = isSetAutoOrderPriority(viewToRestore.priority)
          ? viewToRestore.priority
          : DEFAULT_SET_AUTO_ORDER_PRIORITY
        keepFirst.value = Boolean(viewToRestore.keepFirst)
        keepLast.value = Boolean(viewToRestore.keepLast)
      }
    } catch (error) {
      if (disposed || seq !== previewRequestSeq) return
      console.error('[setList] load auto-order preview failed', error)
      previewError.value = 'retry'
      notice.value = t('playlist.setAutoOrderPreviewFailed')
    } finally {
      if (!disposed && seq === previewRequestSeq) loading.value = false
    }
    if (!disposed && seq === previewRequestSeq && viewToRestore) {
      await nextTick()
      if (!disposed && seq === previewRequestSeq) await restorePreviewPosition(viewToRestore)
    }
  }

  async function requestBridge(baseIds: string[], bridge: SetBridgeOptions) {
    if (loading.value || busy.value) return
    const seq = ++previewRequestSeq
    loading.value = true
    notice.value = ''
    try {
      const result = await invoke({
        action: 'bridge',
        baseIds: [...baseIds],
        blocks: blocks.value.map(({ id, itemIds }) => ({ id, itemIds: [...itemIds] })),
        bridge
      })
      if (disposed || seq !== previewRequestSeq) return
      if (result.status === 'bridged') return result
      if (result.status === 'conflict') {
        await loadPreview(t('playlist.setAutoOrderPreviewConflict'))
      } else if (result.status !== 'canceled') {
        notice.value = t('playlist.setBridge.failed')
      }
    } catch (error) {
      console.error('[setList] bridge search failed', error)
      if (!disposed) notice.value = t('playlist.setBridge.failed')
    } finally {
      if (!disposed && seq === previewRequestSeq) loading.value = false
    }
  }

  function finish(view?: SetAutoOrderView, locateKey?: string) {
    if (busy.value || !dialogVisible.value) return
    busy.value = true
    if (view) {
      void invoke({ action: 'remember-view', view })
        .then((result) => {
          if (result.status !== 'remembered') throw new Error(result.status)
        })
        .catch((error) => {
          console.error('[setList] save auto-order view failed', error)
          emitter.emit('songsArea/clipboardHint', {
            message: t('playlist.setAutoOrderViewSaveFailed')
          })
        })
    }
    closeWithAnimation(() => (locateKey ? onLocate(locateKey) : onClose()))
  }

  async function confirmDiscardIfNeeded(reason: 'leave' | 'switchMode'): Promise<boolean> {
    if (reason === 'leave' && !hasUnsavedManualEdits.value) return true
    if (reason === 'switchMode' && previewOrderIds.value === null) return true
    if (confirmingDiscard.value) return false
    confirmingDiscard.value = true
    try {
      const result = await confirm({
        title: t('playlist.setAutoOrderDiscardTitle'),
        content: [
          t(
            reason === 'switchMode'
              ? 'playlist.setAutoOrderDiscardModeContent'
              : 'playlist.setAutoOrderDiscardLeaveContent'
          )
        ],
        confirmText: t('playlist.setAutoOrderDiscardConfirm'),
        cancelText: t('playlist.setAutoOrderContinueEdit'),
        confirmOnEnter: false,
        destructive: true
      })
      return result === 'confirm'
    } finally {
      confirmingDiscard.value = false
      await nextTick()
      if (!busy.value) panel.value?.focus({ preventScroll: true })
    }
  }

  const close = async () => {
    if (busy.value || !dialogVisible.value || confirmingDiscard.value) return
    if (!(await confirmDiscardIfNeeded('leave'))) return
    finish(captureView())
  }

  async function locate(song: SetAutoOrderSong, event: MouseEvent) {
    const row =
      event.currentTarget instanceof HTMLElement ? event.currentTarget.closest('tr') : null
    if (!row || busy.value || !dialogVisible.value || confirmingDiscard.value) return
    const view = captureView(row)
    if (!(await confirmDiscardIfNeeded('leave'))) return
    finish(view, song.setItemId)
  }

  async function save(
    request: Extract<Parameters<typeof invoke>[0], { action: 'apply' | 'undo' }>
  ) {
    if (busy.value || loading.value || options.rangeRunning.value || !dialogVisible.value) return
    const view = captureView()
    busy.value = true
    notice.value = ''
    let closing = false
    try {
      const result =
        request.action === 'apply' && !options.usb
          ? await runSetCueImport<Exclude<SetAutoOrderResult, { status: 'choose-cues' }>>(
              (cueAnswer) => invoke({ ...request, view, cueAnswer })
            )
          : await invoke({ ...request, view })
      if (disposed || !result) return
      if (result.status === 'canceled') return
      if (result.status === 'remembered' && options.usb) {
        closing = true
        busy.value = false
        finish()
        return
      }
      if (result.status === 'ordered' || result.status === 'restored') {
        if (result.status === 'ordered') {
          undoByPlaylist.set(undoKey, result.undo)
          undo.value = result.undo
        } else {
          undoByPlaylist.delete(undoKey)
          undo.value = undefined
        }
        if (!options.usb) emitter.emit('setList/itemsChanged', { uuids: [playlistUuid] })
        emitter.emit('songsArea/clipboardHint', {
          message: t(
            result.status === 'ordered'
              ? 'playlist.setAutoOrderDone'
              : 'playlist.setAutoOrderRestored'
          )
        })
        closing = true
        busy.value = false
        finish()
      } else if (result.status === 'conflict' || result.status === 'unchanged') {
        if (request.action === 'undo') {
          undoByPlaylist.delete(undoKey)
          undo.value = undefined
        }
        await loadPreview(
          t(
            request.action === 'undo'
              ? 'playlist.setAutoOrderUndoConflict'
              : 'playlist.setAutoOrderConflict'
          )
        )
      } else {
        notice.value = t('playlist.setAutoOrderFailed')
      }
    } catch (error) {
      console.error('[setList] save auto-order failed', error)
      if (!disposed) notice.value = t('playlist.setAutoOrderFailed')
    } finally {
      if (!closing) busy.value = false
    }
  }

  const apply = () => {
    if (!changed.value || previewError.value) return
    void save({
      action: 'apply',
      mode: mode.value,
      priority: priority.value,
      keepFirst: keepFirst.value,
      keepLast: keepLast.value,
      order: {
        previousIds: tracks.value.map((song) => song.setItemId),
        orderedIds: preview.value.map(({ song }) => song.setItemId)
      },
      blocks: blocks.value.map((block) => ({ id: block.id, itemIds: [...block.itemIds] }))
    })
  }

  const restore = () => {
    if (undo.value) void save({ action: 'undo', undo: undo.value })
  }

  async function chooseMode(next: SetAutoOrderMode) {
    if (
      (next === mode.value && !previewOrderIds.value) ||
      busy.value ||
      loading.value ||
      confirmingDiscard.value
    )
      return
    if (!(await confirmDiscardIfNeeded('switchMode')) || disposed) return
    mode.value = next
    if (blocksDirty.value || previewOrderIds.value) {
      recalculateLocalPlans()
    }
    selectedIds.value = []
    selectionAnchor.value = -1
    selectionFocus.value = -1
  }

  async function choosePriority(next: SetAutoOrderPriority) {
    if (next === priority.value || busy.value || loading.value || confirmingDiscard.value) return
    if (!(await confirmDiscardIfNeeded('switchMode')) || disposed) return
    priority.value = next
    recalculateLocalPlans()
    selectedIds.value = []
    selectionAnchor.value = -1
    selectionFocus.value = -1
  }

  async function chooseKeepFirst(next: boolean) {
    if (next === keepFirst.value || busy.value || loading.value || confirmingDiscard.value) return
    if (!(await confirmDiscardIfNeeded('switchMode')) || disposed) return
    keepFirst.value = next
    recalculateLocalPlans()
    selectedIds.value = []
    selectionAnchor.value = -1
    selectionFocus.value = -1
  }

  async function chooseKeepLast(next: boolean) {
    if (next === keepLast.value || busy.value || loading.value || confirmingDiscard.value) return
    if (!(await confirmDiscardIfNeeded('switchMode')) || disposed) return
    keepLast.value = next
    recalculateLocalPlans()
    selectedIds.value = []
    selectionAnchor.value = -1
    selectionFocus.value = -1
  }

  async function chooseHarmonyMode(next: HarmonyMode) {
    if (next === harmonyMode.value || busy.value || loading.value || confirmingDiscard.value) return
    if (!(await confirmDiscardIfNeeded('switchMode')) || disposed) return
    harmonyMode.value = next
    recalculateLocalPlans()
    selectedIds.value = []
    selectionAnchor.value = -1
    selectionFocus.value = -1
  }

  return {
    undo,
    requestBridge,
    currentOrderOptions,
    centerPreviewRow,
    loadPreview,
    close,
    locate,
    apply,
    restore,
    chooseMode,
    choosePriority,
    chooseKeepFirst,
    chooseKeepLast,
    chooseHarmonyMode,
    disposeSession
  }
}
