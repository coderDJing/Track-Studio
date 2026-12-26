import { orderedUsbEntries, resolveUsbRemoval, usbMemberPermutation } from './usbPlaylistMembers'
import type {
  PioneerUsbLibraryType,
  PioneerUsbWriteOperation
} from '../../../shared/pioneerUsbWrite'
import {
  emptyUsbMutation,
  type UsbLibraryMutation,
  type UsbLibrarySnapshot,
  type UsbPlaylistRecord
} from './usbWriteModel'

export type UsbSnapshotMap = Partial<Record<PioneerUsbLibraryType, UsbLibrarySnapshot>>
export type UsbMutationMap = Partial<Record<PioneerUsbLibraryType, UsbLibraryMutation>>

/** Internal cleanup only. Independent catalogs need not use the same IDs. */
export function planCleanupUnassigned(snapshots: UsbSnapshotMap, paths: ReadonlySet<string>) {
  const result: UsbMutationMap = {}
  const matched = new Set<string>()
  for (const type of ['deviceLibrary', 'oneLibrary'] as const) {
    const catalog = snapshots[type]
    if (!catalog) continue
    const mutation = emptyUsbMutation()
    const seen = new Set<string>()
    const used = new Set(catalog.entries.map((row) => row.trackId))
    for (const id of catalog.protectedTrackIds ?? []) used.add(id)
    for (const track of catalog.tracks) {
      const key = usbPathKey(track.filePath)
      if (!paths.has(key)) continue
      if (used.has(track.id) || seen.has(key))
        throw new Error('曲目已有引用或归属不明确，请重新扫描')
      matched.add(key)
      seen.add(key)
      mutation.deleteTrackIds.push(track.id)
    }
    if (mutation.deleteTrackIds.length) result[type] = mutation
  }
  if (!matched.size || matched.size !== paths.size) throw new Error('设备曲目已变化，请重新扫描')
  return result
}

export const usbPathKey = (value: string): string => {
  const parts = value.replace(/\\/g, '/').split('/').filter(Boolean)
  if (parts.some((part) => part === '..' || part === '.')) throw new Error('设备路径包含非法目录')
  return parts.join('/').toLowerCase()
}

const playlistKey = (snapshot: UsbLibrarySnapshot, id: number): string => {
  const segments: string[] = []
  const seen = new Set<number>()
  let current = id
  while (current) {
    if (seen.has(current)) throw new Error('歌单树包含循环引用')
    seen.add(current)
    const node = snapshot.playlists.find((item) => item.id === current)
    if (!node) throw new Error(`找不到歌单 ${current}`)
    segments.unshift(`${node.isFolder ? 'folder' : 'playlist'}:${JSON.stringify(node.name)}`)
    current = node.parentId
  }
  return JSON.stringify(segments)
}

const descendants = (snapshot: UsbLibrarySnapshot, id: number): number[] => {
  const result = [id]
  for (let index = 0; index < result.length; index++) {
    for (const child of snapshot.playlists.filter((node) => node.parentId === result[index])) {
      if (result.includes(child.id)) throw new Error('歌单树包含循环引用')
      result.push(child.id)
    }
  }
  return result
}

const requirePlaylist = (snapshot: UsbLibrarySnapshot, id: number): UsbPlaylistRecord => {
  const node = snapshot.playlists.find((item) => item.id === id)
  if (!node) throw new Error(`找不到歌单 ${id}`)
  return node
}

const mapPlaylist = (source: UsbLibrarySnapshot, target: UsbLibrarySnapshot, id: number) => {
  if (source === target) return requirePlaylist(source, id).id
  const key = playlistKey(source, id)
  const matches = target.playlists.filter((node) => playlistKey(target, node.id) === key)
  if (matches.length !== 1) {
    throw new Error('两套曲库的歌单无法唯一对应，请先用 rekordbox 同步曲库')
  }
  return matches[0].id
}

