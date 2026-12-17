// Run: pnpm exec vitest run src/renderer/src/utils/trackAttributesEdit.spec.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IPioneerPlaylistTrack, ISongInfo } from 'src/types/globals'

const invoke = vi.fn()

vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))

import {
  applyTrackAttributesEdit,
  canEditSongTrackAttributes,
  createTrackAttributesContextMenuGroup,
  patchPioneerTrackWithAttributeUpdate,
  patchSongWithTrackAttributeUpdate,
  resolveTrackAttributeContextMenuPatch
} from './trackAttributesEdit'

const baseSong = (overrides: Partial<ISongInfo> = {}): ISongInfo =>
  ({
    filePath: '/Users/demo/Music/track.wav',
    fileName: 'track.wav',
    fileFormat: 'WAV',
    cover: null,
    title: 'Track',
    artist: 'Artist',
    album: undefined,
    duration: '04:00',
    genre: undefined,
    label: undefined,
    bitrate: 1411,
    container: 'WAV',
    ...overrides
  }) as ISongInfo

describe('trackAttributesEdit', () => {
  beforeEach(() => {
    invoke.mockReset()
    vi.stubGlobal('window', {
      electron: {
        ipcRenderer: {
          invoke,
          on: vi.fn(),
          removeListener: vi.fn()
        }
      }
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('allows editing only local tracks and Pioneer Rekordbox USB tracks', () => {
    expect(canEditSongTrackAttributes(baseSong())).toBe(true)
    expect(
      canEditSongTrackAttributes(
        baseSong({
          externalSourceKind: 'usb',
          pioneerUsbSource: { rootPath: '/Volumes/USB', libraryType: 'oneLibrary', trackId: 12 }
        })
      )
    ).toBe(true)
    expect(
      canEditSongTrackAttributes(
        baseSong({
          externalSourceKind: 'usb',
          pioneerUsbSource: { rootPath: '/Volumes/USB', libraryType: 'deviceLibrary', trackId: 8 }
        })
      )
    ).toBe(true)

    // Read-only sources
    expect(
      canEditSongTrackAttributes(
        baseSong({
          externalSourceKind: 'usb',
          pioneerUsbSource: { rootPath: '/Volumes/USB', libraryType: 'engineLibrary', trackId: 8 }
        })
      )
    ).toBe(false)
    expect(canEditSongTrackAttributes(baseSong({ externalSourceKind: 'desktop' }))).toBe(false)
    expect(canEditSongTrackAttributes(baseSong({ externalLibraryKind: 'traktor' }))).toBe(false)
    expect(canEditSongTrackAttributes(baseSong({ neteaseSongId: '123' }))).toBe(false)
    expect(
      canEditSongTrackAttributes(
        baseSong({
          icloudOrigin: { relativePath: 'a.wav', rootToken: 'tok', key: 'k' }
        })
      )
    ).toBe(false)
    expect(canEditSongTrackAttributes(baseSong({ recycleBinSourceType: 'FilterLibrary' }))).toBe(
      false
    )
    expect(canEditSongTrackAttributes(baseSong({ fileMissing: true }))).toBe(false)
  })

  it('preserves exact object references when track attribute updates do not change values', () => {
    const local = baseSong({ rating: 4, colorId: 2 })
    expect(
      patchSongWithTrackAttributeUpdate(local, {
        filePath: local.filePath,
        rating: 4,
        colorId: 2
      })
    ).toBe(local)

    const updated = patchSongWithTrackAttributeUpdate(local, {
      filePath: local.filePath,
      rating: 0,
      colorId: 5
    })
    expect(updated).not.toBe(local)
    expect(updated.rating).toBeUndefined()
    expect(updated.colorId).toBe(5)

    const usbTrack = {
      rowKey: 'usb:1:9',
      playlistId: 1,
      entryIndex: 1,
      trackId: 9,
      title: 'USB',
      filePath: '/Volumes/USB/Contents/a.wav',
      fileName: 'a.wav',
      fileFormat: 'WAV',
      duration: '03:00',
      rating: 3,
      colorId: 1,
      colorName: 'Warm Up'
    } as IPioneerPlaylistTrack

    expect(
      patchPioneerTrackWithAttributeUpdate(usbTrack, '/Volumes/USB', {
        filePath: usbTrack.filePath,
        rating: 3,
        usbScope: {
          source: { rootPath: '/Volumes/USB', libraryType: 'oneLibrary', trackId: 9 },
          libraries: ['deviceLibrary', 'oneLibrary']
        }
      })
    ).toBe(usbTrack)
  })

  it('dispatches local IPC, single-track USB edit, and multi-track USB batch write', async () => {
    invoke.mockResolvedValue({ ok: true, result: { libraries: ['deviceLibrary', 'oneLibrary'] } })

    const local1 = baseSong({ filePath: '/Users/demo/1.wav' })
    const local2 = baseSong({ filePath: '/Users/demo/2.wav' })
    expect(await applyTrackAttributesEdit([local1, local2], { rating: 5 })).toBe(true)
    expect(invoke).toHaveBeenCalledWith('song:set-track-attributes', {
      entries: [
        { filePath: '/Users/demo/1.wav', rating: 5 },
        { filePath: '/Users/demo/2.wav', rating: 5 }
      ]
    })

    invoke.mockClear()
    const usb1 = baseSong({
      filePath: '/Volumes/USB/1.wav',
      externalSourceKind: 'usb',
      pioneerUsbSource: { rootPath: '/Volumes/USB', libraryType: 'oneLibrary', trackId: 101 }
    })
    const usb2 = baseSong({
      filePath: '/Volumes/USB/2.wav',
      externalSourceKind: 'usb',
      pioneerUsbSource: { rootPath: '/Volumes/USB', libraryType: 'oneLibrary', trackId: 102 }
    })

    // Single USB track -> pioneer-device-library:edit-song
    invoke.mockResolvedValueOnce({
      ok: true,
      result: { filePath: usb1.filePath, colorId: 6 }
    })
    expect(await applyTrackAttributesEdit([usb1], { colorId: 6 })).toBe(true)
    expect(invoke).toHaveBeenCalledWith('pioneer-device-library:edit-song', {
      source: usb1.pioneerUsbSource,
      filePath: usb1.filePath,
      edit: { kind: 'set-track-attributes', colorId: 6 }
    })

    // Multi USB tracks -> pioneer-device-library:write batch set-track-attributes
    invoke.mockClear()
    invoke.mockResolvedValueOnce({
      ok: true,
      result: { libraries: ['deviceLibrary', 'oneLibrary'] }
    })
    expect(await applyTrackAttributesEdit([usb1, usb2], { rating: 4 })).toBe(true)
    expect(invoke).toHaveBeenCalledWith('pioneer-device-library:write', {
      rootPath: '/Volumes/USB',
      libraryType: 'oneLibrary',
      operation: {
        kind: 'set-track-attributes',
        updates: [
          { trackId: 101, rating: 4 },
          { trackId: 102, rating: 4 }
        ]
      }
    })
  })

  it('builds context menu items without trailing ellipsis and resolves rating/color patches', () => {
    const group = createTrackAttributesContextMenuGroup()
    expect(group).toHaveLength(2)
    for (const item of group) {
      expect(item.menuName.endsWith('...')).toBe(false)
      expect(item.menuName.endsWith('…')).toBe(false)
      expect(item.children?.length).toBeGreaterThan(0)
    }
    expect(resolveTrackAttributeContextMenuPatch('trackAttributes.setRating.5')).toEqual({
      rating: 5
    })
    expect(resolveTrackAttributeContextMenuPatch('trackAttributes.clearRating')).toEqual({
      rating: 0
    })
    expect(resolveTrackAttributeContextMenuPatch('trackAttributes.setColor.1')).toEqual({
      colorId: 1
    })
    expect(resolveTrackAttributeContextMenuPatch('trackAttributes.clearColor')).toEqual({
      colorId: 0
    })
    expect(resolveTrackAttributeContextMenuPatch('tracks.exportTracks')).toBeNull()
  })
})
