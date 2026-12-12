import { resolveCompletedStructureAnalysis } from '@shared/songStructure'
import { normalizeSongBeatGridMapV2 } from '@shared/songBeatGridMapV2'
import { normalizeSongHotCues } from '@shared/hotCues'
import { normalizeSongMemoryCues } from '@shared/memoryCues'
import { readStudioSourceGrid, studioSourceGridRevision } from '@shared/mixtapeStudioSourceGrid'
import type { MixtapeRawItem, MixtapeTrack } from '@renderer/composables/mixtape/types'
import {
  isCurrentRendererWindowsPathPlatform,
  normalizeFilePathForComparison
} from '@shared/filePathComparison'

type ValueRef<T> = {
  value: T
}

type SongGridUpdatedPayload = {
  filePath?: string
  timeBasisOffsetMs?: number
  beatGridMap?: MixtapeTrack['beatGridMap'] | null
}

type SongMetadataSyncContext = {
  studio?: boolean
  tracks: ValueRef<MixtapeTrack[]>
  mixtapeRawItems: ValueRef<MixtapeRawItem[]>
  normalizeMixtapeFilePath: (value: unknown) => string
  normalizeBpm: (value: unknown) => number | null
  normalizeFirstBeatMs: (value: unknown) => number
  normalizeDownbeatBeatOffset: (value: unknown) => number
  refreshMixtapeTrackDerivedUi: () => void
}

const normalizeMixtapeComparePath = (
  ctx: Pick<SongMetadataSyncContext, 'normalizeMixtapeFilePath'>,
  value: string | undefined | null
) =>
  normalizeFilePathForComparison(
    ctx.normalizeMixtapeFilePath(value),
    isCurrentRendererWindowsPathPlatform()
  )

