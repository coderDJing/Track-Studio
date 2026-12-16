import { nextTick, onUnmounted, ref, useTemplateRef, type Ref } from 'vue'
import { libraryNodeNameError } from '@shared/libraryNodeName'
import { t } from '@renderer/utils/translate'
import libraryUtils from '@renderer/utils/libraryUtils'
import { setLibraryTreeTrackCount } from '@renderer/utils/libraryTreeSort'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { IDir } from '../../../../types/globals'

interface UseLibraryItemEditingOptions {
  dirDataRef: Ref<IDir | null>
  fatherDirDataRef: Ref<IDir | null>
  runtime: ReturnType<typeof useRuntimeStore>
  props: { uuid: string; libraryName: string }
  emitter: {
    on: (event: string, handler: (payload: unknown) => void) => void
    off: (event: string, handler: (payload: unknown) => void) => void
  }
  onRenameCancelFocus?: () => void
}

export function useLibraryItemEditing({
  dirDataRef,
  fatherDirDataRef,
  runtime,
  props,
  emitter,
  onRenameCancelFocus
}: UseLibraryItemEditingOptions) {
  const getDirData = () => dirDataRef.value
  const getFatherDirData = () => fatherDirDataRef.value

  const operationInputValue = ref('')
  const inputHintText = ref('')
  const inputHintShow = ref(false)
  const myInput = useTemplateRef<HTMLInputElement | null>('myInput')

  if (getDirData()?.dirName === '') {
    nextTick(() => {
      myInput.value?.focus()
    })
  }

  const getPlatform = () => runtime.setting.platform || runtime.platform
  const isCaseInsensitivePlatform = () => {
    const p = String(getPlatform() || '').toLowerCase()
    return p === 'win32' || p === 'darwin'
  }

  const validateNodeName = (
    rawName: string,
    options?: { ignoreUuid?: string }
  ): { valid: boolean; normalizedName: string; hintText: string } => {
    const trimmed = rawName.trim()
    const nameError = libraryNodeNameError(trimmed, getPlatform())
    if (nameError) {
      return { valid: false, normalizedName: trimmed, hintText: t(nameError) }
    }
    const fatherDirData = getFatherDirData()
    const caseInsensitive = isCaseInsensitivePlatform()
    const targetCompare = caseInsensitive ? trimmed.toLocaleLowerCase() : trimmed
    const exists = fatherDirData?.children?.some((obj) => {
      if (options?.ignoreUuid && obj.uuid === options.ignoreUuid) return false
      const siblingName = String(obj.dirName || '').trim()
      if (!siblingName) return false
      return (caseInsensitive ? siblingName.toLocaleLowerCase() : siblingName) === targetCompare
    })
    if (exists) {
      return {
        valid: false,
        normalizedName: trimmed,
        hintText: t('library.nameAlreadyExists', { name: trimmed })
      }
    }
    return { valid: true, normalizedName: trimmed, hintText: '' }
  }

  const syncCreateValidation = () => {
    const result = validateNodeName(operationInputValue.value)
    inputHintText.value = result.hintText
    inputHintShow.value = !result.valid
    return result
  }

  const myInputHandleInput = (event?: Event) => {
    if (event instanceof InputEvent && event.isComposing) return
    syncCreateValidation()
  }

  const inputKeyDownEnter = () => {
    const result = syncCreateValidation()
    if (!result.valid) return
    myInput.value?.blur()
  }

  const resetDraftNode = () => {
    const dirData = getDirData()
    const fatherDirData = getFatherDirData()
    const siblings = fatherDirData?.children
    if (dirData?.dirName === '' && siblings) {
      const index = siblings.findIndex((item) => item.uuid === props.uuid)
      if (index >= 0) {
        siblings.splice(index, 1)
      }
    }
    operationInputValue.value = ''
    inputHintShow.value = false
  }

  const inputKeyDownEsc = resetDraftNode

  const inputBlurHandle = async () => {
    const dirData = getDirData()
    const fatherDirData = getFatherDirData()
    if (!dirData || !fatherDirData) return
    if (!Array.isArray(fatherDirData.children)) {
      throw new Error(`fatherDirData.children error: ${JSON.stringify(fatherDirData.children)}`)
    }
    const validation = syncCreateValidation()
    if (!validation.valid) {
      resetDraftNode()
      return
    }
    // 必须早于名称写入：名称变化会立即触发曲目数 watcher，晚一步就会产生一次错误扫描。
    if (dirData.type === 'songList') {
      runtime.creatingSongListUUID = dirData.uuid
    }
    for (const item of fatherDirData.children) {
      if (item.order) {
        item.order++
      }
    }
    dirData.dirName = validation.normalizedName
    dirData.order = 1
    dirData.children = []
    operationInputValue.value = ''
    const success = await libraryUtils.diffLibraryTreeExecuteFileOperation()
    // 创建期间不扫描尚未落盘的目录；成功创建的空歌单直接写入确定的初始计数。
    if (success && dirData.type === 'songList') {
      setLibraryTreeTrackCount(dirData.uuid, 0)
    }
    if (runtime.creatingSongListUUID === dirData.uuid) {
      runtime.creatingSongListUUID = ''
    }
  }

  const renameDivShow = ref(false)
  const renameDivValue = ref('')
  const myRenameInput = useTemplateRef<HTMLInputElement | null>('myRenameInput')
  const renameInputHintShow = ref(false)
  const renameInputHintText = ref('')

  const syncRenameValidation = () => {
    const result = validateNodeName(renameDivValue.value, { ignoreUuid: props.uuid })
    renameInputHintText.value = result.hintText
    renameInputHintShow.value = !result.valid
    return result
  }

  let restoreFocusAfterRename = false

  const finishRenameInput = (restoreFocus: boolean) => {
    renameDivValue.value = ''
    renameInputHintShow.value = false
    renameDivShow.value = false
    if (restoreFocus) {
      onRenameCancelFocus?.()
    }
  }

  const renameInputBlurHandle = async () => {
    if (!renameDivShow.value) {
      restoreFocusAfterRename = false
      return
    }
    const shouldRestoreFocus = restoreFocusAfterRename
    restoreFocusAfterRename = false
    const dirData = getDirData()
    if (!dirData) {
      finishRenameInput(shouldRestoreFocus)
      return
    }
    const validation = syncRenameValidation()
    if (!validation.valid || validation.normalizedName === dirData.dirName) {
      finishRenameInput(shouldRestoreFocus)
      return
    }
    const renamedUuid = dirData.uuid
    const wasCurrentSongList = renamedUuid === runtime.songsArea.songListUUID
    const wasPlayingSongList = renamedUuid === runtime.playingData.playingSongListUUID
    dirData.dirName = validation.normalizedName
    finishRenameInput(shouldRestoreFocus)
    const success = await libraryUtils.diffLibraryTreeExecuteFileOperation()
    if (!success) return
    if (wasPlayingSongList) {
      runtime.playingData.playingSongListUUID = ''
      runtime.playingData.playingSongListData = []
      runtime.playingData.playingSong = null
    }
    if (wasCurrentSongList) {
      runtime.songsArea.songListUUID = ''
      await nextTick()
      runtime.songsArea.songListUUID = renamedUuid
    }
  }

  const renameInputKeyDownEnter = () => {
    const result = syncRenameValidation()
    if (!result.valid) return
    restoreFocusAfterRename = true
    myRenameInput.value?.blur()
  }

  const renameInputKeyDownEsc = () => {
    restoreFocusAfterRename = false
    finishRenameInput(true)
  }

  const renameMyInputHandleInput = (event?: Event) => {
    if (event instanceof InputEvent && event.isComposing) return
    if (!getFatherDirData()) return
    syncRenameValidation()
  }

  const startRename = async () => {
    if (props.libraryName === 'QqMusicLibrary' || props.libraryName === 'NeteaseLibrary') return
    const dirData = getDirData()
    if (!dirData?.dirName) return
    renameInputHintShow.value = false
    renameDivShow.value = true
    renameDivValue.value = dirData.dirName
    await nextTick()
    myRenameInput.value?.focus()
    myRenameInput.value?.select()
  }

  const handleTriggerRename = async (targetUuid: unknown) => {
    try {
      if (targetUuid !== props.uuid) return
      await startRename()
    } catch {}
  }
  emitter.on('libraryArea/trigger-rename', handleTriggerRename)
  onUnmounted(() => {
    emitter.off('libraryArea/trigger-rename', handleTriggerRename)
  })

  return {
    operationInputValue,
    inputHintText,
    inputHintShow,
    myInput,
    myInputHandleInput,
    inputKeyDownEnter,
    inputKeyDownEsc,
    inputBlurHandle,
    renameDivShow,
    renameDivValue,
    myRenameInput,
    renameInputHintShow,
    renameInputHintText,
    renameInputBlurHandle,
    renameInputKeyDownEnter,
    renameInputKeyDownEsc,
    renameMyInputHandleInput,
    startRename
  }
}
