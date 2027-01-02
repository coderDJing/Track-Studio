import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, onMounted, onUnmounted, reactive } from 'vue'
import {
  buildRekordboxSourceCacheKey,
  clearRekordboxSourceCache,
  clearRekordboxSourceCachesByKind,
  getCachedRekordboxSourceTree,
  setCachedRekordboxSourceTree
} from '@renderer/utils/rekordboxLibraryCache'
import { useRekordboxSourceIcons } from './useRekordboxSourceIcons'
import { useExternalDjSourceIcons } from './useExternalDjSourceIcons'
import { isRepairableRekordboxRuntimeError } from './rekordboxRuntimeDownload'
import {
  applyOptionalComponentDownloadState,
  resetOptionalComponentDownloadsForTests,
  useOptionalComponentDownloads
} from '@renderer/composables/useOptionalComponentDownloads'
import type { PioneerDriveIcon } from './useRekordboxSourceIcons'

const { invoke, confirm, menu, openUsbImport, onEvent } = vi.hoisted(() => ({
  invoke: vi.fn(),
  confirm: vi.fn(),
  menu: vi.fn(),
  onEvent: vi.fn(),
  openUsbImport: vi.fn()
}))
vi.mock('@renderer/utils/openUsbImport', () => ({ openUsbImport }))
vi.mock('vue', async (original) => ({
  ...(await original<typeof import('vue')>()),
  onMounted: vi.fn(),
  onUnmounted: vi.fn()
}))
vi.mock('@renderer/components/confirmDialog', () => ({ default: confirm }))
vi.mock('@renderer/components/rightClickMenu', () => ({ default: menu }))
vi.mock('@renderer/utils/translate', () => ({
  t: (key: string, values?: { version?: string }) =>
    values?.version ? `${key} ${values.version}` : key
}))
vi.mock('@renderer/utils/mitt', () => ({ default: { emit: vi.fn(), on: onEvent, off: vi.fn() } }))
vi.mock('@renderer/utils/similarTracksActions', () => ({
  collectRekordboxSimilarTracksSeeds: vi.fn(),
  openBatchSimilarTracksDialogForSeeds: vi.fn()
}))
vi.mock('@renderer/utils/fingerprintActions', () => ({ analyzeFingerprintsForPaths: vi.fn() }))
vi.mock('@renderer/composables/rekordboxDesktop/useImportCuratedArtists', () => ({
  importCuratedArtistsFromPioneerSource: vi.fn()
}))

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const cacheKey = (icon: PioneerDriveIcon) =>
  buildRekordboxSourceCacheKey({
    sourceKind: 'usb',
    sourceKey: icon.key,
    rootPath: icon.path,
    libraryType: icon.libraryType
  })

const scopes: ReturnType<typeof effectScope>[] = []
const fixture = async () => {
  type Options = Parameters<typeof useRekordboxSourceIcons>[0]
  const runtime = reactive({
    libraryAreaSelected: 'PioneerDeviceLibrary',
    isProgressing: false,
    pioneerDeviceLibrary: {
      selectedSourceKey: '',
      selectedSourceRootPath: '',
      selectedSourceKind: '',
      selectedLibraryType: '',
      selectedPlaylistId: 0,
      treeNodes: []
    },
    songsArea: { songListUUID: '' },
    songsAreaPanels: { splitEnabled: false, panes: { single: {}, left: {}, right: {} } },
    externalDjLibrary: {}
  }) as unknown as Options['runtime']
  const activated = vi.fn()
  const scope = effectScope()
  scopes.push(scope)
  const state = scope.run(() =>
    useRekordboxSourceIcons({
      runtime,
      usbDriveIconAsset: 'usb.svg',
      rekordboxDesktopIconAsset: 'desktop.svg',
      updateSelectedIcon: vi.fn(),
      waitForUiIdle: vi.fn().mockResolvedValue(undefined),
      emitLibrarySelectedChange: vi.fn(),
      onLibraryActivated: activated
    })
  )!
  await state.refreshRekordboxSourceIcons({ force: true })
  const [device, one, other] = state.pioneerDriveIcons.value
  // 纯 RKB 运行时用例不提供 USB 列表，fixture 必须允许空列表。
  for (const icon of state.pioneerDriveIcons.value) {
    setCachedRekordboxSourceTree(cacheKey(icon), [])
  }
  const select = (icon: PioneerDriveIcon) =>
    Object.assign(runtime.pioneerDeviceLibrary, {
      selectedSourceKey: icon.key,
      selectedSourceRootPath: icon.path,
      selectedSourceKind: 'usb',
      selectedLibraryType: icon.libraryType,
      selectedPlaylistId: 42,
      treeNodes: [{ id: 42, name: 'Playlist', isFolder: false }]
    })
  const eject = (icon: PioneerDriveIcon) =>
    state.handlePioneerDriveContextmenu({ preventDefault: vi.fn() } as unknown as MouseEvent, icon)
  return { state, runtime, device, one, other, select, eject, activated }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('navigator', { platform: 'Win32' })
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  menu.mockResolvedValue({ menuName: 'library.ejectUsbDrive' })
  confirm.mockResolvedValue('confirm')
  invoke.mockImplementation(async (channel: string) => {
    if (channel === 'rekordbox-desktop-library:probe') return { available: false }
    if (channel === 'pioneer-device-library:list-removable-drives')
      return [
        {
          id: 'E:',
          path: 'E:/',
          isPioneerDeviceLibrary: true,
          supportedLibraryTypes: ['deviceLibrary', 'oneLibrary']
        },
        {
          id: 'F:',
          path: 'F:/',
          isPioneerDeviceLibrary: true,
          supportedLibraryTypes: ['deviceLibrary']
        }
      ]
    throw new Error(`Unexpected IPC: ${channel}`)
  })
})

