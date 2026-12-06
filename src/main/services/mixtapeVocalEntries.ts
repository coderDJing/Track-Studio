import { mkdtemp, open, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { vocalFrameSec, readyMatchStems } from '../../shared/mixtapeLibraryMatch'
import { createVocalAnalysis } from '../../shared/mixtapeVocalTimbre'
import { FIXED_MIXTAPE_STEM_MODE } from '../../shared/mixtapeStemMode'
import { resolveMixtapeStemModelByProfile } from '../../shared/mixtapeStemProfiles'
import { resolveBundledFfmpegPath } from '../ffmpeg'
import { runProcess } from './mixtapeStemSeparationShared'
import { runStemSeparation } from './mixtapeStemSeparationRun'

type Stems = { vocalPath: string; instPath: string; drumsPath: string }
const rate = 12000
export { vocalFrameSec } from '../../shared/mixtapeLibraryMatch'
const samplesPerFrame = rate * vocalFrameSec
const cache = new Map<string, Float32Array>()

// Use the same vocal-versus-bleed measurement as the source phrase finder. Process
// the stereo stems in blocks, with a full FFT window even at block boundaries.
export async function measureVocalFrames(paths: Stems, dir: string, signal?: AbortSignal) {
  const pcm = join(dir, 'analysis.pcm')
  const inputs = [paths.vocalPath, paths.instPath, paths.drumsPath]
  const filters = inputs.map(
    (_, i) => `[${i}:a]aformat=sample_rates=${rate}:channel_layouts=stereo[s${i}]`
  )
  filters.push(
    '[s0][s1][s2]join=inputs=3:channel_layout=5.1:map=0.0-FL|0.1-FR|1.0-FC|1.1-LFE|2.0-BL|2.1-BR'
  )
  await runProcess(
    resolveBundledFfmpegPath(),
    [
      '-v',
      'error',
      ...inputs.flatMap((p) => ['-protocol_whitelist', 'file,pipe', '-i', p]),
      '-filter_complex',
      filters.join(';'),
      '-f',
      'f32le',
      pcm
    ],
    { signal }
  )
  const file = await open(pcm, 'r')
  try {
    const total = Math.floor((await file.stat()).size / 24)
    const levels = new Float32Array(Math.ceil(total / samplesPerFrame))
    const analyze = createVocalAnalysis()
    for (let frame = 0; frame < levels.length; frame += 64) {
      signal?.throwIfAborted()
      const count = Math.min(64, levels.length - frame)
      const first = Math.max(0, frame * samplesPerFrame - 1024)
      const end = Math.min(total, (frame + count) * samplesPerFrame + 1024)
      const bytes = Buffer.allocUnsafe((end - first) * 24)
      let read = 0
      while (read < bytes.length) {
        const { bytesRead } = await file.read(bytes, read, bytes.length - read, first * 24 + read)
        if (!bytesRead) throw Error('MIXTAPE_TRUNCATED_VOCAL_ANALYSIS')
        read += bytesRead
      }
      const pcm = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
      const channels = Array.from({ length: 6 }, (_, ch) => {
        const result = new Float32Array(end - first)
        for (let i = 0; i < result.length; i++) result[i] = pcm[6 * i + ch]
        return result
      })
      const stereo = (ch: number) => ({
        sampleRate: rate,
        numberOfChannels: 2,
        getChannelData: (i: number) => channels[ch + i]
      })
      const buffers = { vocal: stereo(0), inst: stereo(2), drums: stereo(4) }
      for (let i = 0; i < count; i++) {
        const sec = (frame + i + 0.5) * vocalFrameSec - first / rate
        levels[frame + i] = analyze(buffers, [sec])
      }
    }
    return levels
  } finally {
    await file.close()
  }
}

export async function songVocalFrames(
  filePath: string,
  info: Record<string, unknown>,
  signal?: AbortSignal
) {
  if (!isAbsolute(filePath)) throw Error('MIXTAPE_INVALID_FILE')
  const source = await stat(filePath)
  let stems = readyMatchStems(info)
  if (!stems) {
    const { getLibraryStemStatusSnapshot } = await import('./libraryStemSeparationService')
    const asset = await getLibraryStemStatusSnapshot(filePath, info.stemModel)
    if (
      asset.status === 'ready' &&
      asset.vocalPath &&
      asset.instPath &&
      asset.drumsPath &&
      asset.bassPath
    )
      stems = {
        vocal: asset.vocalPath,
        inst: asset.instPath,
        drums: asset.drumsPath,
        bass: asset.bassPath
      }
  }
  let paths = stems && { vocalPath: stems.vocal, instPath: stems.inst, drumsPath: stems.drums }
  const stamps =
    paths &&
    (await Promise.all(
      Object.values(paths).map(async (p) => {
        const s = await stat(p)
        return [p, s.size, s.mtimeMs]
      })
    ))
  const key = JSON.stringify([filePath, source.size, source.mtimeMs, stamps])
  signal?.throwIfAborted()
  const hit = cache.get(key)
  if (hit) return { levels: hit, stems }
  const dir = await mkdtemp(join(tmpdir(), 'frkb-vocal-entries-'))
  try {
    if (!paths) {
      const separated = await runStemSeparation({
        filePath,
        window: { directory: dir, preview: true },
        model: resolveMixtapeStemModelByProfile('quality'),
        stemMode: FIXED_MIXTAPE_STEM_MODE,
        signal
      })
      if (!separated.vocalPath || !separated.instPath || !separated.drumsPath)
        throw Error('MIXTAPE_WINDOW_STEMS_INCOMPLETE')
      paths = {
        vocalPath: separated.vocalPath,
        instPath: separated.instPath,
        drumsPath: separated.drumsPath
      }
    }
    const levels = await measureVocalFrames(paths, dir, signal)
    signal?.throwIfAborted()
    if (cache.size >= 40) cache.delete(cache.keys().next().value!)
    cache.set(key, levels)
    return { levels, stems }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
