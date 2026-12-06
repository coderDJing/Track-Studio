import { stat } from 'node:fs/promises'
import { mainFilePathKey } from '../filePathComparison'
import { listMixtapeItems } from '../mixtapeDb'
import { isMixtapeStudioProject } from '../mixtapeProjectTempoDb'

type Loudness = number | null
type LoudnessCache = { signature: string; value: Promise<Loudness> }
const cached = new Map<string, LoudnessCache>()
const MAX_TRACKS = 1024

async function measure(filePath: string): Promise<Loudness> {
  const key = mainFilePathKey(filePath)
  const identity = async () => {
    const file = await stat(filePath)
    if (!file.isFile()) throw new Error('MIXTAPE_LOUDNESS_INVALID_FILE')
    return [file.size, file.mtimeMs, file.ctimeMs].join(':')
  }
  const signature = await identity()
  const existing = cached.get(key)
  if (existing?.signature === signature) return existing.value
  const native = require('rust_package') as {
    measureMixtapeLoudness(filePath: string): Promise<number | null | undefined>
  }
  const value = (async () => {
    const result = await native.measureMixtapeLoudness(filePath)
    if (signature !== (await identity())) throw new Error('MIXTAPE_LOUDNESS_FILE_CHANGED')
    return typeof result === 'number' && Number.isFinite(result) ? result : null
  })()
  const entry = { signature, value }
  cached.set(key, entry)
  try {
    return await value
  } catch (error) {
    if (cached.get(key) === entry) cached.delete(key)
    throw error
  } finally {
    if (cached.size > MAX_TRACKS) {
      const first = cached.keys().next().value
      if (first !== undefined) cached.delete(first)
    }
  }
}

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
      return { filePath: alias, lufs: await measure(filePath) }
    })
  )
}