afterEach(() => {
  scopes.splice(0).forEach((scope) => scope.stop())
  clearRekordboxSourceCachesByKind('usb')
  resetOptionalComponentDownloadsForTests()
  vi.unstubAllGlobals()
})

it('opens the Engine library separately on both mixed and Engine-only drives', async () => {
  invoke.mockImplementation(async (channel: string) => {
    if (channel === 'pioneer-device-library:list-removable-drives')
      return [
        {
          id: 'E:',
          path: 'E:/',
          volumeName: 'Both',
          isPioneerDeviceLibrary: true,
          supportedLibraryTypes: ['deviceLibrary'],
          engineLibraryUuid: 'both'
        },
        {
          id: 'F:',
          path: 'F:/',
          volumeName: 'Denon',
          isPioneerDeviceLibrary: false,
          engineLibraryUuid: 'denon'
        }
      ]
    if (channel === 'rekordbox-desktop-library:probe') return { available: false }
    if (channel === 'pioneer-device-library:load-tree') return { treeNodes: [] }
    throw new Error(channel)
  })
  const { state, runtime } = await fixture()
  expect(state.pioneerDriveGroups.value.map((g) => g.icons.map((i) => i.libraryType))).toEqual([
    ['deviceLibrary', 'engineLibrary'],
    ['engineLibrary']
  ])
  const engine = state.pioneerDriveIcons.value[2]
  const [rekordbox, mixedEngine] = state.pioneerDriveGroups.value[0].icons
  expect(rekordbox.tooltip).toContain('rekordbox')
  expect(mixedEngine.src).toBe(engine.src)
  expect(mixedEngine.src).not.toBe(rekordbox.src)
  expect(engine.tooltip).toBe('Denon · Engine DJ')
  clearRekordboxSourceCache(cacheKey(engine))
  await state.clickPioneerDriveIcon(engine)
  expect(invoke).toHaveBeenCalledWith(
    'pioneer-device-library:load-tree',
    'F:/',
    'engineLibrary',
    'denon'
  )
  expect(runtime.pioneerDeviceLibrary.selectedLibraryType).toBe('engineLibrary')
})

it('explains legacy USB libraries without switching panes or exposing library actions', async () => {
  invoke.mockImplementation(async (channel: string) => {
    if (channel === 'rekordbox-desktop-library:probe') return { available: false }
    if (channel === 'pioneer-device-library:list-removable-drives')
      return [
        {
          path: 'E:/',
          legacyEngineVersion: '1.18.0',
          isPioneerDeviceLibrary: true,
          supportedLibraryTypes: ['deviceLibrary']
        },
        { path: 'F:/', legacyEngineVersion: '1.9.1' }
      ]
    throw new Error(channel)
  })
  const { state, runtime, activated, select, device, one: legacy, other } = await fixture()
  expect(device.legacyEngineVersion).toBeUndefined()
  expect(device.tooltip).toContain('rekordbox')
  expect(legacy.tooltip).toContain('1.18.0')
  expect(other.tooltip).toContain('1.9.1')
  select(device)
  invoke.mockClear()
  await state.clickPioneerDriveIcon(legacy)
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      content: ['library.engineDjDatabaseVersion 1.18.0', 'library.enginePrimeLegacyHint']
    })
  )
  expect(runtime.pioneerDeviceLibrary.selectedSourceKey).toBe(device.key)
  expect(activated).not.toHaveBeenCalled()
  menu.mockResolvedValueOnce('cancel')
  await state.handlePioneerDriveContextmenu(
    { preventDefault: vi.fn() } as unknown as MouseEvent,
    other
  )
  expect(menu.mock.lastCall?.[0].menuArr.flat()).toEqual([{ menuName: 'library.ejectUsbDrive' }])
  expect(invoke).not.toHaveBeenCalled()
})

