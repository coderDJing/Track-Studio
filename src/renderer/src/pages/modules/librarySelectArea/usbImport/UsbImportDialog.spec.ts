// @vitest-environment ./tests/vueClientEnvironment.ts
// pnpm exec vitest run src/renderer/src/pages/modules/librarySelectArea/usbImport
import { afterEach, expect, it, vi } from 'vitest'
import { h, markRaw, ref } from 'vue'
import { HostNode, renderer, nodes, text, flush } from '../../../../../../../tests/vueHost'
import type { UsbImportInput, UsbImportPreview } from '@shared/usbImport'
import {
  availableScopes,
  importIssues,
  parsePlaylistPath,
  playlistOptions,
  type UsbImportSource
} from './usbImportOptions'
import UsbImportDialog from './UsbImportDialog.vue'

markRaw(HostNode.prototype)
const { emit, clear } = vi.hoisted(() => ({ emit: vi.fn(), clear: vi.fn() }))
vi.mock('@renderer/utils/mitt', () => ({ default: { emit } }))
vi.mock('@renderer/utils/rekordboxLibraryCache', () => ({
  clearRekordboxSourceCachesByKind: clear
}))
vi.mock('@renderer/i18n', () => ({ i18n: { global: { locale: { value: 'en-US' } } } }))
vi.mock('@renderer/utils/translate', () => ({
  t: (key: string, values?: Record<string, unknown>) =>
    key + (values ? ' ' + Object.values(values).join(' ') : '')
}))
vi.mock('@renderer/composables/useDialogTransition', () => ({
  useDialogTransition: () => ({
    dialogVisible: ref(true),
    closing: ref(false),
    closeWithAnimation: (fn: () => void) => fn()
  })
}))
vi.mock('@renderer/composables/useDialogFocus', () => ({
  useScopedDialogFocus: () => ({
    titleId: 'import',
    keepTabInDialog: vi.fn(),
    handleEscape: vi.fn()
  })
}))
vi.mock('@renderer/composables/useConfirmDialogPresence', () => ({
  useConfirmDialogPresence: vi.fn()
}))
vi.mock('@renderer/components/bubbleBoxTrigger.vue', () => ({ default: 'span' }))
vi.mock('../PioneerUsbSyncProgress.vue', () => ({ default: 'div' }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const playlists: UsbImportPreview['playlists'] = [
  { libraryType: 'deviceLibrary', id: 8, path: ['Cafe\u0301', 'Night'] },
  { libraryType: 'oneLibrary', id: 12, path: ['Café', 'Night'] },
  { libraryType: 'oneLibrary', id: 8, path: ['Home', 'Night'] }
]
const drive: UsbImportPreview['drive'] = {
  fileSystem: 'FAT32',
  libraries: ['oneLibrary'],
  trackCount: 2,
  playlistCount: 1,
  maxPlaylistSize: 1,
  maxFolderDepth: 1
}

it('pairs full paths across independent ID spaces and preserves anchored IDs and ambiguities', () => {
  expect(playlistOptions(playlists, 'both', 'oneLibrary:12')).toEqual([
    { value: 'oneLibrary:12', label: 'Café / Night' },
    { value: 'oneLibrary:8', label: 'Home / Night · OneLibrary' }
  ])
  const extra = { ...playlists[1], id: 9 }
  expect(playlistOptions([...playlists, extra], 'both', 'all')).toHaveLength(4)
  expect(parsePlaylistPath(' Shows / Friday ')).toEqual(['Shows', 'Friday'])
  expect(parsePlaylistPath('Shows//Friday')).toBeUndefined()
  expect(parsePlaylistPath('../Friday')).toBeUndefined()
})

it('derives scope from management state, not the single icon in unified mode', () => {
  for (const state of ['pending', 'unified', 'empty'] as const)
    expect(availableScopes(state, ['oneLibrary'])).toEqual(['both'])
  expect(availableScopes('single', ['oneLibrary'])).toEqual(['oneLibrary', 'both'])
  for (const state of ['conflict', 'repair', 'protected', 'interrupted'] as const)
    expect(availableScopes(state, ['oneLibrary'])).toEqual([])
})

it('checks only the proposed write scope and aggregates track warnings per player', () => {
  const facts = {
    codec: 'flac',
    container: 'flac',
    extension: 'flac',
    channels: 2,
    bitDepth: 16,
    sampleRate: 48000,
    hotCueSlots: [9]
  }
  const choices = [{ id: 'CDJ-3000', firmware: '' }]
  const messages = importIssues({ drive, audio: [facts, facts] }, choices, 'en').join('\n')
  expect(messages).toContain('usbImport.missingLibrary Device Library')
  expect(messages).toContain('usbImport.trackCount 2')
  expect(messages).toContain('Hot Cue')
  expect(
    importIssues(
      { drive: { ...drive, libraries: ['deviceLibrary', 'oneLibrary'] }, audio: [] },
      choices,
      'en'
    )
  ).toEqual([])
})

const mount = async (
  theme: string,
  source: UsbImportSource,
  state: UsbImportPreview['state'] = 'separate',
  apply = async () => {}
) => {
  const unsubscribe = vi.fn()
  const previews: UsbImportInput[] = []
  const disk = { identity: 'original' }
  const invoke = vi.fn(async (name: string, value: unknown) => {
    if (name === 'pioneer-device-library:list-removable-drives')
      return [
        { isPioneerImportCandidate: false, isPioneerDeviceLibrary: false, path: 'Z:/' },
        {
          path: 'X:/',
          volumeName: 'DJ',
          syncState: state === 'empty' ? undefined : state,
          isPioneerDeviceLibrary: state !== 'empty',
          isPioneerImportCandidate: state === 'empty',
          pioneer: {
            libraryTypes: state === 'single' ? ['oneLibrary'] : ['deviceLibrary', 'oneLibrary']
          }
        }
      ]
    if (name === 'pioneer-device-library:import-preview') {
      const input = value as UsbImportInput
      previews.push(input)
      const playlistPath =
        input.playlistPath ??
        playlists.find(
          (item) => input.playlistId === item.id && input.libraryType === item.libraryType
        )?.path ??
        []
      return {
        token: 'token-' + previews.length,
        deviceIdentity: disk.identity,
        state,
        scope: input.scope ?? 'both',
        playlistPath,
        playlists,
        drive,
        audio: input.filePaths.map((filePath, i) => ({
          filePath,
          codec: 'mp3',
          extension: 'mp3',
          container: 'mp3',
          hotCueSlots: i ? [2, 7] : [0, 3]
        })),
        warnings: [
          'reuse',
          'unlinked',
          'relink',
          input.preservePlaylistOrder ? 'repeatedMembers' : 'duplicates'
        ],
        targets: [
          {
            libraryType: 'oneLibrary',
            created: input.playlistId === undefined,
            before: 0,
            after: 1,
            added: 1,
            updated: 0
          }
        ],
        newAudio: 1,
        reusedAudio: 0,
        bytes: 100,
        freeBytes: 100000
      } satisfies UsbImportPreview
    }
    if (name === 'pioneer-device-library:import-apply') return apply()
    throw new Error(name)
  })
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke, on: () => unsubscribe } } })
  const root = new HostNode('root')
  const app = renderer.createApp({
    render: () => h('section', { class: theme }, [h(UsbImportDialog, { source })])
  })
  app.directive('dialog-drag', {})
  app.mount(root)
  await flush()
  const find = (label: string) => nodes(root).find((n) => n.type === 'button' && text(n) === label)
  const press = (label: string) => {
    const onClick = find(label)?.props.onClick
    if (typeof onClick !== 'function') throw new Error('missing button ' + label)
    onClick()
  }
  function change(field: string, value: string) {
    const control = nodes(root).find((n) => n.props['aria-label'] === 'usbImport.' + field)
    if (!control) throw new Error('missing control ' + field)
    control.value = value
    if (control.type === 'input') control.dispatch('input')
    const check = control.props.type === 'checkbox'
    const handler = control.props[control.type === 'input' && !check ? 'onInput' : 'onChange']
    if (typeof handler === 'function')
      handler({ target: check ? { checked: value === 'on' } : control })
  }
  return { app, root, invoke, unsubscribe, previews, find, press, change, disk }
}

