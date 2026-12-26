import type { ISongsAreaColumn } from 'src/types/globals'
import { MIN_WIDTH_BY_KEY } from '../minWidth'
import pkg from '../../../../../../../package.json'
import type { SongsAreaColumnMode } from '@renderer/stores/runtime'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import { RECORDING_LIBRARY_UUID } from '@shared/recordingLibrary'
import { NETEASE_DOWNLOADED_UUID, isNeteasePlaylistUuid } from '@shared/netease'
import { isQqPlaylistUuid } from '@shared/qqMusic'
import { isDjSavedFilterLibrary, type SavedFilterLibrary } from '@renderer/stores/savedSongFilters'
export type { SongsAreaColumnMode } from '@renderer/stores/runtime'

export const isDefaultLikeColumnMode = (mode: SongsAreaColumnMode): boolean =>
  mode === 'default' || mode === 'netease'

export const resolveSongsAreaColumnMode = (
  songListUUID: string,
  nodeType?: string | null
): SongsAreaColumnMode => {
  if (songListUUID === RECYCLE_BIN_UUID) return 'recycle'
  if (songListUUID === RECORDING_LIBRARY_UUID) return 'recording'
  if (nodeType === 'mixtapeList') return 'mixtape'
  if (
    isNeteasePlaylistUuid(songListUUID) ||
    songListUUID === NETEASE_DOWNLOADED_UUID ||
    isQqPlaylistUuid(songListUUID)
  ) {
    return 'netease'
  }
  return 'default'
}

const INIT_EXTRA_WIDTH = 40
const IS_RC_BUILD = /-rc(?:\.|$)/i.test(String(pkg.version || '').trim())
const SONGS_AREA_DEFAULT_STORAGE_KEY = 'songColumnData'
const SONGS_AREA_RECYCLE_STORAGE_KEY = 'recycleBinColumnData'
const SONGS_AREA_RECORDING_STORAGE_KEY = 'recordingLibraryColumnData'
export const SONGS_AREA_MIXTAPE_STORAGE_KEY = 'mixtapeColumnData'

