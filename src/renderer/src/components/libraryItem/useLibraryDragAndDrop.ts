import { qqDragMime, acceptsQqDrop, dropQqSelection } from '@renderer/utils/qqMusic'
import { ICLOUD_DRAG_MIME, dropIcloudOnPlaylist } from '@renderer/utils/icloudDrag'
import { onUnmounted, reactive, ref, watch, type Ref } from 'vue'
import {
  handleDragStart,
  handleDragOver,
  handleDragEnter,
  handleDragLeave,
  handleDrop,
  type DragState
} from '../../utils/dragUtils'
import { isNeteaseNodeUuid } from '@shared/netease'
import { isLibraryTreeManualSort } from '@renderer/utils/libraryTreeSort'
import type { SongCartItem } from '@shared/songCart'
import {
  isSongCartDrag,
  performSongCartDrop,
  reportSongCartTarget
} from '@renderer/utils/songCart/songCartDragOut'
import {
  buildListTransferTarget,
  evaluatePlainDragOnList
} from '@renderer/utils/songCart/plainSongDragEvaluation'
import type {
  SongTransferPresence,
  SongTransferTarget
} from '@renderer/utils/songCart/songTransferRules'
import {
  clearTreeGhostDrag,
  hideTreeDragImage,
  resolveTreeGhostKind,
  startTreeGhostDrag
} from './treeGhostDrag'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { IDir } from '../../../../types/globals'

interface UseLibraryDragAndDropOptions {
  runtime: ReturnType<typeof useRuntimeStore>
  dirDataRef: Ref<IDir | null>
  fatherDirDataRef: Ref<IDir | null>
  deleteDir: () => Promise<void>
  props: { uuid: string; libraryName: string }
  handleDropToSongList: (targetUuid: string, sourceUuid: string) => Promise<string[]>
  emitter: { emit: (event: string, payload?: unknown) => void }
  isFolderCollapsed?: () => boolean
  expandFolder?: () => void
}

const SPRING_LOAD_DELAY_MS = 500

