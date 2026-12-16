import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { usePioneerSongContextMenu } from './usePioneerSongContextMenu'
import type { ISongInfo } from '../../../../../types/globals'

const { menu, openEditor, openSetDuration, resolveSelection } = vi.hoisted(() => ({
  menu: vi.fn(),
  openEditor: vi.fn(),
  openSetDuration: vi.fn(),
  resolveSelection: vi.fn()
}))
vi.mock('@renderer/components/rightClickMenu', () => ({ default: menu }))
vi.mock('@renderer/components/exportDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/components/setDurationDialog', () => ({ default: openSetDuration }))
vi.mock('@renderer/utils/fingerprintActions', () => ({ analyzeFingerprintsForPaths: vi.fn() }))
vi.mock('@renderer/utils/rekordboxDesktopPlaylist', () => ({
  openRekordboxDesktopPlaylistForSelectedTracks: vi.fn()
}))
vi.mock('@renderer/utils/externalLibraryPlaylist', () => ({
  openExternalLibraryPlaylistForSelectedTracks: vi.fn()
}))
vi.mock('@renderer/utils/musicSearch', () => ({
  createMusicSearchMenuItems: () => [],
  resolveMusicSearchMenuAction: () => null,
  getMusicSearchOpenFailedMessageKey: vi.fn(),
  openMusicSearch: vi.fn()
}))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/utils/djFrkbAnalysis', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@renderer/utils/djFrkbAnalysis')>()
  return {
    ...actual,
    startTrackReanalysisWithDjSources: vi.fn()
  }
})
vi.mock('@renderer/utils/djFrkbAnalysisWriteBack', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@renderer/utils/djFrkbAnalysisWriteBack')>()
  return {
    ...actual,
    writeFrkbAnalysisToUsb: vi.fn()
  }
})

const song = { filePath: 'D:\\Contents\\7.mp3', mixtapeItemId: 'usb:11:7' } as ISongInfo
const fixture = () => {
  const source = ref('usb::D::oneLibrary')
  const playlist = ref('usb:D:11')
  type Params = Parameters<typeof usePioneerSongContextMenu>[0]
  const actions = usePioneerSongContextMenu({
    runtime: {} as unknown as Params['runtime'],
    selectedRowKeys: ref([song.mixtapeItemId || '']),
    playlistMutationPending: ref(false),
    canRemoveTracksFromDesktopPlaylist: computed(() => false),
    canEditUsbPlaylist: computed(() => true),
    selectedSourceCacheKey: computed(() => source.value),
    currentPlaybackListKey: computed(() => playlist.value),
    removeUsbTracks: openEditor,
    deleteUsbTracks: openEditor,
    cancelPendingRepeatSingleClickDeselect: vi.fn(),
    resolveSelectedTracks: resolveSelection,
    resolveExistingOperationTracks: vi.fn(),
    showFileMissingHint: vi.fn(),
    openCopyTargetDialog: vi.fn(),
    removeTracksFromDesktopPlaylist: vi.fn()
  })
  return { source, playlist, ...actions }
}

beforeEach(() => {
  vi.resetAllMocks()
  resolveSelection.mockReturnValue([song])
})

describe('USB song context menu keeps its originating library and playlist', () => {
  it('calculates SET duration for a multi-track selection', async () => {
    const state = fixture()
    const secondSong = { filePath: 'D:\\Contents\\8.mp3', mixtapeItemId: 'usb:11:8' } as ISongInfo
    resolveSelection.mockReturnValue([song, secondSong])
    menu.mockResolvedValue({ menuName: 'playlist.calculateSetDuration' })

    await state.handleSongContextMenu({} as MouseEvent, song)

    expect(menu).toHaveBeenCalledWith(
      expect.objectContaining({
        menuArr: expect.arrayContaining([[{ menuName: 'playlist.calculateSetDuration' }]])
      })
    )
    expect(openSetDuration).toHaveBeenCalledExactlyOnceWith([song, secondSong])
  })

  it('deletes selected tracks using the existing delete menu', async () => {
    const state = fixture()
    menu.mockResolvedValue({ menuName: 'common.delete' })
    await state.handleSongContextMenu({} as MouseEvent, song)
    expect(openEditor).toHaveBeenCalledExactlyOnceWith([song])
  })

  it.each([
    ['usb', true],
    ['desktop', false],
    [undefined, true]
  ] as const)('reanalysis entry for externalSourceKind=%s is shown: %s', async (kind, shown) => {
    const state = fixture()
    resolveSelection.mockReturnValue([{ ...song, externalSourceKind: kind }])
    menu.mockResolvedValue('cancel')
    await state.handleSongContextMenu({} as MouseEvent, song)
    const names = (menu.mock.calls[0][0].menuArr as Array<Array<{ menuName: string }>>)
      .flat()
      .map((item) => item.menuName)
    expect(names.includes('tracks.clearTrackCache')).toBe(shown)
    expect(names.includes('tracks.lockAnalysis')).toBe(shown)
  })

  it('shows USB-native write-back and restore menu items for CDJ vs Denon USB tracks', async () => {
    const state = fixture()
    const pioneerSong: ISongInfo = {
      ...song,
      externalSourceKind: 'usb',
      key: 'Am',
      pioneerUsbSource: { rootPath: 'D:\\', libraryType: 'oneLibrary', trackId: 7 },
      frkbAnalysis: { fields: ['key'] }
    }
    resolveSelection.mockReturnValue([pioneerSong])
    menu.mockResolvedValue('cancel')
    await state.handleSongContextMenu({} as MouseEvent, pioneerSong)
    const pioneerItems = (
      menu.mock.calls[0][0].menuArr as Array<Array<{ menuName: string; labelKey?: string }>>
    ).flat()
    expect(
      pioneerItems.find((item) => item.menuName === 'tracks.writeFrkbAnalysisToDevice')?.labelKey
    ).toBe('tracks.writeFrkbToCdjUsb')
    expect(pioneerItems.some((item) => item.menuName === 'tracks.restoreUsbNativeAnalysis')).toBe(
      true
    )

    menu.mockClear()
    const engineSong: ISongInfo = {
      ...song,
      externalSourceKind: 'usb',
      energyScore: 82,
      pioneerUsbSource: { rootPath: 'E:\\', libraryType: 'engineLibrary', trackId: 9 },
      frkbAnalysis: { fields: ['energy'] }
    }
    resolveSelection.mockReturnValue([engineSong])
    menu.mockResolvedValue('cancel')
    await state.handleSongContextMenu({} as MouseEvent, engineSong)
    const engineItems = (
      menu.mock.calls[0][0].menuArr as Array<Array<{ menuName: string; labelKey?: string }>>
    ).flat()
    expect(
      engineItems.find((item) => item.menuName === 'tracks.writeFrkbAnalysisToDevice')?.labelKey
    ).toBe('tracks.writeFrkbToEngineUsb')
    expect(engineItems.some((item) => item.menuName === 'tracks.restoreUsbNativeAnalysis')).toBe(
      true
    )
  })

  it.each(['source', 'playlist'] as const)(
    'ignores a delayed menu result after switching %s',
    async (field) => {
      const state = fixture()
      menu.mockImplementation(async () => {
        state[field].value = field === 'source' ? 'usb::D::deviceLibrary' : 'usb:D:12'
        return { menuName: 'common.delete' }
      })
      await state.handleSongContextMenu({} as MouseEvent, song)
      expect(resolveSelection).toHaveBeenCalledExactlyOnceWith(song)
      expect(openEditor).not.toHaveBeenCalled()
    }
  )
})
