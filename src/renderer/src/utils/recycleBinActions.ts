import { RendererFilePathSet } from '@renderer/utils/filePathComparison'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import confirm from '@renderer/components/confirmDialog'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import type { DjSourceRecyclePlan } from '@shared/djSourceRecycle'

export type DeleteSummary = {
  total?: number
  success?: number
  failed?: number
  skipped?: number
  retained?: number
  recycledCount?: number
  error?: string
  removedPaths?: string[]
}

type EmptyRecycleBinJobStart = {
  accepted?: unknown
  jobId?: unknown
}

type EmptyRecycleBinJobCompletion = {
  jobId?: unknown
  summary?: unknown
}

export const normalizeDeleteSummary = (summary: unknown): DeleteSummary => {
  const payload = summary && typeof summary === 'object' ? (summary as DeleteSummary) : {}
  return {
    ...(typeof payload.error === 'string' ? { error: payload.error } : {}),
    total: Number(payload.total || 0),
    success: Number(payload.success || 0),
    failed: Number(payload.failed || 0),
    ...(typeof payload.skipped === 'number' ? { skipped: payload.skipped } : {}),
    ...(typeof payload.retained === 'number' ? { retained: payload.retained } : {}),
    ...(typeof payload.recycledCount === 'number' ? { recycledCount: payload.recycledCount } : {}),
    removedPaths: Array.isArray(payload.removedPaths) ? payload.removedPaths : []
  }
}

const createDeleteFailure = (paths: readonly string[], error: unknown): DeleteSummary => {
  const count = new RendererFilePathSet(paths).size
  return {
    total: count,
    success: 0,
    failed: count,
    removedPaths: [],
    error: error instanceof Error ? error.message : String(error)
  }
}

const notifyRecycleBinContentChanged = () => {
  try {
    emitter.emit('playlistContentChanged', { uuids: [RECYCLE_BIN_UUID] })
  } catch {}
}

export async function delSongsViaSend(
  payload:
    | {
        filePaths: string[]
        songListPath?: string
        sourceType?: string
        recyclePlan?: DjSourceRecyclePlan
      }
    | string[]
): Promise<DeleteSummary> {
  try {
    const summary = await window.electron.ipcRenderer.invoke('delSongsAwaitable', payload)
    const normalizedSummary = normalizeDeleteSummary(summary)
    if (Number(normalizedSummary.success || 0) > 0) {
      notifyRecycleBinContentChanged()
    }
    return normalizedSummary
  } catch (error) {
    return createDeleteFailure(Array.isArray(payload) ? payload : payload.filePaths, error)
  }
}

export async function permanentlyDelSongsViaSend(filePaths: string[]): Promise<DeleteSummary> {
  try {
    return normalizeDeleteSummary(
      await window.electron.ipcRenderer.invoke('permanentlyDelSongs', filePaths)
    )
  } catch (error) {
    return createDeleteFailure(filePaths, error)
  }
}

export function applyRecycleBinRemoval(
  runtime: ReturnType<typeof useRuntimeStore>,
  removedPaths: string[],
  playlistUuids: string[] = []
) {
  if (removedPaths.length === 0 && playlistUuids.length === 0) return
  if (removedPaths.length > 0) {
    emitter.emit('songsRemoved', { listUUID: RECYCLE_BIN_UUID, paths: removedPaths })
    const { playingData } = runtime
    if (playingData.playingSongListUUID === RECYCLE_BIN_UUID) {
      const removed = new RendererFilePathSet(removedPaths)
      playingData.playingSongListData = playingData.playingSongListData.filter(
        (song) => !removed.has(song.filePath)
      )
      if (playingData.playingSong && removed.has(playingData.playingSong.filePath)) {
        playingData.playingSong = null
      }
    }
  }
  emitter.emit('playlistContentChanged', { uuids: [RECYCLE_BIN_UUID, ...playlistUuids] })
}

export async function emptyRecycleBin(runtime: ReturnType<typeof useRuntimeStore>) {
  if (runtime.isProgressing) {
    await confirm({
      title: t('dialog.hint'),
      content: [t('import.waitForTask')],
      confirmShow: false
    })
    return
  }

  const res = await confirm({
    title: t('recycleBin.confirmEmpty'),
    confirmText: t('recycleBin.emptyRecycleBin'),
    content: [t('tracks.deleteHint')],
    confirmOnEnter: false
  })
  if (res !== 'confirm') return

  if (runtime.isProgressing) {
    await confirm({
      title: t('dialog.hint'),
      content: [t('import.waitForTask')],
      confirmShow: false
    })
    return
  }

  runtime.isProgressing = true
  try {
    let expectedJobId = ''
    const bufferedCompletions = new Map<string, unknown>()
    let resolveCompletion: (summary: unknown) => void = () => {}
    const completionPromise = new Promise<unknown>((resolve) => {
      resolveCompletion = resolve
    })
    const unsubscribe = window.electron.ipcRenderer.on(
      'recycle-bin:empty-completed',
      (_event, payload: EmptyRecycleBinJobCompletion) => {
        const completedJobId = typeof payload?.jobId === 'string' ? payload.jobId : ''
        if (!completedJobId) return
        if (!expectedJobId) {
          bufferedCompletions.set(completedJobId, payload.summary)
          return
        }
        if (completedJobId === expectedJobId) resolveCompletion(payload.summary)
      }
    )
    let deleteSummary: DeleteSummary
    try {
      const started = (await window.electron.ipcRenderer.invoke(
        'emptyRecycleBin'
      )) as EmptyRecycleBinJobStart
      expectedJobId = typeof started?.jobId === 'string' ? started.jobId : ''
      if (!expectedJobId) throw new Error('empty recycle bin job was not started')
      if (bufferedCompletions.has(expectedJobId)) {
        resolveCompletion(bufferedCompletions.get(expectedJobId))
      }
      deleteSummary = normalizeDeleteSummary(await completionPromise)
    } finally {
      unsubscribe()
    }

    applyRecycleBinRemoval(runtime, deleteSummary.removedPaths ?? [])
    if (!deleteSummary.removedPaths?.length) notifyRecycleBinContentChanged()

    const failed = deleteSummary.failed ?? 0
    if (failed || deleteSummary.error) {
      const content: string[] = []
      if (deleteSummary.success) {
        content.push(t('recycleBin.deleteSummarySuccess', { count: deleteSummary.success }))
      }
      if (failed) content.push(t('recycleBin.deleteSummaryFailed', { count: failed }))
      if (deleteSummary.error) content.push(deleteSummary.error)
      await confirm({
        title: t('recycleBin.progressFailed'),
        content,
        confirmShow: false,
        canCopyText: true
      })
    }
  } catch (error) {
    await confirm({
      title: t('recycleBin.progressFailed'),
      content: [error instanceof Error ? error.message : String(error)],
      confirmShow: false
    })
  } finally {
    runtime.isProgressing = false
  }
}