const buildSongsAreaBaseColumns = (
  mode: SongsAreaColumnMode
): Omit<ISongsAreaColumn, 'width'>[] => {
  const isRecycleBin = mode === 'recycle'
  const isRecording = mode === 'recording'
  const isMixtape = mode === 'mixtape'
  const columns: Omit<ISongsAreaColumn, 'width'>[] = [
    {
      columnName: isMixtape ? 'columns.mixOrder' : 'columns.index',
      key: 'index',
      show: true,
      order: isDefaultLikeColumnMode(mode) ? 'asc' : undefined
    }
  ]
  if (isRecycleBin) {
    columns.push({
      columnName: 'columns.deletedAt',
      key: 'deletedAtMs',
      show: true,
      order: 'desc'
    })
  }
  if (isRecording) {
    columns.push(
      { columnName: 'columns.waveformPreview', key: 'waveformPreview', show: true },
      {
        columnName: 'columns.title',
        key: 'title',
        show: true,
        filterType: 'text'
      },
      {
        columnName: 'myTags.title',
        key: 'myTags',
        filterType: 'tags',
        show: true
      },
      {
        columnName: 'columns.duration',
        key: 'duration',
        show: true,
        filterType: 'duration'
      },
      {
        columnName: 'columns.rating',
        key: 'rating',
        show: true,
        filterType: 'rating'
      },
      {
        columnName: 'columns.color',
        key: 'color',
        show: true,
        filterType: 'color'
      },
      { columnName: 'metadata.comment', key: 'comment', show: false, filterType: 'text' },
      { columnName: 'columns.bitrate', key: 'bitrate', show: false },
      {
        columnName: 'columns.fileFormat',
        key: 'fileFormat',
        show: false,
        filterType: 'text'
      },
      {
        columnName: 'columns.format',
        key: 'container',
        show: false,
        filterType: 'text'
      },
      {
        columnName: 'columns.fileName',
        key: 'fileName',
        show: false,
        filterType: 'text'
      }
    )
    return columns
  }
  columns.push(
    { columnName: 'columns.cover', key: 'cover', show: true },
    { columnName: 'columns.waveformPreview', key: 'waveformPreview', show: true },
    {
      columnName: 'columns.title',
      key: 'title',
      show: true,
      filterType: isMixtape ? undefined : 'text'
    },
    { columnName: 'myTags.title', key: 'myTags', filterType: 'tags', show: true },
    ...(mode === 'netease'
      ? [
          {
            columnName: 'columns.neteaseDownloadStatus',
            key: 'neteaseDownloadStatus',
            show: true
          }
        ]
      : []),
    {
      columnName: 'columns.artist',
      key: 'artist',
      show: true,
      filterType: isMixtape ? undefined : 'text'
    }
  )
  if (isRecycleBin) {
    columns.push({
      columnName: 'columns.originalPlaylist',
      key: 'originalPlaylistPath',
      show: true,
      filterType: 'text'
    })
  }
  if (isMixtape) {
    columns.push(
      { columnName: 'savedFilters.timelinePosition', key: 'mixtapeStartSec', show: true },
      { columnName: 'mixtape.studio.projectEdits', key: 'mixtapeCutCount', show: true },
      { columnName: 'mixtape.studio.projectKey', key: 'mixtapeProjectKey', show: true },
      { columnName: 'columns.mixSource', key: 'originalPlaylistPath', show: true }
    )
  }
  columns.push(
    {
      columnName: 'columns.duration',
      key: 'duration',
      show: true,
      filterType: isMixtape ? undefined : 'duration'
    },
    {
      columnName: 'columns.bpm',
      key: 'bpm',
      show: true,
      filterType: isMixtape ? undefined : 'bpm'
    },
    {
      columnName: 'columns.energy',
      key: 'energyScore',
      show: true,
      filterType: isMixtape ? undefined : 'number'
    },
    {
      columnName: 'columns.dancefloorEnergy',
      key: 'dancefloorScore',
      show: true,
      filterType: isMixtape ? undefined : 'number'
    },
    {
      columnName: 'columns.danceability',
      key: 'danceabilityScore',
      show: false,
      filterType: isMixtape ? undefined : 'number'
    },
    {
      columnName: 'columns.groove',
      key: 'grooveScore',
      show: false,
      filterType: isMixtape ? undefined : 'number'
    },
    {
      columnName: 'columns.rhythmicEnergy',
      key: 'rhythmicScore',
      show: false,
      filterType: isMixtape ? undefined : 'number'
    },
    {
      columnName: 'columns.dropImpact',
      key: 'dropScore',
      show: false,
      filterType: isMixtape ? undefined : 'number'
    },
    {
      columnName: 'columns.breakdownContrast',
      key: 'breakdownScore',
      show: false,
      filterType: isMixtape ? undefined : 'number'
    },
    {
      columnName: 'columns.drivingScore',
      key: 'drivingScore',
      show: false,
      filterType: isMixtape ? undefined : 'number'
    },
    {
      columnName: 'columns.mainSectionScore',
      key: 'mainSectionScore',
      show: false,
      filterType: isMixtape ? undefined : 'number'
    },
    {
      columnName: 'columns.highEnergyCoverageScore',
      key: 'highEnergyCoverageScore',
      show: false,
      filterType: isMixtape ? undefined : 'number'
    },
    {
      columnName: 'columns.peakEnergy',
      key: 'peakScore',
      show: false,
      filterType: isMixtape ? undefined : 'number'
    },
    {
      columnName: 'columns.energyRange',
      key: 'rangeScore',
      show: false,
      filterType: isMixtape ? undefined : 'number'
    },
    {
      columnName: 'columns.key',
      key: 'key',
      show: true,
      filterType: isMixtape ? undefined : 'text'
    },
    {
      columnName: 'columns.rating',
      key: 'rating',
      show: true,
      filterType: isMixtape ? undefined : 'rating'
    },
    {
      columnName: 'columns.color',
      key: 'color',
      show: true,
      filterType: isMixtape ? undefined : 'color'
    },
    {
      columnName: 'columns.album',
      key: 'album',
      show: true,
      filterType: isMixtape ? undefined : 'text'
    },
    {
      columnName: 'columns.label',
      key: 'label',
      show: false,
      filterType: isMixtape ? undefined : 'text'
    },
    {
      columnName: 'columns.genre',
      key: 'genre',
      show: false,
      filterType: isMixtape ? undefined : 'text'
    },
    {
      columnName: 'metadata.comment',
      key: 'comment',
      show: false,
      filterType: isMixtape ? undefined : 'text'
    },
    {
      columnName: 'columns.fileFormat',
      key: 'fileFormat',
      show: false,
      filterType: isMixtape ? undefined : 'text'
    },
    { columnName: 'columns.bitrate', key: 'bitrate', show: false },
    {
      columnName: 'columns.fileName',
      key: 'fileName',
      show: false,
      filterType: isMixtape ? undefined : 'text'
    },
    {
      columnName: 'columns.format',
      key: 'container',
      show: false,
      filterType: isMixtape ? undefined : 'text'
    }
  )
  if (mode === 'default') {
    columns.push({
      columnName: 'collectionHealth.quality.column',
      key: 'audioQuality',
      show: false,
      filterType: 'quality'
    })
  }
  if (IS_RC_BUILD) {
    columns.push({
      columnName: 'columns.energyConfidence',
      key: 'confidence',
      show: false,
      filterType: isMixtape ? undefined : 'number'
    })
  }
  if (!isRecycleBin) {
    columns.push({
      columnName: 'columns.addedAt',
      key: 'addedAtMs',
      show: false,
      filterType: isMixtape ? undefined : 'date'
    })
  }
  if (mode === 'netease') {
    const visible = new Set([
      'index',
      'cover',
      'waveformPreview',
      'title',
      'neteaseDownloadStatus',
      'artist',
      'duration',
      'album'
    ])
    for (const column of columns) {
      column.show = visible.has(column.key)
    }
  }
  return columns
}