it('keeps desktop legacy detection informational until migration', async () => {
  const { state, runtime, activated } = await fixture()
  const scope = effectScope()
  scopes.push(scope)
  const external = scope.run(() =>
    useExternalDjSourceIcons({
      runtime,
      engineDjIconAsset: 'engine.svg',
      seratoIconAsset: 'serato.svg',
      traktorIconAsset: 'traktor.svg',
      updateSelectedIcon: vi.fn(),
      emitLibrarySelectedChange: vi.fn(),
      onLibraryActivated: activated
    })
  )!
  invoke.mockClear()
  invoke.mockResolvedValueOnce([
    {
      kind: 'engineDj',
      sourceKey: 'engineDj',
      available: false,
      sourcePath: '',
      legacyEngineVersion: '1.13.1'
    }
  ])
  await external.refreshSourceIcons()
  const item = external.sourceIcons.value[0]
  expect(item.tooltip).toContain('1.13.1')
  await external.clickSourceIcon(item, { interactive: false })
  expect(confirm).not.toHaveBeenCalled()
  await external.clickSourceIcon(item)
  await state.handleDesktopLibraryContextmenu(
    { preventDefault: vi.fn() } as unknown as MouseEvent,
    item
  )
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(activated).not.toHaveBeenCalled()
  expect(menu).not.toHaveBeenCalled()
  expect(invoke).toHaveBeenCalledExactlyOnceWith('external-library:probe')
  invoke.mockResolvedValueOnce([
    {
      kind: 'engineDj',
      sourceKey: 'engineDj:new',
      available: true,
      sourcePath: 'E:/Engine Library/Database2/m.db'
    }
  ])
  await external.refreshSourceIcons()
  expect(external.sourceIcons.value).toHaveLength(1)
  expect(external.sourceIcons.value[0].legacyEngineVersion).toBeUndefined()
  expect(external.sourceIcons.value[0].key).toBe('engineDj:new')
})

