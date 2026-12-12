import { getLibraryDb } from '../libraryDb'
import { accessMixtapeSampleClips } from '../mixtapeProjectTempoDb'
import { saveMixtapeTempoEdit } from './mixtapeArrangement'
import type { MixtapeArrangementSnapshot } from '../../shared/mixtapeArrangement'

export type StudioLibraryOrderSetup = MixtapeArrangementSnapshot & {
  expectedTempo: string
  expectedLayout: string
}
export function commitStudioLibraryOrder(
  payload: Parameters<typeof accessMixtapeSampleClips>[0],
  setup: StudioLibraryOrderSetup
) {
  const db = getLibraryDb()
  if (!db) throw Error('MIXTAPE_SAMPLE_PROJECT_UNAVAILABLE')
  return db.transaction(() => {
    saveMixtapeTempoEdit({ ...setup, playlistId: payload.playlistId })
    return accessMixtapeSampleClips(payload)
  })()
}
