import { computed, onMounted, onUnmounted, ref, type Ref } from 'vue'
import hotkeys from 'hotkeys-js'
import { v4 as uuidV4 } from 'uuid'
import utils from '@renderer/utils/utils'
import { t } from '@renderer/utils/translate'
import { useRuntimeStore } from '@renderer/stores/runtime'
import confirm from '@renderer/components/confirmDialog'
import choice from '@renderer/components/choiceDialog'
import { applyLibrarySetupState } from '@renderer/utils/librarySetupRuntime'
import type { LibrarySetupErrorHint } from '@shared/librarySetup'
import { DEFAULT_LIBRARY_FOLDER_NAME } from '@shared/productBrand'

export type LibrarySetupStep = 'choice' | 'create-path' | 'create-fingerprint' | 'existing'
type FingerprintMode = 'pcm' | 'file'

const DEFAULT_DB_NAME = DEFAULT_LIBRARY_FOLDER_NAME

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const readTrimmedString = (record: Record<string, unknown>, key: string): string => {
  const value = record[key]
  return typeof value === 'string' ? value.trim() : ''
}

const initLibrary = async (
  dirPath: string,
  options?: { createSamples?: boolean; reset?: boolean; fingerprintMode?: FingerprintMode }
) => {
  return await window.electron.ipcRenderer.invoke('library-setup:init', dirPath, options)
}