describe('rekordbox desktop runtime download entry', () => {
  const probeChannel = 'rekordbox-desktop-library:probe'
  const downloadChannel = 'optional-component:download'

  it('only treats missing or damaged runtime errors as repairable', () => {
    expect(isRepairableRekordboxRuntimeError('PYTHON_RUNTIME_MISSING')).toBe(true)
    expect(isRepairableRekordboxRuntimeError('PYREKORDBOX_UNAVAILABLE')).toBe(true)
    // 桥脚本随 app 发布，不在下载包内，下载无法修复。
    expect(isRepairableRekordboxRuntimeError('BRIDGE_SCRIPT_MISSING')).toBe(false)
    expect(isRepairableRekordboxRuntimeError('UNSUPPORTED_PLATFORM')).toBe(false)
    expect(isRepairableRekordboxRuntimeError(undefined)).toBe(false)
  })

  it('hides the component entry when the main process found no local rekordbox installation or library', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === probeChannel) return { available: false, errorCode: 'REKORDBOX_NOT_FOUND' }
      if (channel === 'pioneer-device-library:list-removable-drives') return []
      throw new Error(`Unexpected IPC: ${channel}`)
    })

    const { state } = await fixture()

    expect(state.desktopRuntimeMissing.value).toBe(false)
    expect(state.desktopLibraryIcon.value).toBeNull()
    expect(confirm).not.toHaveBeenCalled()
    expect(invoke.mock.calls.some(([channel]) => channel === downloadChannel)).toBe(false)
  })

  it('removes a previously visible download entry when local rekordbox evidence disappears', async () => {
    let errorCode = 'PYTHON_RUNTIME_MISSING'
    invoke.mockImplementation(async (channel: string) => {
      if (channel === probeChannel) return { available: false, errorCode }
      if (channel === 'pioneer-device-library:list-removable-drives') return []
      throw new Error(`Unexpected IPC: ${channel}`)
    })

    const { state } = await fixture()
    expect(state.desktopRuntimeMissing.value).toBe(true)
    errorCode = 'REKORDBOX_NOT_FOUND'
    await state.refreshRekordboxSourceIcons({ force: true })
    expect(state.desktopRuntimeMissing.value).toBe(false)
    expect(invoke.mock.calls.some(([channel]) => channel === downloadChannel)).toBe(false)
  })

  it('shows the repair entry for a damaged component without downloading', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === probeChannel)
        return { available: false, errorCode: 'PYREKORDBOX_UNAVAILABLE' }
      if (channel === 'pioneer-device-library:list-removable-drives') return []
      throw new Error(`Unexpected IPC: ${channel}`)
    })

    const { state } = await fixture()

    expect(state.desktopRuntimeMissing.value).toBe(true)
    expect(invoke.mock.calls.some(([channel]) => channel === downloadChannel)).toBe(false)
  })

  it('shows the missing entry without downloading during startup probe', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === probeChannel) return { available: false, errorCode: 'PYTHON_RUNTIME_MISSING' }
      if (channel === 'pioneer-device-library:list-removable-drives') return []
      throw new Error(`Unexpected IPC: ${channel}`)
    })

    const { state } = await fixture()

    expect(state.desktopRuntimeMissing.value).toBe(true)
    expect(invoke.mock.calls.some(([channel]) => channel === downloadChannel)).toBe(false)
  })

  it('downloads only after confirmation, then re-probes and restores the icon', async () => {
    let probeCount = 0
    invoke.mockImplementation(async (channel: string) => {
      if (channel === probeChannel) {
        probeCount += 1
        return probeCount === 1
          ? { available: false, errorCode: 'PYTHON_RUNTIME_MISSING' }
          : { available: true, sourceRootPath: 'D:/Pioneer', sourceKey: 'rekordbox-desktop' }
      }
      if (channel === downloadChannel) return { ok: true }
      if (channel === 'optional-component:states') return []
      if (channel === 'pioneer-device-library:list-removable-drives') return []
      throw new Error(`Unexpected IPC: ${channel}`)
    })

    const { state } = await fixture()
    expect(state.desktopRuntimeMissing.value).toBe(true)

    const downloaded = await state.downloadDesktopRuntime()

    expect(downloaded).toBe(true)
    expect(confirm).toHaveBeenCalledOnce()
    expect(invoke).toHaveBeenCalledWith(downloadChannel, 'rekordbox-desktop-runtime')
    expect(state.desktopRuntimeMissing.value).toBe(false)
    expect(state.desktopLibraryIcon.value?.rootPath).toBe('D:/Pioneer')
  })

  it('does not download when the user cancels the confirmation', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === probeChannel) return { available: false, errorCode: 'PYTHON_RUNTIME_MISSING' }
      if (channel === 'pioneer-device-library:list-removable-drives') return []
      throw new Error(`Unexpected IPC: ${channel}`)
    })
    confirm.mockResolvedValue('cancel')

    const { state, runtime } = await fixture()
    const downloaded = await state.downloadDesktopRuntime()

    expect(downloaded).toBe(false)
    expect(invoke.mock.calls.some(([channel]) => channel === downloadChannel)).toBe(false)
    expect(runtime.pioneerDeviceLibrary.selectedSourceKind).toBe('')
    expect(state.desktopRuntimeMissing.value).toBe(true)
  })

  it('keeps the entry and reports failure so the user can retry', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === probeChannel) return { available: false, errorCode: 'PYTHON_RUNTIME_MISSING' }
      if (channel === downloadChannel) return { ok: false, error: 'network down' }
      if (channel === 'pioneer-device-library:list-removable-drives') return []
      throw new Error(`Unexpected IPC: ${channel}`)
    })

    const { state } = await fixture()
    expect(await state.downloadDesktopRuntime()).toBe(false)
    expect(state.desktopRuntimeMissing.value).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(2)

    invoke.mockImplementation(async (channel: string) => {
      if (channel === probeChannel) {
        return { available: true, sourceRootPath: 'D:/Pioneer', sourceKey: 'rekordbox-desktop' }
      }
      if (channel === downloadChannel) return { ok: true }
      if (channel === 'optional-component:states') return []
      if (channel === 'pioneer-device-library:list-removable-drives') return []
      throw new Error(`Unexpected IPC: ${channel}`)
    })
    expect(await state.downloadDesktopRuntime()).toBe(true)
    expect(invoke.mock.calls.filter(([channel]) => channel === downloadChannel)).toHaveLength(2)
  })

  it('refreshes the source immediately when the generic overlay retries to ready', async () => {
    let downloadAttempts = 0
    let runtimeReady = false
    let probeCalls = 0
    invoke.mockImplementation(async (channel: string) => {
      if (channel === probeChannel) {
        probeCalls += 1
        return runtimeReady
          ? { available: true, sourceRootPath: 'D:/Pioneer', sourceKey: 'rekordbox-desktop' }
          : { available: false, errorCode: 'PYTHON_RUNTIME_MISSING' }
      }
      if (channel === downloadChannel) {
        downloadAttempts += 1
        if (downloadAttempts === 1) return { ok: false, error: 'manifest 500' }
        runtimeReady = true
        return { ok: true }
      }
      if (channel === 'optional-component:states') {
        return runtimeReady
          ? [
              {
                id: 'rekordbox-desktop-runtime',
                status: 'ready',
                percent: 100,
                downloadedBytes: 1,
                totalBytes: 1,
                error: '',
                updatedAt: Date.now() + 1000
              }
            ]
          : []
      }
      if (channel === 'pioneer-device-library:list-removable-drives') return []
      throw new Error(`Unexpected IPC: ${channel}`)
    })

    const { state, runtime } = await fixture()
    expect(await state.downloadDesktopRuntime()).toBe(false)
    expect(state.desktopRuntimeMissing.value).toBe(true)
    const probesBeforeRetry = probeCalls

    const { retry } = useOptionalComponentDownloads()
    await retry('rekordbox-desktop-runtime')

    await vi.waitFor(() => expect(state.desktopLibraryIcon.value?.rootPath).toBe('D:/Pioneer'))
    expect(state.desktopRuntimeMissing.value).toBe(false)
    expect(probeCalls).toBeGreaterThan(probesBeforeRetry)
    expect(downloadAttempts).toBe(2)
    // 刷新只更新来源图标，不改变当前列表/选择。
    expect(runtime.pioneerDeviceLibrary.selectedSourceKind).toBe('')
  })

  it('does not refresh for ready states of other components', async () => {
    let probeCalls = 0
    invoke.mockImplementation(async (channel: string) => {
      if (channel === probeChannel) {
        probeCalls += 1
        return { available: false, errorCode: 'PYTHON_RUNTIME_MISSING' }
      }
      if (channel === 'pioneer-device-library:list-removable-drives') return []
      throw new Error(`Unexpected IPC: ${channel}`)
    })

    await fixture()
    const probesBefore = probeCalls
    applyOptionalComponentDownloadState({
      id: 'stem-model-htdemucs',
      status: 'ready',
      percent: 100,
      downloadedBytes: 1,
      totalBytes: 1,
      error: '',
      updatedAt: Date.now() + 1000
    } satisfies Parameters<typeof applyOptionalComponentDownloadState>[0])
    await nextTick()

    expect(probeCalls).toBe(probesBefore)
  })
})

