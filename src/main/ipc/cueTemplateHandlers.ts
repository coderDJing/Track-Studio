import { ipcMain, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { getMetaValue } from '../libraryDb'
import { setImmediate } from 'node:timers/promises'
import { isCueTemplate } from '../../shared/cueTemplates'
import { cuePair, isAdditiveCueChange, sameCues } from '../../shared/cueOwnership'
import {
  unavailablePreview,
  type CueBatchRequest,
  type CueBatchResult,
  type CueDeckWrite,
  type CueTarget,
  type CueWrite
} from '../../shared/cueBatch'
import { withCueWriteLock } from '../services/cueWriteLock'
import { currentCueDb, cueTarget, readCueTrack, saveCueTrack } from '../services/cueTemplateStore'
import {
  clearCueChange,
  cueHistory,
  cueJournalKeys,
  recordCueChange,
  type CueUndoEntry
} from '../services/cueBatchJournal'
import { planCueBatchFromDisk } from '../services/cueBatchPlan'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'
import { cueSignature } from '../setLibrarySync/trackedCues'

let active: { sender: WebContents; id: string; canceled: boolean } | null = null

const checkRequest = (request: CueBatchRequest) => {
  if (!isCueTemplate(request?.template) || !['skip', 'update', 'fill'].includes(request.mode))
    throw new Error('Invalid cue template')
}

async function runBatch<T>(
  sender: WebContents,
  titleKey: string,
  items: T[],
  write: (item: T, index: number) => Promise<boolean>
): Promise<CueBatchResult> {
  assertLibraryMergeMutationAllowed()
  if (active) throw new Error('Another cue task is running')
  const job = { sender, id: 'cue-template-' + randomUUID(), canceled: false }
  active = job
  const result: CueBatchResult = { changed: 0, failed: 0, skipped: 0, canceled: false }
  let lastUpdate = 0
  const progress = (now: number, dismiss = false) => {
    if (sender.isDestroyed()) return
    sender.send('progressSet', {
      id: job.id,
      titleKey,
      now,
      total: items.length,
      cancelable: !dismiss,
      cancelChannel: 'song:cue-batch-cancel',
      cancelPayload: job.id,
      dismiss
    })
  }
  try {
    for (const [i, item] of items.entries()) {
      if (job.canceled || sender.isDestroyed()) {
        result.canceled = true
        break
      }
      if (Date.now() - lastUpdate >= 100) {
        lastUpdate = Date.now()
        progress(i)
        await setImmediate()
      }
      try {
        if (await write(item, result.changed)) result.changed++
        else result.skipped++
      } catch {
        result.failed++
      }
    }
    return result
  } finally {
    active = null
    progress(items.length, true)
  }
}

export function registerCueTemplateHandlers() {
  ipcMain.handle('song:cue-template-signature', async (_event, input: CueTarget) => {
    const source = await stat(cueTarget(input).filePath)
    if (!source.isFile()) throw new Error('Not a file')
    return cueSignature(source)
  })
  ipcMain.handle('song:cue-template-apply', async (_event, input: CueDeckWrite) => {
    assertLibraryMergeMutationAllowed()
    const target = cueTarget(input)
    const db = currentCueDb()
    return withCueWriteLock(target.filePath, async () => {
      const track = await readCueTrack(db, target)
      const next = cuePair(input.after)
      if (
        cueSignature(track.stat) !== input.signature ||
        !sameCues(track.before, cuePair(input.before)) ||
        !isAdditiveCueChange(track.before, next) ||
        !(await saveCueTrack(track, next))
      ) {
        throw new Error('Cue preview changed')
      }
      return next
    })
  })
  ipcMain.handle(
    'song:cue-batch-preview',
    async (_event, request: CueBatchRequest, tracks: CueTarget[]) => {
      checkRequest(request)
      if (!Array.isArray(tracks) || tracks.length > 50) throw new Error('Unexpected preview size')
      const db = currentCueDb()
      const rows = []
      for (const item of tracks) {
        try {
          const track = await readCueTrack(db, cueTarget(item))
          const plan = await planCueBatchFromDisk(track.song, cueSignature(track.stat), request)
          rows.push(plan.preview)
        } catch {
          rows.push(unavailablePreview())
        }
      }
      return rows
    }
  )
  ipcMain.handle(
    'song:cue-batch-apply',
    async (event, request: CueBatchRequest, tracks: CueWrite[]) => {
      checkRequest(request)
      if (!Array.isArray(tracks)) throw new Error('Invalid cue batch')
      const db = currentCueDb()
      const batchId = randomUUID()
      return runBatch(event.sender, 'cueBatch.applying', tracks, (item, index) => {
        const target = cueTarget(item)
        return withCueWriteLock(target.filePath, async () => {
          const track = await readCueTrack(db, target)
          const identity = cueSignature(track.stat)
          const { preview, next } = await planCueBatchFromDisk(track.song, identity, request)
          if (!preview.signature || preview.signature !== item.signature) return false
          return saveCueTrack(track, next, () =>
            recordCueChange(db, batchId, index, {
              target,
              identity,
              before: track.before,
              after: next
            })
          )
        })
      })
    }
  )
  ipcMain.handle('song:cue-batch-cancel', (event, id: string) => {
    if (active && active.id === id && active.sender === event.sender) active.canceled = true
  })
  ipcMain.handle('song:cue-batch-history', () => {
    return active ? null : cueHistory(currentCueDb())
  })
  ipcMain.handle('song:cue-batch-undo', (event, batchId: string) => {
    const db = currentCueDb()
    return runBatch(event.sender, 'cueBatch.undoing', cueJournalKeys(db, batchId), async (item) => {
      const raw = getMetaValue(db, item.key)
      if (!raw) return false
      const entry: CueUndoEntry = JSON.parse(raw)
      const target = cueTarget(entry.target)
      return withCueWriteLock(target.filePath, async () => {
        const track = await readCueTrack(db, target)
        if (cueSignature(track.stat) !== entry.identity || !sameCues(track.before, entry.after))
          return false
        return saveCueTrack(track, cuePair(entry.before), () => clearCueChange(db, item.key))
      })
    })
  })
}