const defaultNoExtraWidthKeys = new Set([
  'index',
  'neteaseDownloadStatus',
  'duration',
  'bpm',
  'energyScore',
  'dancefloorScore',
  'rhythmicScore',
  'drivingScore',
  'mainSectionScore',
  'highEnergyCoverageScore',
  'peakScore',
  'bitrate',
  'container',
  'key',
  'rating',
  'color'
])

// 默认表头可读，用户仍可拖到更窄的最小宽度。
const compactDefaultWidths: Record<string, number> = {
  danceabilityScore: 100,
  grooveScore: 108,
  dropScore: 92,
  breakdownScore: 128,
  rangeScore: 96,
  confidence: 100,
  fileFormat: 110
}

export const getSongsAreaMinWidthByKey = (key: string, mode: SongsAreaColumnMode) => {
  const base = MIN_WIDTH_BY_KEY[key] ?? 0
  if (mode === 'mixtape' && key === 'index') return base + 30
  return base
}

export const buildSongsAreaDefaultColumns = (mode: SongsAreaColumnMode): ISongsAreaColumn[] =>
  buildSongsAreaBaseColumns(mode).map((col) => {
    const minWidth = getSongsAreaMinWidthByKey(col.key, mode)
    return {
      ...col,
      width:
        compactDefaultWidths[col.key] ??
        (defaultNoExtraWidthKeys.has(col.key) ? minWidth : minWidth + INIT_EXTRA_WIDTH)
    }
  })

export type SavedFilterLayout =
  'local' | Exclude<SavedFilterLibrary, 'FilterLibrary' | 'CuratedLibrary'>
export const resolveSavedFilterLayout = (source?: SavedFilterLibrary): SavedFilterLayout =>
  source === 'SetLibrary' || source === 'MixtapeLibrary' || isDjSavedFilterLibrary(source)
    ? source
    : 'local'

const djLibraryMetadataFields = new Set([
  'myTags',
  'title',
  'fileName',
  'artist',
  'duration',
  'album',
  'genre',
  'comment',
  'label',
  'key',
  'rating',
  'color',
  'bpm',
  'bitrate',
  'fileFormat',
  'container',
  'addedAtMs'
])