const parseMixtapeRawItemInfoJson = (item: MixtapeRawItem): Record<string, unknown> => {
  if (!item?.infoJson) return {}
  try {
    const parsed = JSON.parse(String(item.infoJson))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

const patchMixtapeRawItemsByFilePath = (
  ctx: Pick<SongMetadataSyncContext, 'mixtapeRawItems' | 'normalizeMixtapeFilePath'>,
  filePath: string,
  patch: (info: Record<string, unknown>) => Record<string, unknown> | null
) => {
  const normalizedTargetPath = normalizeMixtapeComparePath(ctx, filePath)
  if (!normalizedTargetPath || ctx.mixtapeRawItems.value.length === 0) return false
  let touched = false
  const nextRawItems = ctx.mixtapeRawItems.value.map((item) => {
    if (normalizeMixtapeComparePath(ctx, item.filePath) !== normalizedTargetPath) return item
    const nextInfo = patch(parseMixtapeRawItemInfoJson(item))
    if (!nextInfo) return item
    const nextInfoJson = JSON.stringify(nextInfo)
    if (String(item.infoJson || '') === nextInfoJson) return item
    touched = true
    return {
      ...item,
      infoJson: nextInfoJson
    }
  })
  if (touched) {
    ctx.mixtapeRawItems.value = nextRawItems
  }
  return touched
}

export const createMixtapeSongMetadataSync = (ctx: SongMetadataSyncContext) => {
  const applyCueUpdate = (
    field: 'hotCues' | 'memoryCues',
    eventPayload: { filePath?: string; hotCues?: unknown; memoryCues?: unknown }
  ) => {
    const filePath = ctx.normalizeMixtapeFilePath(eventPayload?.filePath)
    if (!filePath || !Object.prototype.hasOwnProperty.call(eventPayload, field)) return
    const targetPath = normalizeMixtapeComparePath(ctx, filePath)
    const cues =
      field === 'hotCues'
        ? normalizeSongHotCues(eventPayload[field])
        : normalizeSongMemoryCues(eventPayload[field])
    const nextJson = JSON.stringify(cues)
    // Cue 只更新标记数据，复用轨道/布局引用，不重载工程、播放状态或波形。
    for (const track of ctx.tracks.value) {
      if (normalizeMixtapeComparePath(ctx, track.filePath) !== targetPath) continue
      if (JSON.stringify(track[field] || []) === nextJson) continue
      Object.assign(track, { [field]: cues })
    }
    patchMixtapeRawItemsByFilePath(ctx, filePath, (info) =>
      JSON.stringify(info[field] || []) === nextJson ? null : { ...info, [field]: cues }
    )
  }
  const handleSongHotCuesUpdated = (
    _e: unknown,
    payload: { filePath?: string; hotCues?: unknown }
  ) => applyCueUpdate('hotCues', payload)
  const handleSongMemoryCuesUpdated = (
    _e: unknown,
    payload: { filePath?: string; memoryCues?: unknown }
  ) => applyCueUpdate('memoryCues', payload)

  const handleSongKeyUpdated = (
    _e: unknown,
    eventPayload: { filePath?: string; keyText?: string }
  ) => {
    const filePath = ctx.normalizeMixtapeFilePath(eventPayload?.filePath)
    const keyText = typeof eventPayload?.keyText === 'string' ? eventPayload.keyText.trim() : ''
    if (!filePath || !keyText) return
    const normalizedTargetPath = normalizeMixtapeComparePath(ctx, filePath)
    let trackTouched = false
    const nextTracks = ctx.tracks.value.map((track) => {
      if (normalizeMixtapeComparePath(ctx, track.filePath) !== normalizedTargetPath) return track
      const currentKey = typeof track.key === 'string' ? track.key.trim() : ''
      const currentOriginalKey =
        typeof track.originalKey === 'string' ? track.originalKey.trim() : ''
      if (currentKey === keyText && currentOriginalKey) return track
      trackTouched = true
      return {
        ...track,
        key: keyText,
        originalKey: currentOriginalKey || keyText
      }
    })
    if (trackTouched) {
      ctx.tracks.value = nextTracks
    }
    patchMixtapeRawItemsByFilePath(ctx, filePath, (info) => {
      const currentKey = typeof info.key === 'string' ? info.key.trim() : ''
      const currentOriginalKey = typeof info.originalKey === 'string' ? info.originalKey.trim() : ''
      if (currentKey === keyText && currentOriginalKey) return null
      return {
        ...info,
        key: keyText,
        originalKey: currentOriginalKey || keyText
      }
    })
  }

  const handleSongStructureUpdated = (
    _e: unknown,
    event: { filePath?: string; songStructure?: unknown; structureAttempt?: unknown }
  ) => {
    if (!ctx.studio || !event) return
    const target = normalizeMixtapeComparePath(ctx, event.filePath)
    if (!target) return
    const matches = ctx.tracks.value.filter(
      (track) => normalizeMixtapeComparePath(ctx, track.filePath) === target
    )
    if (!matches.length) return
    const rawById = new Map(ctx.mixtapeRawItems.value.map((item) => [item.id, item]))
    for (const track of matches) {
      const raw = rawById.get(track.id)
      const resolve = (grid: NonNullable<MixtapeRawItem['availableGrid']>) => {
        const result = resolveCompletedStructureAnalysis({
          ...grid,
          songStructure: event.songStructure,
          structureAttempt: event.structureAttempt
        })
        if (!result) return
        return { value: 'status' in result ? undefined : result }
      }
      const grid = readStudioSourceGrid(track)
      const active = grid && resolve(grid)
      if (active && JSON.stringify(track.studioSongStructure) !== JSON.stringify(active.value)) {
        track.studioSongStructure = active.value
        if (raw) raw.studioSongStructure = active.value
      }
      if (raw?.availableGrid) {
        const pending = resolve(raw.availableGrid)
        if (pending && JSON.stringify(raw.availableStructure) !== JSON.stringify(pending.value))
          raw.availableStructure = pending.value
      }
    }
  }

  const handleSongGridUpdated = (_e: unknown, eventPayload: SongGridUpdatedPayload) => {
    const filePath = ctx.normalizeMixtapeFilePath(eventPayload?.filePath)
    if (!filePath) return
    const normalizedTargetPath = normalizeMixtapeComparePath(ctx, filePath)
    if (ctx.studio) {
      const next = readStudioSourceGrid(eventPayload)
      const tracksById = new Map(ctx.tracks.value.map((track) => [track.id, track]))
      const items = ctx.mixtapeRawItems.value
      const patched = items.map((item) => {
        if (normalizeMixtapeComparePath(ctx, item.filePath) !== normalizedTargetPath) return item
        const pinned = readStudioSourceGrid(tracksById.get(item.id ?? ''))
        const availableGrid =
          pinned && next && studioSourceGridRevision(pinned) !== studioSourceGridRevision(next)
            ? next
            : undefined
        if (!item.availableGrid && !availableGrid) return item
        if (
          item.availableGrid &&
          availableGrid &&
          studioSourceGridRevision(item.availableGrid) === studioSourceGridRevision(availableGrid)
        )
          return item
        return { ...item, availableGrid, availableStructure: undefined }
      })
      if (patched.some((item, index) => item !== items[index])) ctx.mixtapeRawItems.value = patched
      return
    }
    const hasTimeBasisOffsetMs =
      typeof eventPayload?.timeBasisOffsetMs === 'number' &&
      Number.isFinite(eventPayload.timeBasisOffsetMs)
    const timeBasisOffsetMs = hasTimeBasisOffsetMs
      ? ctx.normalizeFirstBeatMs(eventPayload?.timeBasisOffsetMs)
      : undefined
    const hasBeatGridMapPayload = Object.prototype.hasOwnProperty.call(eventPayload, 'beatGridMap')
    const nextBeatGridMap = normalizeSongBeatGridMapV2(eventPayload?.beatGridMap, {
      allowSingleClip: true
    })
    const hasBeatGridMap = nextBeatGridMap !== null
    const shouldClearBeatGridMap = hasBeatGridMapPayload && eventPayload?.beatGridMap === null
    if (!hasTimeBasisOffsetMs && !hasBeatGridMapPayload) {
      return
    }
    let trackTouched = false
    const nextTracks = ctx.tracks.value.map((track) => {
      if (normalizeMixtapeComparePath(ctx, track.filePath) !== normalizedTargetPath) return track
      const currentTimeBasisOffsetMs = Number(track.timeBasisOffsetMs)
      const timeBasisOffsetChanged =
        hasTimeBasisOffsetMs &&
        (!Number.isFinite(currentTimeBasisOffsetMs) ||
          Math.abs(currentTimeBasisOffsetMs - Number(timeBasisOffsetMs)) > 0.001)
      const beatGridMapChanged =
        (hasBeatGridMap && track.beatGridMap?.signature !== nextBeatGridMap.signature) ||
        (shouldClearBeatGridMap && track.beatGridMap !== undefined)
      if (!timeBasisOffsetChanged && !beatGridMapChanged) {
        return track
      }
      trackTouched = true
      const nextTrack: MixtapeTrack = {
        ...track,
        ...(hasTimeBasisOffsetMs ? { timeBasisOffsetMs } : {}),
        ...(hasBeatGridMap ? { beatGridMap: nextBeatGridMap } : {})
      }
      if (shouldClearBeatGridMap) {
        delete nextTrack.beatGridMap
      }
      return nextTrack
    })
    if (trackTouched) {
      ctx.tracks.value = nextTracks
    }
    // Mixtape 项目只保留项目局部数据；歌曲网格更新只更新当前内存视图，
    // 不再回写到 item 的 infoJson 形成第二份事实源。
    const rawTouched = false
    if (trackTouched || rawTouched) {
      ctx.refreshMixtapeTrackDerivedUi()
    }
  }

  const handleSongGridBatchUpdated = (_e: unknown, eventPayloads: SongGridUpdatedPayload[]) => {
    if (!Array.isArray(eventPayloads) || eventPayloads.length === 0) return
    const activeTrackPaths = new Set(
      ctx.tracks.value
        .map((track) => normalizeMixtapeComparePath(ctx, track.filePath))
        .filter(Boolean)
    )
    if (activeTrackPaths.size === 0) return
    for (const eventPayload of eventPayloads) {
      const normalizedTargetPath = normalizeMixtapeComparePath(ctx, eventPayload?.filePath)
      if (!normalizedTargetPath || !activeTrackPaths.has(normalizedTargetPath)) continue
      handleSongGridUpdated(undefined, eventPayload)
    }
  }

  return {
    handleSongHotCuesUpdated,
    handleSongMemoryCuesUpdated,
    handleSongKeyUpdated,
    handleSongStructureUpdated,
    handleSongGridUpdated,
    handleSongGridBatchUpdated
  }
}