export const useLibrarySetupWizard = (flashArea: Ref<string>, sharedHotkeyScope?: string) => {
  const runtime = useRuntimeStore()
  const step = ref<LibrarySetupStep>('choice')
  const folderPathVal = ref('')
  const dbName = ref(DEFAULT_DB_NAME)
  const fingerprintMode = ref<FingerprintMode | ''>('')
  const windowsHideExt = ref(false)
  const submitting = ref(false)
  let disposed = false
  const sep = computed(() => (runtime.setting.platform === 'win32' ? '\\' : '/'))
  const targetDir = computed(() =>
    folderPathVal.value && dbName.value.trim()
      ? folderPathVal.value.replace(/[\\/]+$/, '') + sep.value + dbName.value.trim()
      : ''
  )
  const manifestDisplayName = computed(() => '.frkbdb')
  const fingerprintModeModel = computed<string>({
    get: () => fingerprintMode.value,
    set: (value) => {
      fingerprintMode.value = value === 'file' ? 'file' : value === 'pcm' ? 'pcm' : ''
    }
  })
  const normalizeFingerprintMode = (
    value: unknown,
    fallback: FingerprintMode = 'pcm'
  ): FingerprintMode => (value === 'file' ? 'file' : value === 'pcm' ? 'pcm' : fallback)

  let flashTimer: ReturnType<typeof setInterval> | null = null
  const clearFlashTimer = () => {
    if (flashTimer !== null) {
      clearInterval(flashTimer)
      flashTimer = null
    }
  }
  const flashBorder = (flashAreaName: string) => {
    clearFlashTimer()
    flashArea.value = flashAreaName
    let count = 0
    flashTimer = setInterval(() => {
      count++
      if (count >= 3) {
        clearFlashTimer()
        flashArea.value = ''
      }
    }, 500)
  }

  const handleInsideExistingLibrary = async (root: string) => {
    const key = await choice({
      title: t('common.warning'),
      content: [t('database.parentIsInsideDb'), t('database.dirHasDatabaseOptions')],
      options: [
        { key: 'enter', label: t('database.enterExisting') },
        { key: 'reset', label: t('database.resetRebuild'), destructive: true },
        { key: 'cancel', label: t('common.cancel') }
      ],
      innerHeight: 220,
      innerWidth: 520
    })
    if (key === 'enter') {
      await initLibrary(root, { createSamples: false })
      return true
    }
    if (key === 'reset') {
      await initLibrary(root, { createSamples: true, reset: true })
      return true
    }
    return false
  }

  const runSetupAction = async (action: () => Promise<void>) => {
    if (submitting.value) return
    submitting.value = true
    try {
      await action()
    } catch (error) {
      if (!disposed) {
        await confirm({
          title: t('common.error'),
          content: [
            t('database.setupActionFailed'),
            ...(error instanceof Error ? [error.message] : [])
          ],
          confirmShow: false
        })
      }
    } finally {
      submitting.value = false
    }
  }

  const chooseDir = async () => {
    const folderPath = await window.electron.ipcRenderer.invoke(
      'select-folder',
      false,
      folderPathVal.value.trim() || undefined
    )
    if (!Array.isArray(folderPath) || typeof folderPath[0] !== 'string' || !folderPath[0]) return
    const selected = folderPath[0]
    const root = await window.electron.ipcRenderer.invoke('find-db-root-upwards', selected)
    if (root) {
      await handleInsideExistingLibrary(root)
      return
    }
    folderPathVal.value = selected
  }

  const chooseExistingDb = async () => {
    const result: unknown = await window.electron.ipcRenderer.invoke(
      'select-existing-database-file'
    )
    if (!result) return
    if (isRecord(result) && result.error === 'incompatible') {
      await confirm({
        title: t('common.error'),
        content: [
          t('database.incompatibleManifest', {
            minVersion: readTrimmedString(result, 'minAppVersion') || '-',
            currentVersion: readTrimmedString(result, 'appVersion') || '-'
          })
        ],
        confirmShow: false
      })
      return
    }
    if (result === 'error') {
      await confirm({
        title: t('common.error'),
        content: [t('database.invalidManifestFile')],
        confirmShow: false
      })
      return
    }
    const rootDir = isRecord(result) ? readTrimmedString(result, 'rootDir') : ''
    if (!rootDir) return

    await initLibrary(rootDir, { createSamples: false })
  }

  const create = async () => {
    if (folderPathVal.value.length === 0) {
      if (!flashArea.value) flashBorder('folderPathVal')
      step.value = 'create-path'
      return
    }
    if (dbName.value.trim().length === 0) {
      if (!flashArea.value) flashBorder('dbName')
      step.value = 'create-path'
      return
    }
    if (!fingerprintMode.value) {
      if (!flashArea.value) flashBorder('fingerprintMode')
      step.value = 'create-fingerprint'
      return
    }

    const dirForCreate = targetDir.value
    if (!dirForCreate) return
    const root = await window.electron.ipcRenderer.invoke(
      'find-db-root-upwards',
      folderPathVal.value
    )
    if (root) {
      await handleInsideExistingLibrary(root)
      return
    }

    const probe = await window.electron.ipcRenderer.invoke('probe-database-dir', dirForCreate)
    if (probe.hasManifest) {
      const key = await choice({
        title: t('common.warning'),
        content: [t('database.dirHasDatabase'), t('database.dirHasDatabaseOptions')],
        options: [
          { key: 'enter', label: t('database.enterExisting') },
          { key: 'reset', label: t('database.resetRebuild'), destructive: true },
          { key: 'cancel', label: t('common.cancel') }
        ],
        innerHeight: 220,
        innerWidth: 520
      })
      if (key === 'enter') {
        await initLibrary(dirForCreate, { createSamples: false })
        return
      }
      if (key === 'reset') {
        await initLibrary(dirForCreate, { createSamples: true, reset: true })
        return
      }
      return
    }

    await initLibrary(dirForCreate, {
      createSamples: !probe.isLegacy,
      fingerprintMode: normalizeFingerprintMode(
        fingerprintMode.value,
        probe.isLegacy ? 'file' : 'pcm'
      )
    })
  }

  const clickChooseDir = () => runSetupAction(chooseDir)
  const clickChooseExistingDb = () => runSetupAction(chooseExistingDb)
  const submitCreate = () => runSetupAction(create)

  const goCreate = () => {
    if (submitting.value) return
    step.value = 'create-path'
  }
  const goExisting = () => {
    if (submitting.value) return
    step.value = 'existing'
  }
  const goBack = () => {
    if (submitting.value) return
    if (step.value === 'create-fingerprint') {
      step.value = 'create-path'
      return
    }
    step.value = 'choice'
  }
  const goNextFromPath = () => {
    if (submitting.value) return
    if (folderPathVal.value.length === 0) {
      if (!flashArea.value) flashBorder('folderPathVal')
      return
    }
    if (dbName.value.trim().length === 0) {
      if (!flashArea.value) flashBorder('dbName')
      return
    }
    step.value = 'create-fingerprint'
  }

  const cancelOrExit = async () => {
    if (submitting.value) return
    if (step.value !== 'choice') {
      goBack()
      return
    }
    if (runtime.librarySetupMode === 'reselect') {
      await runSetupAction(async () => {
        const result: unknown = await window.electron.ipcRenderer.invoke('library-setup:cancel')
        if (isRecord(result) && result.ok === true && isRecord(result.state)) {
          applyLibrarySetupState(result.state)
        }
      })
      return
    }
    window.electron.ipcRenderer.send('toggle-close')
  }

  const showErrorHint = async (hint: LibrarySetupErrorHint) => {
    if (hint.kind === 'schema-too-new') {
      await confirm({
        title: t('common.error'),
        content: [
          hint.databaseUrl,
          t('database.schemaTooNew'),
          t('database.schemaVersion', {
            databaseVersion: hint.databaseVersion,
            maximumSupportedVersion: hint.maximumSupportedVersion
          }),
          t('database.updateRequired')
        ],
        confirmShow: false
      })
      return
    }
    await confirm({
      title: t('common.error'),
      content: [hint.databaseUrl, t('database.cannotRead'), t('database.possibleDamage')],
      confirmShow: false
    })
  }

  const handleShowErrorHint = async (_event: unknown, payload: unknown) => {
    if (disposed) return
    const hint: LibrarySetupErrorHint =
      typeof payload === 'string'
        ? { kind: 'cannot-read', databaseUrl: payload }
        : (payload as LibrarySetupErrorHint)
    await showErrorHint(hint)
    if (disposed) return
    await window.electron.ipcRenderer.invoke('library-setup:clearErrorHint')
    if (!disposed) runtime.librarySetupErrorHint = null
  }

  const ownsHotkeyScope = !sharedHotkeyScope
  const hotkeyScope = sharedHotkeyScope || uuidV4()
  const isLibrarySetupHotkeyForeground = () => {
    if (!runtime.librarySetupActive) return false
    const heap = runtime.hotkeysScopesHeap
    const top = heap.length > 0 ? heap[heap.length - 1] : hotkeyScope
    return top === hotkeyScope
  }
  const handleConfirmHotkey = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      !isLibrarySetupHotkeyForeground() ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.repeat
    )
      return
    if (step.value === 'create-fingerprint') {
      event.preventDefault()
      void submitCreate()
    }
  }
  const handleEscapeHotkey = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      !isLibrarySetupHotkeyForeground() ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.repeat
    )
      return
    event.preventDefault()
    void cancelOrExit()
  }

  onMounted(async () => {
    hotkeys('E,Enter', hotkeyScope, handleConfirmHotkey)
    if (ownsHotkeyScope) {
      hotkeys('Esc', hotkeyScope, handleEscapeHotkey)
      utils.setHotkeysScpoe(hotkeyScope)
    }
    window.electron.ipcRenderer.on('databaseInitWindow-showErrorHint', handleShowErrorHint)
    try {
      const hidden = await window.electron.ipcRenderer.invoke('get-windows-hide-ext')
      if (!disposed) windowsHideExt.value = !!hidden
    } catch {}
    if (disposed) return
    try {
      const parentDir = await window.electron.ipcRenderer.invoke('get-default-database-parent-dir')
      if (!disposed && typeof parentDir === 'string' && parentDir.trim() && !folderPathVal.value) {
        folderPathVal.value = parentDir.trim()
      }
    } catch {}
    if (disposed) return
    const pendingHint = runtime.librarySetupErrorHint
    if (pendingHint) {
      await showErrorHint(pendingHint)
      if (disposed) return
      await window.electron.ipcRenderer.invoke('library-setup:clearErrorHint')
      if (!disposed) runtime.librarySetupErrorHint = null
    }
  })

  onUnmounted(() => {
    disposed = true
    clearFlashTimer()
    window.electron.ipcRenderer.removeListener(
      'databaseInitWindow-showErrorHint',
      handleShowErrorHint
    )
    hotkeys.unbind('E,Enter', hotkeyScope, handleConfirmHotkey)
    if (ownsHotkeyScope) {
      hotkeys.unbind('Esc', hotkeyScope, handleEscapeHotkey)
      utils.delHotkeysScope(hotkeyScope)
    }
  })

  return {
    step,
    folderPathVal,
    dbName,
    targetDir,
    fingerprintModeModel,
    manifestDisplayName,
    submitting,
    clickChooseDir,
    clickChooseExistingDb,
    submitCreate,
    goCreate,
    goExisting,
    goBack,
    goNextFromPath,
    cancelOrExit
  }
}
