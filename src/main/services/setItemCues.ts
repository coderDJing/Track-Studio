import { normalizeSongHotCues } from '../../shared/hotCues'
import { normalizeSongMemoryCues } from '../../shared/memoryCues'
import type { ISongHotCue, ISongMemoryCue } from '../../types/globals'
import { mainFilePathKey } from '../filePathComparison'
import { getLibraryDb } from '../libraryDb'
import { resolveSetItemAbsPath } from './setCustody'

type CueSource = { hotCues?: unknown; memoryCues?: unknown }
export type SetItemCues = {
  hotCues: ISongHotCue[]
  memoryCues: ISongMemoryCue[]
  setSyncHotCueEdit?: string
}

// Both arrays, including an explicit empty pair, belong to this occurrence of the track.
// Legacy snapshots had optional file-level cues and no setCues field.
export function copySetCues(source?: CueSource | null, edit?: string): SetItemCues {
  return {
    hotCues: normalizeSongHotCues(source?.hotCues),
    memoryCues: normalizeSongMemoryCues(source?.memoryCues),
    ...(edit ? { setSyncHotCueEdit: edit } : {})
  }
}

export function withSetCues(snapshot: Record<string, unknown> | null, cues: SetItemCues) {
  const fields = { ...snapshot }
  delete fields.hotCues
  delete fields.memoryCues
  return { ...fields, setCues: cues }
}

export function readSetCues(json: string | null | undefined): SetItemCues | undefined {
  if (!json) return
  try {
    const cues = JSON.parse(json)?.setCues
    if (cues && Array.isArray(cues.hotCues) && Array.isArray(cues.memoryCues))
      return cues as SetItemCues
  } catch {
    // A malformed legacy snapshot is rebuilt from the current track on load.
  }
}

// Keep read, validation and update synchronous. A stale deck must never edit the
// original file or another item after a remove, relink or library switch.
export function getSetItemCues(id: string, filePath: string): SetItemCues {
  const row = getLibraryDb()
    ?.prepare<{ file_path: string; analysis_json: string | null }>(
      'SELECT file_path, analysis_json FROM set_items WHERE id = ?'
    )
    .get(id)
  if (!row || mainFilePathKey(resolveSetItemAbsPath(row.file_path)) !== mainFilePathKey(filePath))
    throw new Error('SET item changed')
  const cues = readSetCues(row.analysis_json)
  if (!cues) throw new Error('SET item cues not initialized')
  return cues
}

export function saveSetItemCues(id: string, cues: SetItemCues) {
  const result = getLibraryDb()
    ?.prepare(
      "UPDATE set_items SET analysis_json=json_set(analysis_json, '$.setCues', json(?)) WHERE id=?"
    )
    .run(JSON.stringify(cues), id)
  if (!result?.changes) throw new Error('SET item cue write failed')
}