describe('ejecting a USB with both library formats', () => {
  it.each(['deviceLibrary', 'oneLibrary'] as const)(
    'removes both icons and caches together before refresh when ejecting %s',
    async (libraryType) => {
      const { state, runtime, device, one, other, select, eject } = await fixture()
      // The other library on the same physical USB is currently open.
      select(libraryType === 'deviceLibrary' ? one : device)
      const refresh = deferred<unknown[]>()
      const refreshing = deferred<void>()
      invoke.mockImplementation((channel: string) => {
        if (channel === 'pioneer-device-library:eject-drive') {
          expect(runtime.pioneerDeviceLibrary.selectedSourceKey).toBe('')
          return Promise.resolve({ success: true, path: 'E:/' })
        }
        if (channel === 'pioneer-device-library:list-removable-drives') {
          refreshing.resolve()
          return refresh.promise
        }
        throw new Error(`Unexpected IPC: ${channel}`)
      })
      const task = eject(libraryType === 'deviceLibrary' ? device : one)
      await refreshing.promise
      expect(state.pioneerDriveIcons.value.map((icon) => icon.key)).toEqual([other.key])
      expect(getCachedRekordboxSourceTree(cacheKey(device))).toBeNull()
      expect(getCachedRekordboxSourceTree(cacheKey(one))).toBeNull()
      expect(getCachedRekordboxSourceTree(cacheKey(other))).not.toBeNull()
      refresh.resolve([
        {
          id: 'F:',
          path: 'F:/',
          isPioneerDeviceLibrary: true,
          supportedLibraryTypes: ['deviceLibrary']
        }
      ])
      await task
      expect(runtime.libraryAreaSelected).toBe('FilterLibrary')
    }
  )

  it.each(['failure', 'exception'])(
    'blocks both icons during eject and restores the sibling selection on %s',
    async (outcome) => {
      const { state, runtime, device, one, select, eject } = await fixture()
      select(one)
      const pending = deferred<{ success: boolean }>()
      invoke.mockImplementation(() =>
        pending.promise.then((result) => {
          if (outcome === 'exception') throw new Error('busy')
          return result
        })
      )
      const task = eject(device)
      await vi.waitFor(() =>
        expect(invoke).toHaveBeenCalledWith('pioneer-device-library:eject-drive', device.path)
      )
      expect(state.isEjectingPioneerDriveIcon(device)).toBe(true)
      expect(state.isEjectingPioneerDriveIcon({ ...one, path: 'e:\\' })).toBe(true)
      await state.clickPioneerDriveIcon(one)
      await eject(one)
      expect(
        invoke.mock.calls.filter(([channel]) => channel === 'pioneer-device-library:eject-drive')
      ).toHaveLength(1)
      expect(runtime.pioneerDeviceLibrary.selectedSourceKey).toBe('')
      pending.resolve({ success: false })
      await task
      expect(state.pioneerDriveIcons.value).toHaveLength(3)
      expect(runtime.pioneerDeviceLibrary.selectedSourceKey).toBe(one.key)
      expect(runtime.pioneerDeviceLibrary.selectedPlaylistId).toBe(42)
      expect(state.isEjectingPioneerDriveIcon(one)).toBe(false)
      expect(confirm).toHaveBeenCalledOnce()
    }
  )
})

