import { mainFilePathKey } from '../filePathComparison'
import { listMixtapeItems } from '../mixtapeDb'
import { isMixtapeStudioProject } from '../mixtapeProjectTempoDb'
import { measureCachedAudioLoudness } from './audioLoudnessCache'

export async function measureStudioProjectLoudness(playlistId: string, filePaths: string[]) {
  if (!isMixtapeStudioProject(playlistId)) throw new Error('MIXTAPE_STUDIO_PROJECT_UNAVAILABLE')
  const audio = new Map(
    listMixtapeItems(playlistId).map(({ filePath }) => [mainFilePathKey(filePath), filePath])
  )
  const requested = [...new Set(filePaths.filter((path) => typeof path === 'string'))]
  return Promise.all(
    requested.map(async (alias) => {
      const filePath = audio.get(mainFilePathKey(alias))
      if (!filePath) throw new Error('MIXTAPE_LOUDNESS_INVALID_FILE')
      const measured = await measureCachedAudioLoudness(filePath)
      return {
        filePath: alias,
        lufs: measured && Number.isFinite(measured.integratedLufs) ? measured.integratedLufs : null
      }
    })
  )
}
