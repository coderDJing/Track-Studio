import { describe, expect, it } from 'vitest'
import { resolveSongTransfer, type SongTransferTarget } from './songTransferRules'

const curatedList: SongTransferTarget = {
  kind: 'songList',
  uuid: 'curated-1',
  title: 'House',
  libraryName: 'CuratedLibrary'
}
const setList: SongTransferTarget = { kind: 'setList', uuid: 'set-1', title: 'Friday Set' }
const mixtapeList: SongTransferTarget = { kind: 'mixtapeList', uuid: 'mix-1', title: 'Mix 01' }

describe('songTransferRules', () => {
  it('moves only between Filter/Curated and copies Set/Mixtape/Recording/DJ into song lists', () => {
    expect(resolveSongTransfer({ originKind: 'library' }, curatedList)).toEqual({
      ok: true,
      action: 'move'
    })
    expect(resolveSongTransfer({ originKind: 'recycle' }, curatedList)).toEqual({
      ok: true,
      action: 'restore'
    })
    for (const originKind of ['set', 'mixtape', 'recording', 'dj', 'neteaseDownloaded'] as const) {
      expect(resolveSongTransfer({ originKind }, curatedList)).toEqual({
        ok: true,
        action: 'copy'
      })
    }
    expect(resolveSongTransfer({ originKind: 'neteaseOnline' }, curatedList)).toEqual({
      ok: false,
      reasonKey: 'songCart.reason.needsDownload'
    })
    expect(resolveSongTransfer({ originKind: 'qq' }, curatedList)).toEqual({
      ok: true,
      action: 'qqImport'
    })
    expect(resolveSongTransfer({ originKind: 'icloud' }, curatedList)).toEqual({
      ok: true,
      action: 'icloudCopy'
    })
  })

  it('handles Set and Mixtape targets consistently across origins', () => {
    expect(resolveSongTransfer({ originKind: 'library' }, setList)).toEqual({
      ok: true,
      action: 'setReference'
    })
    expect(resolveSongTransfer({ originKind: 'set' }, setList)).toEqual({
      ok: true,
      action: 'setReference'
    })
    expect(resolveSongTransfer({ originKind: 'recording' }, setList)).toEqual({
      ok: true,
      action: 'setCustody'
    })
    expect(resolveSongTransfer({ originKind: 'dj' }, setList)).toEqual({
      ok: true,
      action: 'setCustody'
    })
    expect(resolveSongTransfer({ originKind: 'neteaseOnline' }, setList)).toEqual({
      ok: true,
      action: 'setNetease'
    })
    expect(resolveSongTransfer({ originKind: 'recycle' }, setList)).toEqual({
      ok: false,
      reasonKey: 'songCart.reason.restoreFirst'
    })
    expect(resolveSongTransfer({ originKind: 'icloud' }, setList)).toEqual({
      ok: false,
      reasonKey: 'songCart.reason.downloadToLibraryFirst'
    })

    expect(resolveSongTransfer({ originKind: 'set' }, mixtapeList)).toEqual({
      ok: true,
      action: 'mixtapeReference'
    })
    expect(resolveSongTransfer({ originKind: 'dj' }, mixtapeList)).toEqual({
      ok: true,
      action: 'mixtapeVault'
    })
    expect(resolveSongTransfer({ originKind: 'neteaseOnline' }, mixtapeList)).toEqual({
      ok: false,
      reasonKey: 'songCart.reason.needsDownload'
    })
  })

  it('turns existing-in-target drops into reorder or explains why reorder is unavailable', () => {
    expect(resolveSongTransfer({ originKind: 'library' }, curatedList, 'reorder')).toEqual({
      ok: true,
      action: 'reorder'
    })
    expect(resolveSongTransfer({ originKind: 'library' }, curatedList, 'presentNoReorder')).toEqual(
      {
        ok: false,
        reasonKey: 'songCart.reason.reorderNeedsIndexSort'
      }
    )
    expect(resolveSongTransfer({ originKind: 'library' }, curatedList, 'presentInTree')).toEqual({
      ok: false,
      reasonKey: 'songCart.reason.alreadyInList'
    })
  })

  it('handles Recycle Bin, Players, iCloud, Smart Playlists, DJ playlists, and unavailable items', () => {
    expect(resolveSongTransfer({ originKind: 'library' }, { kind: 'recycleBin' })).toEqual({
      ok: true,
      action: 'delete'
    })
    expect(resolveSongTransfer({ originKind: 'set' }, { kind: 'recycleBin' })).toEqual({
      ok: true,
      action: 'removeEntry'
    })
    expect(resolveSongTransfer({ originKind: 'recycle' }, { kind: 'recycleBin' })).toEqual({
      ok: false,
      reasonKey: 'songCart.reason.alreadyInRecycleBin'
    })
    expect(resolveSongTransfer({ originKind: 'dj' }, { kind: 'recycleBin' })).toEqual({
      ok: false,
      reasonKey: 'songCart.reason.cannotDeleteSource'
    })
    expect(resolveSongTransfer({ originKind: 'library' }, { kind: 'icloud' })).toEqual({
      ok: true,
      action: 'icloudExport'
    })
    expect(resolveSongTransfer({ originKind: 'set' }, { kind: 'icloud' })).toEqual({
      ok: false,
      reasonKey: 'songCart.reason.icloudExportLibraryOnly'
    })
    expect(resolveSongTransfer({ originKind: 'icloud' }, { kind: 'deck', deck: 'top' })).toEqual({
      ok: false,
      reasonKey: 'songCart.reason.downloadToLibraryFirst'
    })
    expect(resolveSongTransfer({ originKind: 'library' }, { kind: 'savedFilter' })).toEqual({
      ok: false,
      reasonKey: 'songCart.reason.savedFilter'
    })
    expect(resolveSongTransfer({ originKind: 'library' }, { kind: 'djPlaylist' })).toEqual({
      ok: false,
      reasonKey: 'songCart.reason.djPlaylist'
    })
    expect(
      resolveSongTransfer(
        { originKind: 'library', unavailableReasonKey: 'songCart.reason.fileMissing' },
        curatedList
      )
    ).toEqual({
      ok: false,
      reasonKey: 'songCart.reason.fileMissing'
    })
  })
})