const source = {
  rootPath: 'X:\\',
  filePaths: ['C:/a.mp3'],
  playlistId: 12,
  libraryType: 'oneLibrary'
} as const

it.each(['theme-light', 'theme-dark'])(
  'keeps a whole playlist and its repeated tracks through destination changes in %s',
  async (theme) => {
    const filePaths = ['C:/a.mp3', 'C:/b.wav', 'C:/a.mp3']
    const d = await mount(theme, { filePaths, sourcePlaylistName: 'Friday' })
    try {
      expect(d.previews).toEqual([
        {
          rootPath: 'X:/',
          filePaths,
          scope: 'both',
          playlistPath: ['Friday'],
          preservePlaylistOrder: true
        }
      ])
      expect(text(d.root)).toContain('Friday')
      expect(text(d.root)).toContain('usbImport.notice.repeatedMembers')
      expect(text(d.root)).not.toContain('usbImport.appendPlaylist')
      d.change('playlist', 'deviceLibrary:8')
      await flush()
      expect(d.previews.at(-1)).toMatchObject({
        libraryType: 'deviceLibrary',
        playlistId: 8,
        preservePlaylistOrder: true
      })
      expect(text(d.root)).toContain('usbImport.appendPlaylist')
      d.change('playlist', 'all')
      await flush()
      expect(d.previews.at(-1)).toEqual({ rootPath: 'X:/', filePaths, scope: 'both' })
      expect(text(d.root)).toContain('usbImport.tracksOnly')
      d.change('playlist', 'custom')
      await flush()
      d.change('path', 'Gig / Friday')
      await flush()
      expect(d.find('usbImport.write')).toBeUndefined()
      d.press('usbImport.preview')
      await flush()
      expect(d.previews.at(-1)).toMatchObject({
        playlistPath: ['Gig', 'Friday'],
        preservePlaylistOrder: true
      })
      expect(emit).not.toHaveBeenCalled()
    } finally {
      d.app.unmount()
    }
  }
)

