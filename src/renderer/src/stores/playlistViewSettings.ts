import { defineStore } from 'pinia'
import { reactive, shallowReactive } from 'vue'
import type { IDir, ISongsAreaColumn } from 'src/types/globals'
import type { SongsAreaColumnMode } from './runtime'
import { isDjPlaylistKey } from '@renderer/utils/djPlaylist'
import { isQqPlaylistUuid } from '@shared/qqMusic'
import { isNeteaseVirtualUuid } from '@shared/netease'
import {
  captureColumnFilters,
  isSavedSongFilterUuid,
  useSavedSongFiltersStore,
  type SavedColumnFilter
} from './savedSongFilters'
import {
  buildSavedFilterViewDefaultColumns,
  cloneSongColumns,
  normalizeSongColumns,
  readSharedSongColumns,
  resolveSavedFilterLayout,
  songColumnStorageKey,
  type SavedFilterLayout
} from '@renderer/pages/modules/songsArea/composables/songColumnStorage'

interface PlaylistViewSettings {
  enabled: boolean
  mode: SongsAreaColumnMode
  columns: ISongsAreaColumn[]
  compatibleKeyOnly: boolean
  savedColumnFilters?: SavedColumnFilter[]
}

const storageKey = (libraryUuid: string) => `playlistViewSettings:v1:${libraryUuid}`
const savedSharedStorageKeys: Record<SavedFilterLayout, string> = {
  local: 'savedFilterColumnData',
  SetLibrary: 'setSavedFilterColumnData',
  MixtapeLibrary: 'mixtapeSavedFilterColumnData',
  RekordboxDesktop: 'rekordboxSavedFilterColumnData',
  SeratoLibrary: 'seratoSavedFilterColumnData',
  TraktorLibrary: 'traktorSavedFilterColumnData',
  EngineDjLibrary: 'engineDjSavedFilterColumnData',
  PioneerUsb: 'pioneerUsbSavedFilterColumnData'
}
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

export const isPlaylistViewNode = (node: IDir | null | undefined): boolean =>
  node?.type === 'songList' || node?.type === 'setList' || node?.type === 'mixtapeList'