export function useLibraryDragAndDrop({
  runtime,
  dirDataRef,
  fatherDirDataRef,
  deleteDir,
  props,
  handleDropToSongList,
  emitter,
  isFolderCollapsed,
  expandFolder
}: UseLibraryDragAndDropOptions) {
  const getDirData = () => dirDataRef.value
  const getFatherDirData = () => fatherDirDataRef.value

  const dragApproach = ref('')
  const dragState = reactive<DragState>({
    dragApproach: ''
  })
  let springLoadTimer: ReturnType<typeof setTimeout> | null = null

  const clearSpringLoadTimer = () => {
    if (springLoadTimer) {
      clearTimeout(springLoadTimer)
      springLoadTimer = null
    }
  }

  const scheduleSpringLoad = () => {
    const dirData = getDirData()
    if (
      !dirData ||
      dirData.type !== 'dir' ||
      runtime.libraryAreaSelected === 'RecycleBin' ||
      !isFolderCollapsed?.()
    ) {
      return
    }
    if (runtime.dragItemData?.uuid === props.uuid) return
    if (springLoadTimer) return
    springLoadTimer = setTimeout(() => {
      springLoadTimer = null
      if (getDirData()?.type === 'dir' && isFolderCollapsed?.()) {
        expandFolder?.()
      }
    }, SPRING_LOAD_DELAY_MS)
  }

  const handleGlobalDragFinish = () => {
    clearSpringLoadTimer()
    dragState.dragApproach = ''
    if (runtime.dragItemData?.uuid === props.uuid) {
      runtime.dragItemData = null
    }
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('dragend', handleGlobalDragFinish, true)
    window.addEventListener('drop', handleGlobalDragFinish)
    window.addEventListener('blur', handleGlobalDragFinish)
  }
  onUnmounted(() => {
    handleGlobalDragFinish()
    if (typeof window !== 'undefined') {
      window.removeEventListener('dragend', handleGlobalDragFinish, true)
      window.removeEventListener('drop', handleGlobalDragFinish)
      window.removeEventListener('blur', handleGlobalDragFinish)
    }
  })

  watch(
    () => dragState.dragApproach,
    (newVal) => {
      dragApproach.value = newVal
    }
  )

  const isTreeReorderAllowed = () =>
    runtime.libraryAreaSelected !== 'RecycleBin' && isLibraryTreeManualSort(props.libraryName)

  const dragstart = async (event: DragEvent) => {
    const source = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
    if (!isTreeReorderAllowed()) {
      event.preventDefault()
      runtime.dragItemData = null
      return
    }
    const dirData = getDirData()
    if (!dirData) {
      event.preventDefault()
      runtime.dragItemData = null
      return
    }
    // 必须在 dragstart 同步阶段隐藏浏览器原生宽条拖影并启动浮动卡片
    if (event.isTrusted) hideTreeDragImage(event)
    startTreeGhostDrag(event, props.uuid, source, {
      title: dirData.dirName,
      kind: resolveTreeGhostKind(dirData.type)
    })
    event.target?.addEventListener(
      'dragend',
      () => {
        runtime.dragItemData = null
        clearTreeGhostDrag()
      },
      { once: true }
    )
    const shouldDelete = await handleDragStart(event, props.uuid)
    if (shouldDelete) {
      runtime.dragItemData = null
      clearTreeGhostDrag()
    }
  }

  const isPlaylistInRecycleBin = () => {
    const recycleBin = runtime.libraryTree.children?.find((item) => item.dirName === 'RecycleBin')
    return recycleBin?.children?.some((child) => child.uuid === props.uuid)
  }

  const isInternalSongDrag = (e: DragEvent) => {
    if (runtime.dragItemData) return false
    if (e.dataTransfer?.types?.includes('application/x-song-drag')) return true
    return (
      runtime.songDragMode === 'internal' &&
      runtime.songDragActive &&
      runtime.draggingSongFilePaths.length > 0
    )
  }

  const isBlockedNeteaseNodeDropOnSet = () => {
    const dirData = getDirData()
    return Boolean(
      runtime.dragItemData &&
      isNeteaseNodeUuid(runtime.dragItemData.uuid) &&
      dirData?.type === 'setList'
    )
  }

  const suppressNextLibraryClick = (delayMs: number = 450) => {
    runtime.songDragSuppressClickUntilMs = Date.now() + delayMs
  }

  const resolveCartTarget = (): SongTransferTarget | null => {
    const dirData = getDirData()
    if (!dirData) return null
    if (runtime.libraryAreaSelected === 'RecycleBin' || isPlaylistInRecycleBin()) {
      return { kind: 'unsupported', reasonKey: 'songCart.reason.alreadyInRecycleBin' }
    }
    return buildListTransferTarget(props.uuid, dirData.type, dirData.dirName)
  }

  const cartPresenceOnTree = (item: SongCartItem): SongTransferPresence => {
    const dirData = getDirData()
    if (!dirData || item.sourceListUuid !== props.uuid) return 'absent'
    if (dirData.type === 'songList' && item.originKind === 'library') return 'presentInTree'
    if (dirData.type === 'setList' && item.originKind === 'set') return 'presentInTree'
    if (dirData.type === 'mixtapeList' && item.originKind === 'mixtape') return 'presentInTree'
    return 'absent'
  }

  const resolvePlainListDrag = () => {
    const dirData = getDirData()
    if (!dirData || runtime.libraryAreaSelected === 'RecycleBin' || isPlaylistInRecycleBin()) {
      return { allowed: false, dropEffect: 'none' as const }
    }
    const target = buildListTransferTarget(props.uuid, dirData.type, dirData.dirName)
    return evaluatePlainDragOnList(runtime, target)
  }

  const handleSongDragGuard = (e: DragEvent) => {
    const dirData = getDirData()
    if (!dirData) return true
    const isSongDrag = isInternalSongDrag(e)
    if (runtime.libraryAreaSelected === 'RecycleBin') {
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'none'
      }
      return true
    }
    if (
      isSongDrag &&
      (dirData.type === 'songList' || dirData.type === 'mixtapeList' || dirData.type === 'setList')
    ) {
      if (!resolvePlainListDrag().allowed) {
        if (e.dataTransfer) {
          e.dataTransfer.dropEffect = 'none'
        }
        return true
      }
    }
    return false
  }

  const dragover = (e: DragEvent) => {
    const dirData = getDirData()
    scheduleSpringLoad()
    if (isSongCartDrag()) {
      e.stopPropagation()
      const target = resolveCartTarget()
      if (!target) {
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
        dragState.dragApproach = ''
        return
      }
      const evaluation = reportSongCartTarget(e, target, { presenceOf: cartPresenceOnTree })
      dragState.dragApproach = evaluation.accepted ? 'center' : ''
      return
    }
    if (e.dataTransfer?.types.includes(qqDragMime)) {
      const allowed = acceptsQqDrop(props.libraryName, dirData?.type)
      e.stopPropagation()
      if (allowed) e.preventDefault()
      e.dataTransfer.dropEffect = allowed ? 'copy' : 'none'
      dragState.dragApproach = allowed ? 'center' : ''
      return
    }
    if (e.dataTransfer?.types.includes(ICLOUD_DRAG_MIME)) {
      e.stopPropagation()
      const allowed =
        dirData?.type === 'songList' &&
        ['FilterLibrary', 'CuratedLibrary'].includes(props.libraryName)
      if (allowed) e.preventDefault()
      e.dataTransfer.dropEffect = allowed ? 'copy' : 'none'
      dragState.dragApproach = allowed ? 'center' : ''
      return
    }
    if (!dirData) return
    if (runtime.libraryAreaSelected === 'RecycleBin') {
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'none'
      }
      return
    }
    if (isBlockedNeteaseNodeDropOnSet()) {
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
      dragState.dragApproach = ''
      return
    }
    const isInternalDrag = isInternalSongDrag(e)
    if (
      isInternalDrag &&
      (dirData.type === 'songList' || dirData.type === 'mixtapeList' || dirData.type === 'setList')
    ) {
      const check = resolvePlainListDrag()
      if (!check.allowed) {
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
        dragState.dragApproach = ''
        return
      }
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = check.dropEffect
      dragState.dragApproach = 'center'
      return
    }
    // 自动排序只禁止歌单树内部重排，不能连系统文件/文件夹拖入歌单一起禁掉。
    if (runtime.dragItemData && !isTreeReorderAllowed()) {
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
      dragState.dragApproach = ''
      return
    }
    handleDragOver(e, dirData, dragState)
  }

  const dragenter = (e: DragEvent) => {
    scheduleSpringLoad()
    if (isSongCartDrag()) {
      dragover(e)
      return
    }
    const dirData = getDirData()
    if (!dirData) return
    if (handleSongDragGuard(e)) {
      return
    }
    if (isBlockedNeteaseNodeDropOnSet()) {
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
      dragState.dragApproach = ''
      return
    }
    const isInternalDrag = isInternalSongDrag(e)
    if (
      isInternalDrag &&
      (dirData.type === 'songList' ||
        dirData.type === 'mixtapeList' ||
        dirData.type === 'setList') &&
      resolvePlainListDrag().allowed
    ) {
      e.preventDefault()
      dragState.dragApproach = 'center'
      return
    }
    if (runtime.dragItemData && !isTreeReorderAllowed()) {
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
      dragState.dragApproach = ''
      return
    }
    handleDragEnter(e, dirData, dragState)
  }

  const dragleave = (e?: DragEvent) => {
    if (
      e &&
      e.currentTarget instanceof HTMLElement &&
      e.relatedTarget instanceof Node &&
      e.currentTarget.contains(e.relatedTarget)
    ) {
      return
    }
    clearSpringLoadTimer()
    if (runtime.libraryAreaSelected === 'RecycleBin') {
      return
    }
    handleDragLeave(dragState)
  }

  const drop = async (e: DragEvent) => {
    clearSpringLoadTimer()
    const dirData = getDirData()
    if (isSongCartDrag()) {
      e.stopPropagation()
      e.preventDefault()
      dragState.dragApproach = ''
      const target = resolveCartTarget()
      if (target) await performSongCartDrop(target, { presenceOf: cartPresenceOnTree })
      suppressNextLibraryClick()
      return
    }
    if (e.dataTransfer?.types.includes(qqDragMime)) {
      dragState.dragApproach = ''
      await dropQqSelection(e, props.libraryName, props.uuid, dirData?.type)
      return
    }
    if (e.dataTransfer?.types.includes(ICLOUD_DRAG_MIME)) {
      dragState.dragApproach = ''
      await dropIcloudOnPlaylist(e, props.uuid, dirData?.type || '', props.libraryName)
      return
    }
    const fatherDirData = getFatherDirData()
    if (!dirData || !fatherDirData) {
      dragState.dragApproach = ''
      return
    }
    const isInternalDrag = isInternalSongDrag(e)
    if (handleSongDragGuard(e)) {
      dragState.dragApproach = ''
      if (isInternalDrag) suppressNextLibraryClick()
      return
    }
    if (
      isInternalDrag &&
      (dirData.type === 'songList' || dirData.type === 'mixtapeList' || dirData.type === 'setList')
    ) {
      if (isPlaylistInRecycleBin()) {
        dragState.dragApproach = ''
        suppressNextLibraryClick()
        return
      }
      e.preventDefault()
      dragState.dragApproach = ''
      let movedSongPaths: string[]
      try {
        movedSongPaths = await handleDropToSongList(props.uuid, runtime.libraryAreaSelected)
      } finally {
        suppressNextLibraryClick()
      }
      if (movedSongPaths.length > 0) {
        emitter.emit('songsMovedByDrag', {
          paths: movedSongPaths,
          preservePlaybackForRemovedPaths: true
        })
      }
      return
    }
    if (
      runtime.dragItemData &&
      isNeteaseNodeUuid(runtime.dragItemData.uuid) &&
      dirData.type === 'setList'
    ) {
      // 草案 9.6：把整个网易云歌单节点拖进 SET 不触发批量导入
      dragState.dragApproach = ''
      runtime.dragItemData = null
      return
    }
    if (runtime.dragItemData && !isTreeReorderAllowed()) {
      dragState.dragApproach = ''
      runtime.dragItemData = null
      return
    }
    const shouldDelete = await handleDrop(e, dirData, dragState, fatherDirData)
    if (shouldDelete) {
      await deleteDir()
    }
  }

  return {
    dragApproach,
    dragstart,
    dragover,
    dragenter,
    dragleave,
    drop
  }
}