describe('sidebar after USB import', () => {
  const treeChannel = 'pioneer-device-library:load-tree'
  const setup = async () => {
    const result = await fixture()
    window.addEventListener = vi.fn()
    window.removeEventListener = vi.fn()
    vi.mocked(onMounted).mock.calls[0][0]()
    await result.state.refreshRekordboxSourceIcons({ force: true })
    const imported = onEvent.mock.calls.find(
      ([name]) => name === 'pioneerUsb/imported'
    )![1] as (event: { rootPath: string }) => Promise<void>
    const standard = invoke.getMockImplementation()!
    const read = vi
      .fn()
      .mockResolvedValue({ treeNodes: [{ id: 17, name: 'First', isFolder: false }] })
    invoke.mockImplementation((channel, ...args) =>
      channel === treeChannel ? read(...args) : standard(channel, ...args)
    )
    clearRekordboxSourceCachesByKind('usb')
    return { ...result, imported, read }
  }
  afterEach(() => {
    vi.mocked(onUnmounted).mock.calls[0]?.[0]()
  })

  it('refreshes a pending USB title after reorder in place without reopening panes', async () => {
    let syncState = 'pending'
    const list = vi.fn(async () => [
      {
        path: 'E:/',
        isPioneerDeviceLibrary: true,
        supportedLibraryTypes: ['oneLibrary'],
        syncState
      }
    ])
    invoke.mockImplementation(async (channel: string) =>
      channel === 'pioneer-device-library:list-removable-drives' ? list() : { available: false }
    )
    const { runtime, device, select, activated, read } = await setup()
    select(device)
    const current = runtime.pioneerDeviceLibrary
    current.selectedSourceName = device.tooltip
    expect(current.selectedSourceName).toContain('pending')
    const { left, right } = runtime.songsAreaPanels.panes
    runtime.songsAreaPanels.splitEnabled = true
    left.djPlaylist = { browser: { ...current }, externalKind: null }
    right.djPlaylist = {
      browser: { ...current, selectedSourceKey: 'unrelated', selectedSourceName: 'Other' },
      externalKind: null
    }
    const changed = onEvent.mock.calls.find(([name]) => name === 'pioneerUsb/changed')![1]
    const tree = current.treeNodes
    list.mockClear()
    await changed({ rootPath: 'E:/' })
    await changed({ rootPath: 'F:/', originToken: 'elsewhere' })
    expect(list).not.toHaveBeenCalled()
    syncState = 'unified'
    const event = { rootPath: 'E:/', originToken: 'playlist-edit' }
    await Promise.all([changed(event), changed(event)])
    await changed(event)
    expect(list).toHaveBeenCalledOnce()
    expect(current.selectedSourceName).not.toContain('pending')
    expect(left.djPlaylist.browser.selectedSourceName).toBe(current.selectedSourceName)
    expect(right.djPlaylist.browser.selectedSourceName).toBe('Other')
    expect(current.treeNodes).toBe(tree)
    expect(current.selectedPlaylistId).toBe(42)
    expect(read).not.toHaveBeenCalled()
    expect(activated).not.toHaveBeenCalled()
  })

  it.each(['device', 'one'] as const)(
    'populates an empty %s tree without opening a playlist',
    async (key) => {
      const test = await setup()
      const { runtime, activated, imported, read, select } = test
      const icon = test[key]
      select(icon)
      const library = runtime.pioneerDeviceLibrary
      library.treeNodes = []
      library.selectedPlaylistId = 0
      runtime.songsArea.songListUUID = 'local-song-list'
      await imported({ rootPath: 'e:\\' })
      expect(read).toHaveBeenCalledExactlyOnceWith('E:/', icon.libraryType, undefined)
      expect(library.treeNodes.map((node) => node.name)).toEqual(['First'])
      expect(getCachedRekordboxSourceTree(cacheKey(icon))?.treeNodes[0].id).toBe(17)
      expect(library.selectedPlaylistId).toBe(0)
      expect(runtime.songsArea.songListUUID).toBe('local-song-list')
      expect(activated).not.toHaveBeenCalled()
    }
  )

  it('skips a different drive and leaves open split panes to their existing change listener', async () => {
    const { runtime, device, select, imported, read } = await setup()
    select(device)
    await imported({ rootPath: 'F:/' })
    const panels = runtime.songsAreaPanels
    panels.splitEnabled = true
    panels.panes.right.djPlaylist = {
      browser: { ...runtime.pioneerDeviceLibrary },
      externalKind: null
    }
    await imported({ rootPath: 'E:/' })
    expect(read).not.toHaveBeenCalled()
    expect(runtime.pioneerDeviceLibrary.selectedPlaylistId).toBe(42)
  })

  it('keeps the selected playlist and reads the same identified unified device only once', async () => {
    const { runtime, state, select, imported, read } = await setup()
    const drive = {
      path: 'E:/',
      frkbUsbUuid: 'unified-source',
      frkbUsbIdPersisted: true,
      supportedLibraryTypes: ['oneLibrary'],
      isPioneerDeviceLibrary: true,
      syncState: 'unified'
    }
    invoke.mockResolvedValueOnce([drive])
    await state.refreshRekordboxSourceIcons({ force: true })
    const icon = state.pioneerDriveIcons.value[0]
    select(icon)
    const library = runtime.pioneerDeviceLibrary
    library.usbUuid = icon.usbUuid
    const oldTree = library.treeNodes
    read.mockResolvedValue({ treeNodes: [...oldTree, { id: 17, name: 'First', isFolder: false }] })
    invoke.mockResolvedValueOnce([drive]).mockResolvedValueOnce([drive])
    await Promise.all([imported({ rootPath: 'E:/' }), imported({ rootPath: 'E:/' })])
    expect(read).toHaveBeenCalledExactlyOnceWith('E:/', 'oneLibrary', 'unified-source')
    expect(library.selectedPlaylistId).toBe(42)
    expect(library.treeNodes.map((node) => node.id)).toEqual([42, 17])
  })

  it('never clears the visible tree while loading or applies a late result to another drive', async () => {
    const { runtime, select, one, other, imported, read } = await setup()
    select(one)
    const library = runtime.pioneerDeviceLibrary
    const previous = library.treeNodes
    const pending = deferred<{ treeNodes: { id: number; name: string }[] }>()
    read.mockReturnValueOnce(pending.promise)
    const task = imported({ rootPath: 'E:/' })
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
    expect(library.treeNodes).toBe(previous)
    expect(library.selectedPlaylistId).toBe(42)
    select(other)
    pending.resolve({ treeNodes: [{ id: 17, name: 'First' }] })
    await task
    expect(library.selectedSourceKey).toBe(other.key)
    expect(library.treeNodes[0].id).toBe(42)
  })
})

