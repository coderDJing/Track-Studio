import { mainFilePathKey } from '../filePathComparison'
import { listMixtapeItems } from '../mixtapeDb'
import {
  enqueueKeyAnalysisList,
  isKeyAnalysisPathQueued,
  keyAnalysisEvents
} from './keyAnalysisQueue'
import { loadSharedSongGridDefinitions } from './sharedSongGrid'
import { pinFirstStudioSourceGrids } from './mixtapeStudioSourceGrid'

const GRID_WAIT_MS = 10 * 60 * 1000

function waitForLibraryAnalysis(filePaths: string[], senderSignal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const pending = new Set(filePaths.map((filePath) => mainFilePathKey(filePath)))
    const finish = () => {
      clearTimeout(timeout)
      senderSignal.removeEventListener('abort', finish)
      keyAnalysisEvents.off('analysis-stage-update', onStage)
      keyAnalysisEvents.off('analysis-job-skipped', onDone)
      resolve()
    }
    const onDone = (event?: { filePath?: string }) => {
      const filePath = event?.filePath
      if (!filePath || !pending.has(mainFilePathKey(filePath))) return
      // A waveform-only job can finish while its shared grid job is still queued.
      setImmediate(() => {
        if (
          !isKeyAnalysisPathQueued(filePath) &&
          pending.delete(mainFilePathKey(filePath)) &&
          !pending.size
        )
          finish()
      })
    }
    const onStage = (event?: { filePath?: string; stage?: string }) => {
      if (event?.stage === 'job-done' || event?.stage === 'job-error') onDone(event)
    }
    const timeout = setTimeout(finish, GRID_WAIT_MS)
    if (senderSignal.aborted) return finish()
    senderSignal.addEventListener('abort', finish, { once: true })
    keyAnalysisEvents.on('analysis-stage-update', onStage)
    keyAnalysisEvents.on('analysis-job-skipped', onDone)

    // The library queue reuses its existing work and skips up-to-date analysis at preparation.
    enqueueKeyAnalysisList(filePaths, 'medium', {
      source: 'foreground',
      preemptible: true,
      includeStructure: false
    })
    for (const filePath of filePaths) {
      if (!isKeyAnalysisPathQueued(filePath)) onDone({ filePath })
    }
  })
}

export async function resolveStudioMixtapeAnalysis(
  playlistId: string,
  requestedPaths: string[],
  senderSignal: AbortSignal
) {
  const requested = new Set(
    requestedPaths
      .filter((filePath) => typeof filePath === 'string')
      .map((filePath) => mainFilePathKey(filePath))
  )
  const filePaths = [
    ...new Set(
      listMixtapeItems(playlistId)
        .map(({ filePath }) => filePath)
        .filter((filePath) => requested.has(mainFilePathKey(filePath)))
    )
  ]
  const grids = await loadSharedSongGridDefinitions(filePaths)
  const missing = filePaths.filter((filePath) => !grids.has(filePath))
  if (missing.length && !senderSignal.aborted) {
    await waitForLibraryAnalysis(missing, senderSignal)
    if (!senderSignal.aborted) {
      for (const [filePath, grid] of await loadSharedSongGridDefinitions(missing))
        grids.set(filePath, grid)
    }
  }
  if (!senderSignal.aborted) pinFirstStudioSourceGrids(playlistId, grids)
  return {
    results: [...grids.values()],
    unresolved: filePaths.filter((filePath) => !grids.has(filePath)),
    unresolvedDetails: []
  }
}
