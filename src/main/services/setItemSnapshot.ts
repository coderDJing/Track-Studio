import type { ISongInfo } from '../../types/globals'
import { updateSetItemAnalysisSnapshot, type SetItemRecord } from '../setListDb'
import { copySetCues, readSetCues, withSetCues } from './setItemCues'
import { cuePathKey, type TrackedCues } from '../setLibrarySync/trackedCues'

export function parseSetItemAnalysisJson(raw: unknown): Partial<ISongInfo> | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed as Partial<ISongInfo>
  } catch {
    return null
  }
}

export function persistSetAnalysisSnapshotIfChanged(
  item: SetItemRecord,
  snapshot: Record<string, unknown> | null
) {
  const cues = readSetCues(item.analysisJson)
  if (cues) snapshot = withSetCues(snapshot, cues)
  const nextJson = snapshot ? JSON.stringify(snapshot) : ''
  if (String(item.analysisJson || '') === nextJson) return
  if (updateSetItemAnalysisSnapshot(item.id, snapshot, item.analysisJson ?? null))
    item.analysisJson = nextJson || null
}

export function applySetItemCues(
  song: ISongInfo,
  item: SetItemRecord,
  trackedFiles: Record<string, TrackedCues>,
  signature: string | null,
  persist: boolean
) {
  const cues = readSetCues(item.analysisJson)
  if (cues) {
    song.hotCues = cues.hotCues
    song.memoryCues = cues.memoryCues
    return
  }
  if (!signature) return
  const tracked = trackedFiles[cuePathKey(song.filePath)]
  const current = tracked?.signature === signature ? tracked : undefined
  if (current?.hotCues) song.hotCues = current.hotCues
  if (current?.memoryCues) song.memoryCues = current.memoryCues
  if (persist) {
    const fields = parseSetItemAnalysisJson(item.analysisJson)
    persistSetAnalysisSnapshotIfChanged(
      item,
      withSetCues({ ...fields }, copySetCues(song, current?.setSyncHotCueEdit))
    )
  }
}