it('stops before apply when the source changes while the preview is open', async () => {
  const verifySource = vi.fn().mockResolvedValue(false)
  const apply = vi.fn()
  const d = await mount(
    'theme-light',
    {
      filePaths: ['C:/a.mp3'],
      sourcePlaylistName: 'Friday',
      verifySource
    },
    'unified',
    apply
  )
  try {
    expect(d.previews[0]).not.toHaveProperty('verifySource')
    d.press('usbImport.write')
    await flush()
    expect(verifySource).toHaveBeenCalledOnce()
    expect(apply).not.toHaveBeenCalled()
    expect(text(d.root)).toContain('usbImport.sourceChanged')
    expect(d.find('usbImport.write')).toBeUndefined()
  } finally {
    d.app.unmount()
  }
})

it('never interprets a source name as a folder hierarchy or an implicit all-tracks export', async () => {
  const d = await mount('theme-light', {
    filePaths: ['C:/a.mp3'],
    sourcePlaylistName: 'Funk / Soul'
  })
  try {
    expect(d.previews).toEqual([])
    expect(d.find('usbImport.write')).toBeUndefined()
    expect(text(d.root)).toContain('usbImport.invalidPath')
    d.change('path', 'Funk & Soul')
    await flush()
    d.press('usbImport.preview')
    await flush()
    expect(d.previews[0]?.playlistPath).toEqual(['Funk & Soul'])
  } finally {
    d.app.unmount()
  }
})

it.each(['theme-dark', 'theme-light'])(
  'maps two tracks to independent bank pads and invalidates stale previews in %s',
  async (theme) => {
    const d = await mount(
      theme,
      { rootPath: 'X:/', filePaths: ['C:/one.mp3', 'C:/two.mp3'] },
      'unified'
    )
    function click(label: string) {
      const control = nodes(d.root).find((n) => n.props['aria-label'] === label)
      const handler = control?.props.onClick
      if (typeof handler !== 'function') throw Error('missing ' + label)
      handler()
    }
    try {
      d.change('autoLoad', '')
      d.change('createBank', '')
      await flush()
      expect(d.find('usbImport.write')).toBeUndefined()
      d.press('usbImport.preview')
      await flush()
      expect(text(d.root)).toContain('usbImport.invalidBank')
      d.change('bankName', ' Main ')
      await flush()
      click('Hot Cue D')
      await flush()
      click('usbImport.bankPad H')
      await flush()
      d.change('sourceTrack', 'C:/two.mp3')
      await flush()
      click('Hot Cue C')
      await flush()
      d.press('usbImport.preview')
      await flush()
      expect(d.previews.at(-1)).toMatchObject({
        hotCueAutoLoad: false,
        hotCueBank: {
          name: 'Main',
          slots: [
            { slot: 0, filePath: 'C:/one.mp3', hotCueSlot: 3 },
            { slot: 7, filePath: 'C:/two.mp3', hotCueSlot: 2 }
          ]
        }
      })
      expect(text(d.root)).toContain('usbImport.bankSummary Main 2')
      d.press('usbImport.clearPad')
      await flush()
      expect(d.find('usbImport.write')).toBeUndefined()
      d.press('usbImport.preview')
      await flush()
      expect(d.previews.at(-1)?.hotCueBank?.slots).toHaveLength(1)
      d.change('createBank', '')
      await flush()
      d.press('usbImport.preview')
      await flush()
      expect(d.previews.at(-1)?.hotCueBank).toBeUndefined()
    } finally {
      d.app.unmount()
    }
  }
)