describe('rekordbox USB menu', () => {
  it('offers setup only for confirmed candidates, without browsing or selecting the drive', async () => {
    invoke.mockImplementation(async (channel: string) =>
      channel === 'pioneer-device-library:list-removable-drives'
        ? [
            { path: 'E:/', volumeName: 'Ready', isPioneerImportCandidate: true },
            { path: 'F:/', isPioneerDeviceLibrary: false },
            { path: 'G:/', isPioneerDeviceLibrary: false, isPioneerImportCandidate: false }
          ]
        : { available: false }
    )
    const { state, runtime, activated } = await fixture()
    const groups = state.pioneerDriveGroups.value
    expect(groups).toHaveLength(1)
    const [plain] = groups[0].icons
    expect(plain.libraryType).toBe('blank')
    expect(plain.tooltip).toContain('Ready · E:/ · pioneerUsb.newDrive')
    expect(state.pioneerDriveIcons.value).toHaveLength(0)
    invoke.mockClear()
    await state.clickPioneerDriveIcon(plain)
    expect(openUsbImport).toHaveBeenCalledExactlyOnceWith({ rootPath: 'E:/' })
    expect(runtime.pioneerDeviceLibrary.selectedSourceKey).toBe('')
    expect(activated).not.toHaveBeenCalled()
    expect(invoke).not.toHaveBeenCalled()
    menu.mockResolvedValue('cancel')
    await state.handlePioneerDriveContextmenu(
      { preventDefault: vi.fn() } as unknown as MouseEvent,
      plain
    )
    expect(menu.mock.lastCall?.[0].menuArr.flat()).toEqual([
      { menuName: 'tracks.importTracks', labelKey: 'pioneerUsb.newDrive' },
      { menuName: 'library.ejectUsbDrive' }
    ])
  })

  it('passes an explicit target from both the menu and a song drop, blocking conflicts', async () => {
    const { state, runtime, device, one } = await fixture()
    expect([device.badge, one.badge]).toEqual(['DL', 'One'])
    menu.mockResolvedValue({ menuName: 'tracks.importTracks' })
    await state.handlePioneerDriveContextmenu(
      { preventDefault: vi.fn() } as unknown as MouseEvent,
      device
    )
    expect(openUsbImport).toHaveBeenCalledWith({ rootPath: 'E:/', libraryType: 'deviceLibrary' })
    runtime.songDragActive = true
    runtime.draggingSongFilePaths = ['C:/Music/Mix.mp3']
    const event = { dataTransfer: { dropEffect: 'none' } } as DragEvent
    state.dragOverUsbDrive(event, one)
    expect(state.usbDropKey.value).toBe(one.key)
    await state.dropOnUsbDrive(event, one)
    expect(state.usbDropKey.value).toBe('')
    expect(openUsbImport).toHaveBeenLastCalledWith({
      rootPath: 'E:/',
      libraryType: 'oneLibrary',
      filePaths: ['C:/Music/Mix.mp3']
    })
    for (const syncState of ['protected', 'repair', 'conflict', 'interrupted'] as const) {
      const blocked = { ...one, syncState }
      state.dragOverUsbDrive(event, blocked)
      expect(event.dataTransfer?.dropEffect).toBe('none')
      await state.dropOnUsbDrive(event, blocked)
    }
    expect(openUsbImport).toHaveBeenCalledTimes(2)
  })

  it('keeps one icon on unified drives and identifies pending synchronization and conflicts', async () => {
    invoke.mockImplementation(async (channel: string) =>
      channel === 'pioneer-device-library:list-removable-drives'
        ? ['unified', 'pending', 'conflict'].map((syncState, index) => ({
            path: String.fromCharCode(69 + index) + ':/',
            isPioneerDeviceLibrary: true,
            supportedLibraryTypes: ['oneLibrary'],
            syncState
          }))
        : { available: false }
    )
    const { state } = await fixture()
    expect(
      state.pioneerDriveGroups.value.map((group) => group.icons.map((icon) => icon.badge))
    ).toEqual([[undefined], ['↻'], ['!']])
  })

  it.each([
    [undefined, 'action.merge'],
    ['separate', 'action.merge'],
    ['single', 'action.complete'],
    ['pending', 'action.sync'],
    ['conflict', 'resolveTitle'],
    ['unified', 'manage'],
    ['protected', 'action.merge'],
    ['repair', 'action.repair'],
    ['interrupted', 'recoveryTitle']
  ] as const)('labels the command for %s', async (syncState, label) => {
    const { state, device, one } = await fixture()
    menu.mockResolvedValue('cancel')
    for (const drive of [device, one]) {
      await state.handlePioneerDriveContextmenu(
        { preventDefault: vi.fn() } as unknown as MouseEvent,
        { ...drive, syncState }
      )
      expect(menu.mock.lastCall?.[0].menuArr[0][0]).toMatchObject({
        menuName: 'pioneerUsb.manage',
        labelKey: 'pioneerUsb.' + label
      })
      expect(menu.mock.lastCall?.[0].menuArr.flat()).toContainEqual(
        expect.objectContaining({ menuName: 'usbCleanup.title' })
      )
    }
  })

  it('keeps rekordbox actions out of the Engine DJ menu', async () => {
    const { state, device } = await fixture()
    menu.mockResolvedValue('cancel')
    await state.handlePioneerDriveContextmenu(
      { preventDefault: vi.fn() } as unknown as MouseEvent,
      {
        ...device,
        libraryType: 'engineLibrary'
      }
    )
    expect(menu.mock.lastCall?.[0].menuArr.flat()).not.toContainEqual(
      expect.objectContaining({ menuName: 'pioneerUsb.manage' })
    )
    expect(menu.mock.lastCall?.[0].menuArr.flat()).not.toContainEqual(
      expect.objectContaining({ menuName: 'usbCleanup.title' })
    )
    expect(menu.mock.lastCall?.[0].menuArr.flat()).not.toContainEqual(
      expect.objectContaining({ menuName: 'tracks.importTracks' })
    )
  })
})

