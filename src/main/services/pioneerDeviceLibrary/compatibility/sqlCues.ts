import type { ISongHotCue, ISongMemoryCue } from '../../../../types/globals'
import { setImmediate } from 'node:timers/promises'
import type { UsbOneLibraryDatabase, UsbOneLibraryRow } from '../usbOneLibraryConnection'
import type { LibraryData } from './read'

export type NativeCues = { hotCues: ISongHotCue[]; memoryCues: ISongMemoryCue[] }

// Bank List kind 101 belongs to an independent bank, not a song's Hot Cues.
export function collectSlot(data: LibraryData, id: number, kind: number) {
  if (!Number.isInteger(kind) || kind < 1 || kind > 8) return
  const entry = data.tracks.get(id)?.entry
  if (!entry) return
  const slots = (entry.hotCueSlots ??= [])
  if (!slots.includes(kind - 1)) slots.push(kind - 1)
}

export async function loadSqlCues(
  db: UsbOneLibraryDatabase,
  data: LibraryData,
  signal: AbortSignal,
  selected?: Set<string>
) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cue'").get()) return
  if (!selected) {
    const rows = db.prepare('SELECT content_id, kind FROM cue WHERE kind BETWEEN 1 AND 8').all()
    for (const row of rows) collectSlot(data, Number(row.content_id), Number(row.kind))
    return
  }
  const ids = [...data.tracks.values()]
    .filter((r) => selected.has(r.id))
    .map((r) => r.entry.trackId)
  for (let i = 0; i < ids.length; i += 512) {
    await setImmediate(undefined, { signal })
    const chunk = ids.slice(i, i + 512)
    const rows = db
      .prepare(
        'SELECT * FROM cue WHERE kind != 101 AND content_id IN (' +
          chunk.map(() => '?').join(',') +
          ') ORDER BY cue_id'
      )
      .all(...chunk)
    readNativeRows(data, rows)
  }
}

export function readNativeRows(data: LibraryData, rows: UsbOneLibraryRow[]) {
  for (const row of rows) {
    const media = data.tracks.get(Number(row.content_id))
    if (!media) continue
    const kind = Number(row.kind),
      begin = Number(row.inUsec),
      end = Number(row.outUsec)
    const isLoop = end > begin
    if (
      !Number.isInteger(kind) ||
      kind < 0 ||
      kind > 8 ||
      !Number.isSafeInteger(begin) ||
      begin < 0 ||
      !Number.isSafeInteger(end) ||
      (!isLoop && end !== -1 && end !== begin && end !== 0)
    ) {
      media.entry.ambiguous = true
      continue
    }
    const cue = {
      source: 'rekordbox',
      sec: begin / 1e6,
      isLoop,
      ...(isLoop ? { loopEndSec: end / 1e6 } : {}),
      ...(isLoop && Number(row.beatLoopNumerator) > 0 && Number(row.beatLoopDenominator) > 0
        ? {
            loopNumerator: Number(row.beatLoopNumerator),
            loopDenominator: Number(row.beatLoopDenominator)
          }
        : {}),
      ...(row.cueComment ? { comment: String(row.cueComment) } : {}),
      ...(row.colorTableIndex != null ? { colorIndex: Number(row.colorTableIndex) } : {})
    }
    const native: NativeCues = media.native ?? { hotCues: [], memoryCues: [] }
    if (kind === 0) {
      if (native.memoryCues.length >= 10) media.entry.ambiguous = true
      else
        native.memoryCues.push({
          ...cue,
          order: native.memoryCues.length,
          activeLoop: isLoop && Number(row.isActiveLoop) === 1
        })
    } else {
      if (native.hotCues.some((c) => c.slot === kind - 1)) media.entry.ambiguous = true
      else native.hotCues.push({ ...cue, slot: kind - 1 })
    }
    media.native = native
  }
}