it.each(['theme-light', 'theme-dark'])(
  'previews the drop target and writes only the last token once in %s',
  async (theme) => {
    const dialog = await mount(theme, { ...source, filePaths: [...source.filePaths] })
    try {
      expect(dialog.previews).toEqual([{ ...source, rootPath: 'X:/', scope: 'oneLibrary' }])
      expect(text(dialog.root)).toContain('Café / Night')
      expect(text(dialog.root)).toContain('usbImport.notice.reuse')
      expect(text(dialog.root)).toContain('usbImport.notice.unlinked')
      expect(text(dialog.root)).toContain('usbImport.notice.relink')
      expect(text(dialog.root)).toContain('usbImport.notice.duplicates')
      dialog.press('usbImport.both')
      await flush()
      expect(dialog.previews.at(-1)).toMatchObject({
        scope: 'both',
        playlistId: 12,
        libraryType: 'oneLibrary'
      })
      dialog.press('usbImport.write')
      dialog.press('usbImport.write')
      await flush()
      const writes = dialog.invoke.mock.calls.filter(([name]) => name.endsWith('import-apply'))
      expect(writes).toEqual([
        ['pioneer-device-library:import-apply', 'token-2', expect.any(String)]
      ])
      expect(clear).toHaveBeenCalledWith('usb')
      expect(emit).toHaveBeenCalledWith('pioneerUsb/imported', { rootPath: 'X:/' })
      expect(emit).toHaveBeenCalledWith('pioneerUsb/changed', { rootPath: 'X:/' })
      expect(text(dialog.root)).toContain('usbImport.success')
    } finally {
      dialog.app.unmount()
      expect(dialog.unsubscribe).toHaveBeenCalledOnce()
    }
  }
)

it('requires fresh confirmation when the new path changes or apply fails', async () => {
  const dialog = await mount('theme-dark', { filePaths: ['C:/a.flac'] }, 'empty', async () => {
    throw new Error('USB changed')
  })
  try {
    expect(dialog.previews[0].scope).toBe('both')
    dialog.change('playlist', 'custom')
    await flush()
    expect(dialog.find('usbImport.write')).toBeUndefined()
    dialog.change('path', 'Shows / Night')
    await flush()
    dialog.press('usbImport.preview')
    await flush()
    expect(dialog.previews.at(-1)?.playlistPath).toEqual(['Shows', 'Night'])
    dialog.change('path', 'Shows / Day')
    await flush()
    expect(dialog.find('usbImport.write')).toBeUndefined()
    dialog.press('usbImport.preview')
    await flush()
    dialog.press('usbImport.write')
    await flush()
    expect(dialog.find('usbImport.write')).toBeUndefined()
    expect(text(dialog.root)).toContain('USB changed')
    expect(emit).not.toHaveBeenCalled()
  } finally {
    dialog.app.unmount()
  }
})

it('does not redirect a disconnected target to a different available drive', async () => {
  const dialog = await mount('theme-dark', { rootPath: 'Y:/', filePaths: ['C:/a.wav'] })
  try {
    expect(text(dialog.root)).toContain('usbImport.disconnected')
    expect(dialog.previews).toEqual([])
    expect(dialog.find('usbImport.write')).toBeUndefined()
  } finally {
    dialog.app.unmount()
  }
})

it('rejects a replacement at the same path even on a new preview', async () => {
  const dialog = await mount('theme-dark', { filePaths: ['C:/a.wav'] })
  try {
    dialog.disk.identity = 'replacement'
    dialog.press('Device Library')
    await flush()
    expect(text(dialog.root)).toContain('usbImport.replaced')
    expect(dialog.find('usbImport.write')).toBeUndefined()
    dialog.press('usbImport.refresh')
    await flush()
    expect(dialog.find('usbImport.write')).toBeUndefined()
    expect(emit).not.toHaveBeenCalled()
  } finally {
    dialog.app.unmount()
  }
})

it('preserves independent playlists when switching sides and never writes to the whole library by accident', async () => {
  const dialog = await mount('theme-light', { ...source, filePaths: [...source.filePaths] })
  try {
    dialog.press('Device Library')
    await flush()
    expect(dialog.previews).toHaveLength(1)
    expect(dialog.find('usbImport.write')).toBeUndefined()
    dialog.change('playlist', 'deviceLibrary:8')
    await flush()
    expect(dialog.previews.at(-1)).toMatchObject({
      scope: 'deviceLibrary',
      libraryType: 'deviceLibrary',
      playlistId: 8
    })
  } finally {
    dialog.app.unmount()
  }
})

it('keeps a single library independent until completion is explicitly selected', async () => {
  const dialog = await mount('theme-dark', { filePaths: ['C:/a.wav'] }, 'single')
  try {
    expect(dialog.previews[0].scope).toBe('oneLibrary')
    dialog.press('usbImport.complete')
    await flush()
    expect(dialog.previews[1].scope).toBe('both')
    expect(text(dialog.root)).toContain('usbImport.notice.complete')
  } finally {
    dialog.app.unmount()
  }
})

it('requires prior conflict resolution even with one visible device icon', async () => {
  const dialog = await mount('theme-dark', { filePaths: ['C:/a.wav'] }, 'conflict')
  try {
    expect(dialog.previews).toEqual([])
    expect(dialog.find('usbImport.write')).toBeUndefined()
    expect(text(dialog.root)).toContain('pioneerUsb.state.conflict')
  } finally {
    dialog.app.unmount()
  }
})