describe('sibling library activation callbacks', () => {
  it.each(['deviceLibrary', 'oneLibrary', 'engineLibrary'] as const)(
    'keeps the open pane intact when returning to a cached %s playlist',
    async (libraryType) => {
      const { state, runtime, device, select } = await fixture()
      const icon = { ...device, libraryType, key: `fixture:${libraryType}` }
      select(icon)
      setCachedRekordboxSourceTree(cacheKey(icon), runtime.pioneerDeviceLibrary.treeNodes, {
        selectedPlaylistId: 42
      })
      const playlistKey = `usb:${icon.key}:42`
      runtime.songsArea.songListUUID = playlistKey
      runtime.libraryAreaSelected = 'FilterLibrary'
      await state.clickPioneerDriveIcon(icon)
      expect(runtime.pioneerDeviceLibrary.selectedPlaylistId).toBe(42)
      expect(runtime.songsArea.songListUUID).toBe(playlistKey)
    }
  )
  it('activates valid USB navigation but ignores an invalid destination', async () => {
    const { state, device, activated } = await fixture()
    await state.clickPioneerDriveIcon({ ...device, path: '' })
    expect(activated).not.toHaveBeenCalled()
    await state.clickPioneerDriveIcon(device)
    expect(activated).toHaveBeenCalledTimes(1)
  })
  it('activates an already selected cached desktop source without resetting its playlist', async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === 'rekordbox-desktop-library:probe')
        return { available: true, sourceRootPath: 'D:/Pioneer', sourceKey: 'desktop' }
      if (channel === 'rekordbox-desktop-library:source-revision') return { revision: 'same' }
      if (channel === 'pioneer-device-library:list-removable-drives') return []
      throw new Error(`Unexpected IPC: ${channel}`)
    })
    const { state, runtime, activated } = await fixture(),
      icon = state.desktopLibraryIcon.value!
    const key = buildRekordboxSourceCacheKey({
      sourceKind: 'desktop',
      sourceKey: icon.key,
      rootPath: icon.rootPath,
      libraryType: 'masterDb'
    })
    setCachedRekordboxSourceTree(key, [], { revision: 'same' })
    Object.assign(runtime.pioneerDeviceLibrary, {
      selectedSourceKind: 'desktop',
      selectedSourceKey: icon.key,
      selectedPlaylistId: 42
    })
    runtime.songsArea.songListUUID = 'kept-playlist'
    await state.clickDesktopLibraryIcon()
    expect(activated).toHaveBeenCalledTimes(1)
    expect(runtime.songsArea.songListUUID).toBe('kept-playlist')
    expect(runtime.pioneerDeviceLibrary.selectedPlaylistId).toBe(42)
  })
})
