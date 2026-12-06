import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  mashupPitchLimits,
  usableMatchPhrase,
  type LibraryBackingRequest,
  type WindowStem
} from '../../shared/mixtapeLibraryMatch'
import { phraseChroma, choosePhrasePitch, stereoTonalPcm } from '../../shared/mixtapePhraseHarmony'
import { resolveBundledFfmpegPath } from '../ffmpeg'
import { runProcess } from './mixtapeStemSeparationShared'

export async function searchPhrasePitch(
  req: LibraryBackingRequest,
  dir: string,
  paths: Record<WindowStem, string>,
  input: (file: string) => string[],
  signal?: AbortSignal
) {
  const search = req.pitchSearch
  if (!search) return undefined
  const seconds = (req.end - req.start) / req.speed
  if (
    !req.analysis ||
    req.splitBacking ||
    req.continuation ||
    !mashupPitchLimits.some((n) => n === search.limit) ||
    !usableMatchPhrase(search, seconds)
  )
    throw Error('MIXTAPE_INVALID_PITCH_SEARCH')
  if (search.limit === 0) return { shift: 0, measured: false }
  const vocal = req.role === 'vocal'
  const output = join(dir, 'pitch-reference.pcm')
  await runProcess(
    resolveBundledFfmpegPath(),
    [
      '-v',
      'error',
      ...(vocal
        ? input(paths.vocal)
        : [
            ...input(paths.bass),
            ...input(paths.inst),
            '-filter_complex',
            '[0:a][1:a]amix=inputs=2:normalize=0'
          ]),
      '-ac',
      '2',
      '-ar',
      '8000',
      '-f',
      'f32le',
      output
    ],
    { signal }
  )
  const pcm = await readFile(output)
  const candidate = await phraseChroma(
    stereoTonalPcm(pcm),
    search.starts.map((t) => t * req.speed),
    req.end - req.start,
    () => signal?.aborted === true
  )
  return choosePhrasePitch(search.chroma, candidate, vocal, search.limit)
}
