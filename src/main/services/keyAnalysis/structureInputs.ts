import { parseFile } from 'music-metadata'
import { mainFilePathKey } from '../../filePathComparison'
import { resolveAudioTimeBasisOffsetMsForFile } from '../audioTimeBasisOffset'

type FileIdentity = { size: number; mtimeMs: number }

// Embedded tempo belongs to the audio asset. A clip's display BPM is derived from its grid.
const tagTempos = new Map<string, { identity: FileIdentity; value: Promise<number | undefined> }>()

async function readTrackTempo(filePath: string, identity: FileIdentity) {
  const key = mainFilePathKey(filePath)
  const cached = tagTempos.get(key)
  if (
    cached &&
    cached.identity.size === identity.size &&
    cached.identity.mtimeMs === identity.mtimeMs
  )
    return cached.value
  const value = parseFile(filePath, { skipCovers: true }).then(({ common }) => {
    const tempo = common.bpm
    return typeof tempo === 'number' && Number.isFinite(tempo) && tempo > 0 ? tempo : undefined
  })
  const entry = { identity, value }
  if (tagTempos.size >= 128) tagTempos.delete(tagTempos.keys().next().value!)
  tagTempos.set(key, entry)
  try {
    return await value
  } catch (error) {
    if (tagTempos.get(key) === entry) tagTempos.delete(key)
    throw error
  }
}

export async function structureSourceParameters(
  filePath: string,
  stat: FileIdentity,
  variableTempo: boolean
) {
  const [timeBasisOffsetMs, trackBpm] = await Promise.all([
    resolveAudioTimeBasisOffsetMsForFile(filePath, stat),
    variableTempo ? readTrackTempo(filePath, stat) : undefined
  ])
  return { timeBasisOffsetMs, trackBpm }
}
