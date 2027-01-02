import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { UsbInspectionProgress } from '@shared/pioneerUsbSync'
import type {
  UsbImportBank,
  UsbImportInput,
  UsbImportPreview,
  UsbImportScope
} from '@shared/usbImport'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { clearRekordboxSourceCachesByKind } from '@renderer/utils/rekordboxLibraryCache'
import { t } from '@renderer/utils/translate'
import emitter from '@renderer/utils/mitt'
import type { PioneerRemovableDriveInfo } from '../../../../../../main/services/pioneerDeviceLibrary/types'
import {
  availableScopes,
  parsePlaylistPath,
  playlistKey,
  playlistOptions,
  tr,
  type UsbImportSource
} from './usbImportOptions'

export function useUsbImport(source: UsbImportSource) {
  const ipc = window.electron.ipcRenderer
  const drives = shallowRef<PioneerRemovableDriveInfo[]>([])
  const rootPath = ref('')
  // A volume can disappear and a different disk can reuse the same drive letter
  // while the user is still choosing a playlist.
  const identities = new Map<string, string>()
  const drive = computed(() => drives.value.find((d) => d.path === rootPath.value))
  const scope = ref<UsbImportScope>('both')
  const wholePlaylist = source.sourcePlaylistName !== undefined
  const suggestion = parsePlaylistPath(source.sourcePlaylistName ?? '')
  const target = ref('all')
  const custom = ref('')
  const autoLoad = ref(true)
  const bank = shallowRef<UsbImportBank>()
  const bankSources = shallowRef<UsbImportPreview['audio']>([])
  const preview = shallowRef<UsbImportPreview>()
  // Keep the last catalog visible while the target changes, but discard its write token.
  const catalog = shallowRef<Pick<UsbImportPreview, 'playlists' | 'state'>>()
  const progress = shallowRef<UsbInspectionProgress>({ stage: 'saving' })
  const reading = ref(false)
  const saving = ref(false)
  const saved = ref(false)
  const error = ref('')
  const state = computed(
    () =>
      catalog.value?.state ??
      drive.value?.syncState ??
      (drive.value?.isPioneerImportCandidate ? 'empty' : 'protected')
  )
  const scopes = computed(() =>
    availableScopes(state.value, drive.value?.pioneer.libraryTypes ?? [])
  )
  const options = computed(() =>
    playlistOptions(catalog.value?.playlists ?? [], scope.value, target.value)
  )
  let stopped = false
  let writeId = ''
  const stopProgress = ipc.on(
    'pioneer-device-library:inspect-sync-progress',
    (_: unknown, id: string, update: UsbInspectionProgress) => {
      if (id && id === writeId) progress.value = update
    }
  )
  onBeforeUnmount(() => {
    stopped = true
    stopProgress()
  })

  function invalidate() {
    preview.value = undefined
    error.value = ''
  }
  function updateBank(next: UsbImportBank | undefined) {
    if (busy.value) return
    bank.value = next
    invalidate()
  }
  function updateAutoLoad(checked: boolean) {
    if (busy.value) return
    autoLoad.value = checked
    invalidate()
  }
  const busy = computed(() => reading.value || saving.value || saved.value || stopped)
  async function read(task: () => Promise<void>) {
    if (busy.value) return
    invalidate()
    reading.value = true
    try {
      await task()
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      reading.value = false
    }
  }

  async function inspect() {
    if (stopped || !drive.value) return
    if (!scopes.value.length)
      throw new Error(drive.value.syncDetail || t('pioneerUsb.state.' + state.value))
    const input: UsbImportInput = {
      rootPath: rootPath.value,
      filePaths: [...source.filePaths],
      scope: scope.value
    }
    if (!autoLoad.value) input.hotCueAutoLoad = false
    if (bank.value) {
      const name = bank.value.name.trim()
      if (!name || !bank.value.slots.length) throw new Error(tr('invalidBank'))
      input.hotCueBank = { name, slots: bank.value.slots.map((row) => ({ ...row })) }
    }
    if (target.value === 'custom') {
      const parts = parsePlaylistPath(custom.value)
      if (!parts) throw new Error(tr('invalidPath'))
      input.playlistPath = parts
    } else if (target.value !== 'all') {
      const item = catalog.value?.playlists.find((p) => playlistKey(p) === target.value)
      if (item) {
        input.libraryType = item.libraryType
        input.playlistId = item.id
      } else if (!catalog.value && source.playlistId !== undefined && source.libraryType) {
        input.libraryType = source.libraryType
        input.playlistId = source.playlistId
      } else {
        throw new Error(tr('missingPlaylist'))
      }
    }
    if (wholePlaylist && target.value !== 'all') input.preservePlaylistOrder = true
    const result: UsbImportPreview = await ipc.invoke(
      'pioneer-device-library:import-preview',
      input
    )
    if (stopped) return
    if (result.deviceIdentity) {
      const known = identities.get(rootPath.value)
      if (known && known !== result.deviceIdentity) {
        drives.value = []
        catalog.value = undefined
        throw new Error(tr('replaced'))
      }
      identities.set(rootPath.value, result.deviceIdentity)
    }
    if (result.scope !== scope.value || result.state !== state.value) throw new Error(tr('changed'))
    catalog.value = { playlists: result.playlists, state: result.state }
    bankSources.value = result.audio.filter((a) => a.filePath && a.hotCueSlots?.length)
    preview.value = result
  }

  function selectDrive(path: string) {
    bank.value = undefined
    bankSources.value = []
    autoLoad.value = true
    rootPath.value = drives.value.find((d) => sameRendererFilePath(d.path, path))?.path ?? path
    catalog.value = undefined
    custom.value = suggestion?.length === 1 ? suggestion[0] : ''
    const initial = sameRendererFilePath(path, source.rootPath) ? source : undefined
    target.value =
      initial?.playlistId !== undefined && initial.libraryType
        ? initial.libraryType + ':' + initial.playlistId
        : wholePlaylist
          ? 'custom'
          : 'all'
    scope.value =
      initial?.libraryType && scopes.value.includes(initial.libraryType)
        ? initial.libraryType
        : (scopes.value[0] ?? 'both')
  }
  function load() {
    return read(async () => {
      const result: PioneerRemovableDriveInfo[] = await ipc.invoke(
        'pioneer-device-library:list-removable-drives',
        { forceRefresh: true }
      )
      drives.value = result.filter((d) => d.isPioneerDeviceLibrary || d.isPioneerImportCandidate)
      const path = source.rootPath ?? (drives.value.length === 1 ? drives.value[0].path : '')
      selectDrive(path)
      if (path && !drive.value) throw new Error(tr('disconnected'))
      if (source.libraryType && !drive.value?.pioneer.libraryTypes.includes(source.libraryType)) {
        drives.value = []
        throw new Error(tr('changed'))
      }
      await inspect()
    })
  }
  function changeDrive(path: string) {
    return read(async () => {
      selectDrive(path)
      await inspect()
    })
  }
  function changeScope(next: UsbImportScope) {
    if (!scopes.value.includes(next) || scope.value === next || busy.value) return
    scope.value = next
    if (target.value === 'custom') return invalidate()
    if (target.value !== 'all' && !options.value.some((o) => o.value === target.value)) {
      // Never silently redirect a selected playlist into All Tracks.
      target.value = ''
      return invalidate()
    }
    return read(inspect)
  }
  function changeTarget(key: string) {
    if (busy.value) return
    target.value = key
    if (key === 'custom') return invalidate()
    return read(inspect)
  }
  async function save() {
    const current = preview.value
    if (busy.value || !current) return
    saving.value = true
    writeId = crypto.randomUUID()
    const root = rootPath.value
    try {
      if (source.verifySource && !(await source.verifySource()))
        throw new Error(tr('sourceChanged'))
      if (stopped) return
      await ipc.invoke('pioneer-device-library:import-apply', current.token, writeId)
      saved.value = true
    } catch (err) {
      preview.value = undefined
      error.value = err instanceof Error ? err.message : String(err)
      return
    } finally {
      writeId = ''
      saving.value = false
    }
    try {
      clearRekordboxSourceCachesByKind('usb')
      emitter.emit('pioneerUsb/imported', { rootPath: root })
      emitter.emit('pioneerUsb/changed', { rootPath: root })
    } catch {
      error.value = t('pioneerUsb.refreshFailed')
    }
  }

  onMounted(load)
  return {
    drives,
    drive,
    rootPath,
    state,
    scope,
    scopes,
    target,
    custom,
    autoLoad,
    bank,
    bankSources,
    updateBank,
    updateAutoLoad,
    options,
    preview,
    progress,
    reading,
    saving,
    saved,
    error,
    busy,
    load,
    changeDrive,
    changeScope,
    changeTarget,
    invalidate,
    inspect: () => read(inspect),
    save
  }
}