export const buildSavedFilterConditionColumns = (source: SavedFilterLibrary) => {
  const columns = buildSongsAreaDefaultColumns('default')
  if (source === 'MixtapeLibrary') return columns.filter(({ key }) => key !== 'audioQuality')
  if (source === 'CuratedLibrary' || source === 'FilterLibrary') {
    // 打点状态仅用于智能歌单条件，不加入列表布局或表头菜单。
    const tags = columns.findIndex(({ key }) => key === 'myTags')
    columns.splice(tags + 1, 0, {
      columnName: 'savedFilters.noCues',
      key: 'noCues',
      filterType: 'noCues',
      show: false,
      width: 0
    })
  }
  return isDjSavedFilterLibrary(source)
    ? columns.filter(({ key }) => djLibraryMetadataFields.has(key))
    : columns
}

export const buildSavedFilterViewDefaultColumns = (
  layout: SavedFilterLayout = 'local'
): ISongsAreaColumn[] => {
  const columns = buildSongsAreaDefaultColumns('default').filter(
    ({ key }) => key !== 'audioQuality' || layout === 'local' || layout === 'SetLibrary'
  )
  const setView = layout === 'SetLibrary'
  const sourceColumn: ISongsAreaColumn = {
    key: 'originalPlaylistPath',
    columnName: setView
      ? 'savedFilters.sourceSet'
      : layout === 'MixtapeLibrary'
        ? 'savedFilters.sourceProject'
        : 'savedFilters.source',
    width: getSongsAreaMinWidthByKey('originalPlaylistPath', 'default'),
    show: true
  }
  if (layout === 'MixtapeLibrary') {
    const indexPosition = columns.findIndex(({ key }) => key === 'index')
    columns.splice(indexPosition + 1, 0, sourceColumn, {
      key: 'mixtapeStartSec',
      columnName: 'savedFilters.timelinePosition',
      width: getSongsAreaMinWidthByKey('mixtapeStartSec', 'default'),
      show: true
    })
  } else if (isDjSavedFilterLibrary(layout)) {
    const indexPosition = columns.findIndex(({ key }) => key === 'index')
    columns.splice(indexPosition + 1, 0, sourceColumn)
  } else if (setView) {
    const indexPosition = columns.findIndex(({ key }) => key === 'index')
    columns.splice(indexPosition + 1, 0, sourceColumn, {
      key: 'playlistTrackNumber',
      columnName: 'savedFilters.sourcePosition',
      width: getSongsAreaMinWidthByKey('playlistTrackNumber', 'default'),
      show: true
    })
  } else {
    const artistIndex = columns.findIndex(({ key }) => key === 'artist')
    columns.splice(artistIndex + 1, 0, sourceColumn)
  }
  return columns
}

export const songColumnStorageKey = (mode: SongsAreaColumnMode): string => {
  if (mode === 'recycle') return SONGS_AREA_RECYCLE_STORAGE_KEY
  if (mode === 'recording') return SONGS_AREA_RECORDING_STORAGE_KEY
  if (mode === 'mixtape') return SONGS_AREA_MIXTAPE_STORAGE_KEY
  if (mode === 'netease') return 'neteaseColumnData'
  return SONGS_AREA_DEFAULT_STORAGE_KEY
}

export const cloneSongColumns = (columns: ISongsAreaColumn[]): ISongsAreaColumn[] =>
  columns.map((column) => ({ ...column }))

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const filterTextFields = [
  'filterValue',
  'filterExcludeValue',
  'filterDuration',
  'filterDurationTo',
  'filterNumber',
  'filterNumberTo',
  'filterDate',
  'filterDateTo'
] as const

const LEGACY_NETEASE_VISIBLE_WITH_FILENAME = new Set([
  'index',
  'cover',
  'waveformPreview',
  'title',
  'neteaseDownloadStatus',
  'artist',
  'duration',
  'album',
  'fileName'
])

// 纠正此前误把「文件名」放进网易云库默认可见列的已保存设置；用户另有勾选/隐藏则不动。
const hideLegacyNeteaseFileNameColumn = (
  columns: ISongsAreaColumn[],
  mode: SongsAreaColumnMode
) => {
  if (mode !== 'netease') return
  const visibleKeys = columns.filter((column) => column.show).map((column) => column.key)
  if (
    visibleKeys.length !== LEGACY_NETEASE_VISIBLE_WITH_FILENAME.size ||
    visibleKeys.some((key) => !LEGACY_NETEASE_VISIBLE_WITH_FILENAME.has(key))
  ) {
    return
  }
  const fileName = columns.find((column) => column.key === 'fileName')
  if (fileName) fileName.show = false
}

