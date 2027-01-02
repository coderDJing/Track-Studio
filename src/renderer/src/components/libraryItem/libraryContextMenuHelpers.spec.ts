import { describe, expect, it, vi } from 'vitest'
import {
  buildLibraryContextMenuArr,
  canRevealLibraryRootInExplorer,
  collectSetPlaylistMissingAnalysisFiles,
  resolveUsbPlaylistSource
} from './libraryContextMenuHelpers'
import type { IDir } from 'src/types/globals'

const SHOW_IN_EXPLORER = 'tracks.showInFileExplorer'

const makeNode = (type: IDir['type'], dirName = 'someFolder'): IDir => ({
  uuid: 'node-uuid',
  type,
  dirName
})

describe('SET analysis scan', () => {
  it('surfaces a read failure instead of reporting that there is no work', async () => {
    const invoke = vi.fn().mockRejectedValue(new Error('database unavailable'))
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
    try {
      await expect(collectSetPlaylistMissingAnalysisFiles(['set'], true)).rejects.toThrow(
        'database unavailable'
      )
      expect(invoke).toHaveBeenCalledWith('setList:load-items', 'set', { requireComplete: true })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

const menuNames = (menuArr: ReturnType<typeof buildLibraryContextMenuArr>): string[] =>
  menuArr.flat().flatMap((item) => (item.children ?? [item]).map((action) => action.menuName))

const buildMenu = (options: {
  dirData: IDir
  libraryAreaSelected: string
  libraryName: string
  creatingSongListUUID?: string
}) =>
  buildLibraryContextMenuArr({
    dirData: options.dirData,
    libraryAreaSelected: options.libraryAreaSelected,
    libraryName: options.libraryName,
    creatingSongListUUID: options.creatingSongListUUID || ''
  })

describe('U 盘整单导出', () => {
  const options = (type: IDir['type'], libraryName: string) => ({
    dirData: makeNode(type, ' Weekend '),
    libraryName,
    libraryAreaSelected: libraryName,
    creatingSongListUUID: ''
  })

  it.each(['FilterLibrary', 'CuratedLibrary', 'RecordingLibrary', 'SetLibrary'])(
    '%s 单张歌单只在导出子菜单出现一次',
    (library) => {
      const type = library === 'SetLibrary' ? 'setList' : 'songList'
      const input = options(type, library)
      const menu = buildLibraryContextMenuArr(input)
      const submenu = menu.flat().find((item) => item.menuName === 'common.menuExport')
      expect(submenu?.children?.map((child) => child.menuName)).toContain('usbImport.menu')
      expect(menuNames(menu).filter((name) => name === 'usbImport.menu')).toHaveLength(1)
      expect(resolveUsbPlaylistSource(input)).toEqual({ type, uuid: 'node-uuid', name: 'Weekend' })
      expect(menuNames(buildLibraryContextMenuArr({ ...input, multiple: true }))).not.toContain(
        'usbImport.menu'
      )
    }
  )

  it('目录、虚拟节点、回收站及创建中的歌单不能整单导出', () => {
    const local = options('songList', 'CuratedLibrary')
    for (const input of [
      options('library', 'FilterLibrary'),
      options('dir', 'CuratedLibrary'),
      options('dir', 'SetLibrary'),
      options('mixtapeList', 'MixtapeLibrary'),
      options('songList', 'NeteaseLibrary'),
      options('songList', 'QqMusicLibrary'),
      options('songList', 'IcloudLibrary'),
      options('songList', 'RecycleBin'),
      { ...local, dirData: { ...local.dirData, uuid: 'netease:pl:1' } },
      { ...local, creatingSongListUUID: local.dirData.uuid },
      { ...local, dirData: makeNode('songList', ' ') },
      { ...local, libraryAreaSelected: 'RecycleBin' }
    ]) {
      expect(menuNames(buildLibraryContextMenuArr(input))).not.toContain('usbImport.menu')
      expect(resolveUsbPlaylistSource(input)).toBeNull()
    }
  })
})

describe('buildLibraryContextMenuArr / 在文件资源浏览器中显示', () => {
  it.each(['FilterLibrary', 'CuratedLibrary', 'RecordingLibrary'])(
    '%s 的文件夹节点应提供「在文件资源浏览器中显示」',
    (libraryName) => {
      const names = menuNames(
        buildMenu({
          dirData: makeNode('dir'),
          libraryAreaSelected: libraryName,
          libraryName
        })
      )
      expect(names).toContain(SHOW_IN_EXPLORER)
    }
  )

  it.each(['FilterLibrary', 'CuratedLibrary', 'RecordingLibrary'])(
    '%s 的歌单节点应提供「在文件资源浏览器中显示」',
    (libraryName) => {
      const names = menuNames(
        buildMenu({
          dirData: makeNode('songList'),
          libraryAreaSelected: libraryName,
          libraryName
        })
      )
      expect(names).toContain(SHOW_IN_EXPLORER)
    }
  )

  it.each(['FilterLibrary', 'CuratedLibrary', 'RecordingLibrary'])(
    '%s 的库根节点应提供「在文件资源浏览器中显示」',
    (libraryName) => {
      const names = menuNames(
        buildMenu({
          dirData: makeNode('library', libraryName),
          libraryAreaSelected: libraryName,
          libraryName
        })
      )
      expect(names).toContain(SHOW_IN_EXPLORER)
    }
  )

  it('回收站节点应提供「在文件资源浏览器中显示」', () => {
    const names = menuNames(
      buildMenu({
        dirData: makeNode('songList', 'deletedPlaylist'),
        libraryAreaSelected: 'RecycleBin',
        libraryName: 'RecycleBin'
      })
    )
    expect(names).toContain(SHOW_IN_EXPLORER)
  })

  it('回收站菜单不应包含创建歌单等写入类操作', () => {
    const names = menuNames(
      buildMenu({
        dirData: makeNode('songList', 'deletedPlaylist'),
        libraryAreaSelected: 'RecycleBin',
        libraryName: 'RecycleBin'
      })
    )
    expect(names).not.toContain('library.createPlaylist')
    expect(names).toContain('recycleBin.permanentlyDelete')
  })
})

describe('canRevealLibraryRootInExplorer', () => {
  it.each(['FilterLibrary', 'CuratedLibrary', 'RecordingLibrary', 'RecycleBin'])(
    '%s 的库根目录可定位到资源管理器',
    (libraryAreaSelected) => {
      expect(canRevealLibraryRootInExplorer(libraryAreaSelected)).toBe(true)
    }
  )

  it.each(['MixtapeLibrary', 'SetLibrary', 'ExternalPlaylist', 'PioneerDeviceLibrary', ''])(
    '%s 不在可定位范围内',
    (libraryAreaSelected) => {
      expect(canRevealLibraryRootInExplorer(libraryAreaSelected)).toBe(false)
    }
  )
})