export const usePlaylistViewSettingsStore = defineStore('playlistViewSettings', () => {
  // 公共列配置沿用原存储键；所有面板共享同一会话快照，避免旧面板缓存覆盖新设置。
  const sharedColumns = reactive<Partial<Record<SongsAreaColumnMode, ISongsAreaColumn[]>>>({})
  const savedSharedColumns = shallowReactive<
    Partial<Record<SavedFilterLayout, ISongsAreaColumn[]>>
  >({})
  const libraries = reactive<Record<string, Record<string, PlaylistViewSettings>>>({})

  const getSavedLayout = (libraryUuid: string, uuid: string) =>
    resolveSavedFilterLayout(useSavedSongFiltersStore().get(libraryUuid, uuid)?.sourceLibrary)

  const getSharedColumns = (mode: SongsAreaColumnMode, persistFilters: boolean) => {
    if (!sharedColumns[mode]) sharedColumns[mode] = readSharedSongColumns(mode, persistFilters)
    return sharedColumns[mode]!
  }

  const getSavedFilterSharedColumns = (
    persistFilters: boolean,
    layout: SavedFilterLayout = 'local'
  ) => {
    if (savedSharedColumns[layout]) return savedSharedColumns[layout]
    let columns: unknown
    try {
      const raw = localStorage.getItem(savedSharedStorageKeys[layout])
      if (raw) columns = JSON.parse(raw)
    } catch (error) {
      console.error('读取智能歌单公共列布局失败:', error)
    }
    const normalized = normalizeSongColumns(
      columns ?? (layout === 'local' ? getSharedColumns('default', persistFilters) : undefined),
      'default',
      false,
      buildSavedFilterViewDefaultColumns(layout)
    )
    savedSharedColumns[layout] = normalized
    return normalized
  }

  const updateSavedFilterSharedColumns = (
    columns: ISongsAreaColumn[],
    layout: SavedFilterLayout = 'local'
  ) => {
    savedSharedColumns[layout] = cloneSongColumns(columns)
    localStorage.setItem(savedSharedStorageKeys[layout], JSON.stringify(columns))
  }

  const loadLibrary = (libraryUuid: string, persistFilters: boolean) => {
    if (Object.hasOwn(libraries, libraryUuid)) return libraries[libraryUuid]
    const settings: Record<string, PlaylistViewSettings> = Object.create(null)
    if (libraryUuid) {
      try {
        const raw = localStorage.getItem(storageKey(libraryUuid))
        const parsed: unknown = raw ? JSON.parse(raw) : null
        if (isRecord(parsed)) {
          for (const [uuid, entry] of Object.entries(parsed)) {
            if (!isRecord(entry) || !Array.isArray(entry.columns)) continue
            if (entry.mode !== 'default' && entry.mode !== 'mixtape' && entry.mode !== 'netease') {
              continue
            }
            const savedFilter = isSavedSongFilterUuid(uuid)
            const defaults = savedFilter
              ? buildSavedFilterViewDefaultColumns(getSavedLayout(libraryUuid, uuid))
              : undefined
            const setting: PlaylistViewSettings = {
              enabled: entry.enabled === true,
              mode: entry.mode,
              columns:
                savedFilter && !entry.columns.length
                  ? []
                  : normalizeSongColumns(
                      entry.columns,
                      entry.mode,
                      !savedFilter && persistFilters,
                      defaults
                    ),
              compatibleKeyOnly: entry.compatibleKeyOnly === true
            }
            if (savedFilter) {
              setting.savedColumnFilters = captureColumnFilters(
                normalizeSongColumns(
                  entry.savedColumnFilters ?? entry.columns,
                  entry.mode,
                  persistFilters,
                  defaults
                )
              )
            }
            settings[uuid] = setting
          }
        }
      } catch (error) {
        console.error('读取歌单独立列表设置失败:', error)
      }
    }
    libraries[libraryUuid] = settings
    return libraries[libraryUuid]
  }

  const persistLibrary = (libraryUuid: string) => {
    if (!libraryUuid) return
    const settings = libraries[libraryUuid]
    if (settings && Object.keys(settings).length) {
      localStorage.setItem(storageKey(libraryUuid), JSON.stringify(settings))
    } else {
      localStorage.removeItem(storageKey(libraryUuid))
    }
  }

  const getPlaylist = (libraryUuid: string, uuid: string, persistFilters: boolean) =>
    loadLibrary(libraryUuid, persistFilters)[uuid]

  const setIndependent = (
    libraryUuid: string,
    uuid: string,
    mode: SongsAreaColumnMode,
    enabled: boolean,
    compatibleKeyOnly: boolean,
    persistFilters: boolean
  ) => {
    if (!libraryUuid || !uuid) return
    const settings = loadLibrary(libraryUuid, persistFilters)
    if (isSavedSongFilterUuid(uuid)) {
      const previous = settings[uuid]
      if ((!previous && !enabled) || previous?.enabled === enabled) return
      settings[uuid] = {
        enabled,
        mode: 'default',
        columns: previous?.columns.length
          ? previous.columns
          : cloneSongColumns(
              getSavedFilterSharedColumns(persistFilters, getSavedLayout(libraryUuid, uuid))
            ),
        compatibleKeyOnly: previous?.compatibleKeyOnly ?? compatibleKeyOnly,
        savedColumnFilters: previous?.savedColumnFilters ?? []
      }
      persistLibrary(libraryUuid)
      return
    }
    if (!settings[uuid]) {
      if (!enabled) return
      settings[uuid] = {
        enabled,
        mode,
        columns: cloneSongColumns(getSharedColumns(mode, persistFilters)),
        compatibleKeyOnly
      }
    } else {
      settings[uuid].enabled = enabled
    }
    persistLibrary(libraryUuid)
  }

  const updateSharedColumns = (mode: SongsAreaColumnMode, columns: ISongsAreaColumn[]) => {
    if (JSON.stringify(sharedColumns[mode]) !== JSON.stringify(columns)) {
      sharedColumns[mode] = cloneSongColumns(columns)
    }
    localStorage.setItem(songColumnStorageKey(mode), JSON.stringify(columns))
  }

  const updatePlaylist = (
    libraryUuid: string,
    uuid: string,
    columns: ISongsAreaColumn[],
    compatibleKeyOnly: boolean
  ) => {
    const settings = libraries[libraryUuid]?.[uuid]
    // 删除后不得由仍在关闭中的面板重新创建配置。
    if (!settings?.enabled) return
    if (JSON.stringify(settings.columns) !== JSON.stringify(columns)) {
      settings.columns = cloneSongColumns(columns)
    }
    settings.compatibleKeyOnly = compatibleKeyOnly
    persistLibrary(libraryUuid)
  }

  const updateSavedFilterView = (
    libraryUuid: string,
    uuid: string,
    filters: SavedColumnFilter[],
    compatibleKeyOnly: boolean,
    persistFilters: boolean,
    layout?: ISongsAreaColumn[]
  ) => {
    if (!libraryUuid) return
    const settings = loadLibrary(libraryUuid, persistFilters)
    const previous = settings[uuid]
    if (
      previous?.compatibleKeyOnly === compatibleKeyOnly &&
      JSON.stringify(previous.savedColumnFilters) === JSON.stringify(filters) &&
      (!layout || JSON.stringify(previous.columns) === JSON.stringify(layout))
    )
      return
    settings[uuid] = {
      enabled: previous?.enabled ?? false,
      mode: 'default',
      columns: layout ? cloneSongColumns(layout) : (previous?.columns ?? []),
      compatibleKeyOnly,
      savedColumnFilters: filters
    }
    persistLibrary(libraryUuid)
  }

  const resetPlaylist = (
    libraryUuid: string,
    uuid: string,
    persistFilters: boolean,
    compatibleKeyOnly: boolean
  ) => {
    const settings = libraries[libraryUuid]?.[uuid]
    if (!settings?.enabled) return
    if (isSavedSongFilterUuid(uuid)) {
      settings.columns = cloneSongColumns(
        getSavedFilterSharedColumns(persistFilters, getSavedLayout(libraryUuid, uuid))
      )
      persistLibrary(libraryUuid)
      return
    }
    settings.columns = cloneSongColumns(getSharedColumns(settings.mode, persistFilters))
    settings.compatibleKeyOnly = compatibleKeyOnly
    persistLibrary(libraryUuid)
  }

  const removePlaylists = (
    libraryUuid: string,
    uuids: Iterable<string>,
    persistFilters: boolean
  ) => {
    const settings = loadLibrary(libraryUuid, persistFilters)
    let changed = false
    for (const uuid of uuids) {
      if (!Object.hasOwn(settings, uuid)) continue
      delete settings[uuid]
      changed = true
    }
    if (changed) persistLibrary(libraryUuid)
  }

  // 只对主进程确认的完整库树调用；绝不能根据删除中的乐观树清理。
  const pruneDeletedPlaylists = (tree: IDir, persistFilters: boolean) => {
    if (!tree.uuid || tree.type !== 'root' || !Array.isArray(tree.children)) return
    const settings = loadLibrary(tree.uuid, persistFilters)
    const keep = new Set(
      useSavedSongFiltersStore()
        .list(tree.uuid)
        .map(({ id }) => id)
    )
    const walk = (node: IDir) => {
      if (isPlaylistViewNode(node)) keep.add(node.uuid)
      node.children?.forEach(walk)
    }
    walk(tree)
    removePlaylists(
      tree.uuid,
      Object.keys(settings).filter(
        (uuid) =>
          !isDjPlaylistKey(uuid) &&
          !isQqPlaylistUuid(uuid) &&
          !isNeteaseVirtualUuid(uuid) &&
          !keep.has(uuid)
      ),
      persistFilters
    )
  }

  return {
    getSharedColumns,
    getSavedFilterSharedColumns,
    getPlaylist,
    setIndependent,
    updateSharedColumns,
    updateSavedFilterSharedColumns,
    updatePlaylist,
    updateSavedFilterView,
    resetPlaylist,
    removePlaylists,
    pruneDeletedPlaylists
  }
})