// 只在从磁盘载入时应用 persistFilters；会话内切换设置不能清掉正在使用的筛选。
export const normalizeSongColumns = (
  value: unknown,
  mode: SongsAreaColumnMode,
  persistFilters: boolean,
  defaultsOverride?: ISongsAreaColumn[]
): ISongsAreaColumn[] => {
  const defaults = defaultsOverride ?? buildSongsAreaDefaultColumns(mode)
  const byKey = new Map(defaults.map((column) => [column.key, column]))
  const seen = new Set<string>()
  const columns: ISongsAreaColumn[] = []
  if (Array.isArray(value)) {
    for (const saved of value) {
      if (!isRecord(saved) || typeof saved.key !== 'string' || seen.has(saved.key)) continue
      const base = byKey.get(saved.key)
      if (!base) continue
      seen.add(saved.key)
      const column: ISongsAreaColumn = {
        ...base,
        show: typeof saved.show === 'boolean' ? saved.show : base.show,
        width:
          typeof saved.width === 'number' && Number.isFinite(saved.width)
            ? Math.max(getSongsAreaMinWidthByKey(base.key, mode), saved.width)
            : base.width,
        order: saved.order === 'asc' || saved.order === 'desc' ? saved.order : undefined
      }
      if (persistFilters) {
        column.filterActive = saved.filterActive === true
        column.filterCuratedOnly = saved.filterCuratedOnly === true
        if (saved.filterNegated === true) column.filterNegated = true
        if (
          typeof saved.filterDateRelativeDays === 'number' &&
          Number.isFinite(saved.filterDateRelativeDays) &&
          saved.filterDateRelativeDays > 0
        ) {
          column.filterDateRelativeDays = Math.floor(saved.filterDateRelativeDays)
        }
        if (['eq', 'gte', 'lte', 'between'].includes(String(saved.filterOp))) {
          column.filterOp = saved.filterOp as ISongsAreaColumn['filterOp']
        }
        for (const field of filterTextFields) {
          if (typeof saved[field] === 'string') column[field] = saved[field]
        }
        if (
          column.filterType === 'date' &&
          column.filterActive &&
          !column.filterDateRelativeDays &&
          !String(column.filterDate || '').trim() &&
          !String(column.filterDateTo || '').trim()
        ) {
          column.filterActive = false
        }
      }
      columns.push(column)
    }
  }
  defaults.forEach((column, index) => {
    if (seen.has(column.key)) return
    const preceding = new Set(defaults.slice(0, index).map((item) => item.key))
    let insertion = columns.length
    for (let i = columns.length - 1; i >= 0; i -= 1) {
      if (preceding.has(columns[i].key)) {
        insertion = i + 1
        break
      }
    }
    columns.splice(insertion, 0, { ...column })
  })
  hideLegacyNeteaseFileNameColumn(columns, mode)
  if (!columns.some((column) => column.show)) columns[0].show = true
  let hasOrder = false
  for (const column of columns) {
    if (
      mode === 'mixtape' ||
      hasOrder ||
      column.key === 'cover' ||
      column.key === 'waveformPreview' ||
      column.key === 'myTags'
    ) {
      column.order = undefined
    }
    if (column.order) hasOrder = true
  }
  if (!hasOrder && mode !== 'mixtape') {
    const column = columns.find(
      (item) => item.key === (mode === 'recycle' ? 'deletedAtMs' : 'index')
    )
    if (column) column.order = mode === 'recycle' ? 'desc' : 'asc'
  }
  return columns
}

export const readSharedSongColumns = (
  mode: SongsAreaColumnMode,
  persistFilters: boolean
): ISongsAreaColumn[] => {
  const key = songColumnStorageKey(mode)
  const raw = localStorage.getItem(key)
  try {
    return normalizeSongColumns(raw ? JSON.parse(raw) : null, mode, persistFilters)
  } catch (error) {
    console.error(`解析本地存储的 ${key} 出错:`, error)
    return normalizeSongColumns(null, mode, persistFilters)
  }
}