/** Build concrete mutations from fresh disk snapshots, never from a view cache. */
export const planUsbWrite = (
  snapshots: UsbSnapshotMap,
  sourceType: PioneerUsbLibraryType,
  operation: PioneerUsbWriteOperation,
  unified = false
): UsbMutationMap => {
  if (operation.kind === 'delete-history') throw new Error('演出历史必须使用专用删除流程')
  const source = snapshots[sourceType]
  if (!source) throw new Error('所选曲库不存在')
  const sourceTracks = new Map(source.tracks.map((t) => [t.id, t]))
  const requireTrack = (id: number) => {
    const track = sourceTracks.get(id)
    if (!track?.filePath) throw new Error(`找不到曲目 ${id} 或音频路径为空`)
    return track
  }
  const result: UsbMutationMap = {}
  const candidatePaths = new Set<string>()
  if ('trackIds' in operation) {
    if (
      !operation.trackIds.length ||
      (operation.kind !== 'reorder' &&
        operation.kind !== 'remove-from-playlist' &&
        new Set(operation.trackIds).size !== operation.trackIds.length)
    ) {
      throw new Error('曲目选择为空或包含重复曲目')
    }
    operation.trackIds.forEach(requireTrack)
    if (operation.kind === 'delete-tracks') {
      for (const id of operation.trackIds) {
        candidatePaths.add(usbPathKey(requireTrack(id).filePath))
      }
    }
  }
  if ('trackId' in operation) requireTrack(operation.trackId)
  if (operation.kind === 'set-track-attributes') {
    if (!operation.updates.length) throw new Error('曲目选择为空')
    const seen = new Set<number>()
    for (const item of operation.updates) {
      if (seen.has(item.trackId)) throw new Error('曲目选择包含重复曲目')
      seen.add(item.trackId)
      requireTrack(item.trackId)
    }
  }
  if ('playlistId' in operation) {
    const node = requirePlaylist(source, operation.playlistId)
    if (operation.kind === 'reorder' && operation.expectedPaths) {
      const expected = operation.expectedTrackIds
      const paths = operation.expectedPaths
      if (
        !expected ||
        operation.expectedPlaylistName !== node.name ||
        !Array.isArray(paths) ||
        paths.length !== expected.length ||
        expected.some((id, i) => usbPathKey(requireTrack(id).filePath) !== usbPathKey(paths[i]))
      )
        throw new Error('歌单或音频路径已变化，请重新排歌')
    }
    if (node.isFolder && operation.kind !== 'delete-playlist') throw new Error('请选择普通歌单')
  }
  for (const type of Object.keys(snapshots) as PioneerUsbLibraryType[]) {
    const snapshot = snapshots[type]!
    const mutation = emptyUsbMutation()
    const byPath = new Map<string, number | null>()
    if (snapshot !== source)
      for (const track of snapshot.tracks) {
        const key = usbPathKey(track.filePath)
        byPath.set(key, byPath.has(key) ? null : track.id)
      }
    const mapTrack = (id: number) => {
      const track = requireTrack(id)
      if (snapshot === source || unified) return id
      const match = byPath.get(usbPathKey(track.filePath))
      if (!match) throw new Error('两套曲库的曲目无法唯一对应，请先用 rekordbox 同步曲库')
      return match
    }
    const trackIds =
      'trackIds' in operation && operation.kind !== 'delete-tracks'
        ? operation.trackIds.map((id) => mapTrack(id))
        : []
    const playlistId =
      'playlistId' in operation
        ? unified
          ? requirePlaylist(snapshot, operation.playlistId).id
          : mapPlaylist(source, snapshot, operation.playlistId)
        : 0
    if (operation.kind === 'reorder' || operation.kind === 'remove-from-playlist') {
      const rows = orderedUsbEntries(snapshot.entries, playlistId)
      const expected = operation.expectedTrackIds
      if (
        expected &&
        (expected.length !== rows.length ||
          expected.some((id, i) => mapTrack(id) !== rows[i].trackId))
      )
        throw new Error('歌单内容或顺序已变化，请刷新后重试')
      if (operation.kind === 'remove-from-playlist' && operation.memberPositions && !expected)
        throw new Error('按位置移除需要核对完整歌单')
    }
    switch (operation.kind) {
      case 'reorder': {
        const entries = orderedUsbEntries(snapshot.entries, playlistId)
        usbMemberPermutation(
          entries.map((entry) => entry.trackId),
          trackIds,
          '歌单内容已变化或两套库的成员不一致，请刷新后重试'
        )
        mutation.reorders.push({ playlistId, trackIds })
        break
      }
      case 'add-to-playlist':
        mutation.additions.push({ playlistId, trackIds })
        break
      case 'remove-from-playlist': {
        const removal = { playlistId, trackIds, memberPositions: operation.memberPositions }
        resolveUsbRemoval(orderedUsbEntries(snapshot.entries, playlistId), removal)
        mutation.removals.push(removal)
        break
      }
      case 'delete-tracks':
        // The final path-based pass removes duplicate rows in either library too.
        break
      case 'delete-playlist': {
        mutation.deletePlaylistIds = descendants(snapshot, playlistId)
        if (operation.deleteExclusiveTracks) {
          for (const entry of snapshot.entries.filter((item) =>
            mutation.deletePlaylistIds.includes(item.playlistId)
          )) {
            const track = snapshot.tracks.find((item) => item.id === entry.trackId)
            if (!track) throw new Error('歌单包含失效曲目引用')
            candidatePaths.add(usbPathKey(track.filePath))
          }
        }
        break
      }
      case 'set-cues':
        mutation.cueUpdates.push({
          trackId: mapTrack(operation.trackId),
          hotCues: operation.hotCues,
          memoryCues: operation.memoryCues
        })
        break
      case 'shift-grid':
        mutation.gridUpdates.push({
          trackId: mapTrack(operation.trackId),
          offsetMs: operation.offsetMs
        })
        break
      case 'set-key':
        mutation.keyUpdates.push({
          trackId: mapTrack(operation.trackId),
          key: operation.key
        })
        break
      case 'set-energy-comment':
        mutation.commentUpdates.push({
          trackId: mapTrack(operation.trackId),
          commentTag: operation.commentTag
        })
        break
      case 'set-track-attributes':
        for (const item of operation.updates) {
          mutation.attributeUpdates.push({
            trackId: mapTrack(item.trackId),
            ...(item.rating !== undefined ? { rating: item.rating } : {}),
            ...(item.colorId !== undefined ? { colorId: item.colorId } : {})
          })
        }
        break
    }
    result[type] = mutation
  }
  if (candidatePaths.size) {
    for (const key of candidatePaths) {
      const referenced = Object.entries(snapshots).some(([type, snapshot]) => {
        const deletedPlaylists = result[type as PioneerUsbLibraryType]!.deletePlaylistIds
        return (
          snapshot!.tracks.some(
            (track) =>
              snapshot!.protectedTrackIds?.includes(track.id) && usbPathKey(track.filePath) === key
          ) ||
          snapshot!.entries.some(
            (entry) =>
              !deletedPlaylists.includes(entry.playlistId) &&
              snapshot!.tracks.some(
                (track) => track.id === entry.trackId && usbPathKey(track.filePath) === key
              )
          )
        )
      })
      if (operation.kind === 'delete-playlist' && referenced) continue
      for (const type of Object.keys(snapshots) as PioneerUsbLibraryType[]) {
        result[type]!.deleteTrackIds.push(
          ...snapshots[type]!.tracks.filter((track) => usbPathKey(track.filePath) === key).map(
            (track) => track.id
          )
        )
      }
    }
  }
  return result
}
