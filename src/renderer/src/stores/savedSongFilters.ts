import { defineStore } from 'pinia'
import { reactive } from 'vue'
import type {
  IDir,
  IRekordboxLibraryBrowserState,
  ISongInfo,
  ISongsAreaColumn
} from 'src/types/globals'
import type { ExternalLibraryKind } from '@shared/externalLibrary'

const prefix = 'saved-filter:'
const storageKey = 'frkb.savedSongFilters.'
const columnFilterFields = [
  'filterActive',
  'filterOp',
  'filterValue',
  'filterExcludeValue',
  'filterDuration',
  'filterDurationTo',
  'filterNumber',
  'filterNumberTo',
  'filterDate',
  'filterDateTo',
  'filterCuratedOnly'
] as const

type FilterField = (typeof columnFilterFields)[number]
export type SavedColumnFilter = Pick<ISongsAreaColumn, 'key' | FilterField>
export type SavedFilterScopeTarget = { uuid: string; kind: 'playlist' | 'folder'; label?: string }
export type SavedFilterScope = {
  scope: 'selection' | 'library'
  targets: SavedFilterScopeTarget[]
}
export type SavedFilterQuery = SavedFilterScope & {
  filters: SavedColumnFilter[]
}
export type SavedFilterScopeOption = {
  uuid: string
  name: string
  label: string
  kind: SavedFilterScopeTarget['kind']
  ancestorUuids: string[]
}
type LocalSavedFilterLibrary = 'FilterLibrary' | 'CuratedLibrary' | 'SetLibrary' | 'MixtapeLibrary'
type DjSavedFilterLibrary =
  'RekordboxDesktop' | 'SeratoLibrary' | 'TraktorLibrary' | 'EngineDjLibrary' | 'PioneerUsb'
export type SavedFilterLibrary = LocalSavedFilterLibrary | DjSavedFilterLibrary
export type SavedSongFilter = SavedFilterQuery & {
  id: string
  name: string
  sourceLibrary: SavedFilterLibrary
  sourceKey?: string
}

export const isSavedSongFilterUuid = (uuid: string) => uuid.startsWith(prefix)
export const isLocalSavedFilterLibrary = (value: unknown): value is LocalSavedFilterLibrary =>
  value === 'FilterLibrary' ||
  value === 'CuratedLibrary' ||
  value === 'SetLibrary' ||
  value === 'MixtapeLibrary'

export const isDjSavedFilterLibrary = (value: unknown): value is DjSavedFilterLibrary =>
  value === 'RekordboxDesktop' ||
  value === 'SeratoLibrary' ||
  value === 'TraktorLibrary' ||
  value === 'EngineDjLibrary' ||
  value === 'PioneerUsb'

export const resolveDjSavedFilterLibrary = (
  sourceKind: string | undefined,
  externalKind?: ExternalLibraryKind | null
): DjSavedFilterLibrary | undefined => {
  if (externalKind === 'serato') return 'SeratoLibrary'
  if (externalKind === 'traktor') return 'TraktorLibrary'
  if (externalKind === 'engineDj') return 'EngineDjLibrary'
  if (sourceKind === 'desktop') return 'RekordboxDesktop'
  if (sourceKind === 'usb') return 'PioneerUsb'
}

type DjSavedFilterBrowser = Pick<
  IRekordboxLibraryBrowserState,
  'selectedSourceKind' | 'selectedSourceKey' | 'usbUuid' | 'selectedLibraryType'
>
export type UsbSavedFilterSource = {
  uuid: string
  libraryType: import('@shared/rekordboxSources').UsbBrowseLibraryType
}

export function getUsbSavedFilterSource(
  browser: DjSavedFilterBrowser
): UsbSavedFilterSource | undefined {
  const { selectedSourceKind, usbUuid, selectedLibraryType } = browser
  if (selectedSourceKind !== 'usb' || !usbUuid) return
  if (
    selectedLibraryType === 'deviceLibrary' ||
    selectedLibraryType === 'oneLibrary' ||
    selectedLibraryType === 'engineLibrary'
  )
    return { uuid: usbUuid, libraryType: selectedLibraryType }
}

export function getDjSavedFilterSourceKey(browser: DjSavedFilterBrowser) {
  if (browser.selectedSourceKind !== 'usb') return browser.selectedSourceKey || undefined
  const usb = getUsbSavedFilterSource(browser)
  if (usb) return `pioneer-usb:${usb.uuid}:${usb.libraryType}`
}

const isSavedFilterLibrary = (value: unknown): value is SavedFilterLibrary =>
  isLocalSavedFilterLibrary(value) || isDjSavedFilterLibrary(value)

export const getSavedFilterTrackKey = (song: ISongInfo) =>
  song.mixtapeItemId || song.setItemId || song.filePath

export function getSavedFilterScopeOptions(
  tree: IDir,
  sourceLibrary: SavedFilterLibrary
): SavedFilterScopeOption[] {
  const library = tree.children?.find((child) => child.dirName === sourceLibrary)
  const playlistType =
    sourceLibrary === 'MixtapeLibrary'
      ? 'mixtapeList'
      : sourceLibrary === 'SetLibrary'
        ? 'setList'
        : 'songList'
  const options: SavedFilterScopeOption[] = []
  const collect = (nodes: IDir[], parents: string[], ancestorUuids: string[]) => {
    for (const node of nodes) {
      if (!node.dirName || (node.type !== 'dir' && node.type !== playlistType)) continue
      const names = [...parents, node.dirName]
      options.push({
        uuid: node.uuid,
        name: node.dirName,
        label: names.join(' / '),
        kind: node.type === 'dir' ? 'folder' : 'playlist',
        ancestorUuids
      })
      if (node.type === 'dir' && node.children) {
        collect(node.children, names, [...ancestorUuids, node.uuid])
      }
    }
  }
  collect(library?.children ?? [], [], [])
  return options
}

export function resolveSavedFilterTargets(
  targets: SavedFilterScopeTarget[],
  options: SavedFilterScopeOption[]
) {
  const byUuid = new Map(options.map((option) => [option.uuid, option]))
  const folders = new Set<string>()
  const playlists = new Set<string>()
  const missing: SavedFilterScopeTarget[] = []
  for (const target of targets) {
    if (byUuid.get(target.uuid)?.kind !== target.kind) missing.push(target)
    else (target.kind === 'folder' ? folders : playlists).add(target.uuid)
  }
  return { folders, playlists, missing }
}

export function captureColumnFilters(columns: ISongsAreaColumn[]): SavedColumnFilter[] {
  return columns
    .filter((column) => column.filterActive)
    .map((column) => ({
      key: column.key,
      ...Object.fromEntries(columnFilterFields.map((field) => [field, column[field]]))
    }))
}

export function applySavedColumnFilters(
  columns: ISongsAreaColumn[],
  filters: SavedColumnFilter[],
  revealFilteredColumns = true
): ISongsAreaColumn[] {
  const byKey = new Map(filters.map((filter) => [filter.key, filter]))
  const cleared = Object.fromEntries(columnFilterFields.map((field) => [field, undefined]))
  return columns.map((column) => {
    const filter = byKey.get(column.key)
    return {
      ...column,
      ...cleared,
      ...filter,
      show: column.show || (revealFilteredColumns && !!filter)
    }
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function readSavedFilterScope(entry: Record<string, unknown>): SavedFilterScope | undefined {
  if (entry.scope === 'library') return { scope: 'library', targets: [] }
  if (entry.scope === 'playlist' || entry.scope === 'folder') {
    const uuid = typeof entry.scopeUuid === 'string' ? entry.scopeUuid : entry.playlistUuid
    if (typeof uuid === 'string') {
      return { scope: 'selection', targets: [{ uuid, kind: entry.scope }] }
    }
  }
  if (entry.scope !== 'selection' || !Array.isArray(entry.targets) || !entry.targets.length) return
  const targets = new Map<string, SavedFilterScopeTarget>()
  for (const target of entry.targets) {
    if (
      !isRecord(target) ||
      typeof target.uuid !== 'string' ||
      (target.kind !== 'folder' && target.kind !== 'playlist')
    )
      return
    targets.set(target.uuid, {
      uuid: target.uuid,
      kind: target.kind,
      label: typeof target.label === 'string' ? target.label : undefined
    })
  }
  return { scope: 'selection', targets: [...targets.values()] }
}

function isColumnFilter(value: unknown): value is SavedColumnFilter {
  return isRecord(value) && typeof value.key === 'string'
}

function readSavedFilters(libraryUuid: string): SavedSongFilter[] {
  try {
    const entries: unknown = JSON.parse(localStorage.getItem(storageKey + libraryUuid) || '[]')
    if (!Array.isArray(entries)) return []
    return entries.flatMap((entry: unknown) => {
      if (
        !isRecord(entry) ||
        typeof entry.id !== 'string' ||
        !isSavedSongFilterUuid(entry.id) ||
        typeof entry.name !== 'string' ||
        (entry.sourceLibrary !== undefined && !isSavedFilterLibrary(entry.sourceLibrary)) ||
        (isDjSavedFilterLibrary(entry.sourceLibrary) &&
          (typeof entry.sourceKey !== 'string' || !entry.sourceKey)) ||
        !Array.isArray(entry.filters) ||
        !entry.filters.every(isColumnFilter)
      )
        return []
      const scope = readSavedFilterScope(entry)
      return scope
        ? [
            {
              ...scope,
              id: entry.id,
              name: entry.name,
              filters: entry.filters,
              sourceLibrary: entry.sourceLibrary ?? 'CuratedLibrary',
              sourceKey: isDjSavedFilterLibrary(entry.sourceLibrary)
                ? String(entry.sourceKey)
                : undefined
            }
          ]
        : []
    })
  } catch {
    return []
  }
}

export const useSavedSongFiltersStore = defineStore('savedSongFilters', () => {
  const libraries = reactive<Record<string, SavedSongFilter[]>>({})
  const list = (libraryUuid: string) => (libraries[libraryUuid] ??= readSavedFilters(libraryUuid))
  const get = (libraryUuid: string, id: string) => list(libraryUuid).find((item) => item.id === id)

  const write = (libraryUuid: string, entries: SavedSongFilter[]) => {
    localStorage.setItem(storageKey + libraryUuid, JSON.stringify(entries))
    libraries[libraryUuid] = entries
  }
  const save = (
    libraryUuid: string,
    sourceLibrary: SavedFilterLibrary,
    name: string,
    query: SavedFilterQuery,
    sourceKey?: string
  ) => {
    const item = {
      ...query,
      id: prefix + crypto.randomUUID(),
      name: name.trim(),
      sourceLibrary,
      sourceKey
    }
    write(libraryUuid, [...list(libraryUuid), item])
    return item
  }
  const update = (libraryUuid: string, item: SavedSongFilter) =>
    write(
      libraryUuid,
      list(libraryUuid).map((entry) => (entry.id === item.id ? item : entry))
    )
  const remove = (libraryUuid: string, id: string) =>
    write(
      libraryUuid,
      list(libraryUuid).filter((entry) => entry.id !== id)
    )
  return { list, get, save, update, remove }
})
