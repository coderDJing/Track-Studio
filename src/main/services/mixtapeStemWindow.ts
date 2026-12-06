import { searchPhrasePitch } from './mixtapePhrasePitch'
import { readFile, mkdtemp, rm, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { tmpdir } from 'node:os'
import { resolveBundledFfmpegPath } from '../ffmpeg'
import { runProcess } from './mixtapeStemSeparationShared'
import { runStemSeparation } from './mixtapeStemSeparationRun'
import { FIXED_MIXTAPE_STEM_MODE } from '../../shared/mixtapeStemMode'
import { resolveMixtapeStemModelByProfile } from '../../shared/mixtapeStemProfiles'
import {
  WINDOW_SAMPLE_RATE,
  type LibraryBackingRequest,
  type WindowStem,
  type StemWindowRequest
} from '../../shared/mixtapeLibraryMatch'

type PCM = Record<WindowStem | 'original', Buffer>
const cached = new Map<string, PCM>()
const pending = new Map<string, Promise<PCM>>()
let size = 0
async function validate(req: StemWindowRequest) {
  if (
    !req ||
    typeof req.filePath !== 'string' ||
    !isAbsolute(req.filePath) ||
    !Number.isFinite(req.start) ||
    !Number.isFinite(req.end) ||
    (req.profile !== undefined && req.profile !== 'quality' && req.profile !== 'ultra') ||
    req.start < 0 ||
    req.end <= req.start ||
    req.end - req.start > 180
  )
    throw Error('MIXTAPE_INVALID_WINDOW')
  const info = await stat(req.filePath)
  if (!info.isFile()) throw Error('MIXTAPE_INVALID_FILE')
  return JSON.stringify([
    req.filePath,
    info.size,
    info.mtimeMs,
    req.start,
    req.end,
    req.profile ?? 'preview'
  ])
}
async function withinWindow<T>(
  req: StemWindowRequest,
  read: (dir: string, paths: Record<WindowStem, string>) => Promise<T>,
  signal?: AbortSignal
) {
  const dir = await mkdtemp(join(tmpdir(), 'frkb-stem-preview-'))
  const input = join(dir, 'window.wav'),
    ffmpeg = resolveBundledFfmpegPath()
  try {
    await runProcess(
      ffmpeg,
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        '-ss',
        String(req.start),
        '-i',
        req.filePath,
        '-t',
        String(req.end - req.start),
        '-vn',
        '-ac',
        '2',
        '-ar',
        String(WINDOW_SAMPLE_RATE),
        '-c:a',
        'pcm_f32le',
        input
      ],
      { signal }
    )
    const r = await runStemSeparation({
      filePath: input,
      window: { directory: dir, preview: !req.profile },
      signal,
      stemMode: FIXED_MIXTAPE_STEM_MODE,
      model: resolveMixtapeStemModelByProfile(req.profile ?? 'quality')
    })
    if (!r.instPath || !r.bassPath || !r.vocalPath || !r.drumsPath)
      throw Error('MIXTAPE_WINDOW_STEMS_INCOMPLETE')
    return await read(dir, {
      inst: r.instPath,
      bass: r.bassPath,
      vocal: r.vocalPath,
      drums: r.drumsPath
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
export async function readStemWindow(req: StemWindowRequest, signal?: AbortSignal) {
  const key = await validate(req)
  signal?.throwIfAborted()
  const hit = cached.get(key)
  if (hit) {
    cached.delete(key)
    cached.set(key, hit)
    return hit
  }
  const [file, sizeOnDisk, mtime] = JSON.parse(key)
  for (const [other, value] of [...cached.entries(), ...(signal ? [] : pending.entries())]) {
    const [path, bytes, modified, start, end, profile] = JSON.parse(other)
    if (
      profile !== (req.profile ?? 'preview') ||
      path !== file ||
      bytes !== sizeOnDisk ||
      modified !== mtime ||
      start > req.start ||
      end < req.end
    )
      continue
    const data = await value
    const from = Math.round((req.start - start) * WINDOW_SAMPLE_RATE) * 8
    const to = from + Math.round((req.end - req.start) * WINDOW_SAMPLE_RATE) * 8
    const slice = {} as PCM
    for (const stem of Object.keys(data) as (keyof PCM)[])
      slice[stem] = data[stem].subarray(from, to)
    return slice
  }
  const job = withinWindow(
    req,
    async (dir, paths) => {
      const result = {} as PCM
      const sources = { ...paths, original: join(dir, 'window.wav') }
      for (const stem of Object.keys(sources) as (keyof PCM)[]) {
        const pcm = join(dir, stem + '.pcm')
        await runProcess(
          resolveBundledFfmpegPath(),
          [
            '-v',
            'error',
            '-i',
            sources[stem],
            '-ac',
            '2',
            '-ar',
            String(WINDOW_SAMPLE_RATE),
            '-f',
            'f32le',
            pcm
          ],
          { signal }
        )
        result[stem] = await readFile(pcm)
      }
      return result
    },
    signal
  )
  if (!signal) pending.set(key, job)
  try {
    const result = await job
    const bytes = Object.values(result).reduce((n, b) => n + b.length, 0)
    if (bytes <= 96 * 1024 ** 2) {
      while (cached.size && size + bytes > 96 * 1024 ** 2) {
        const old = cached.keys().next().value as string
        const value = cached.get(old)!
        cached.delete(old)
        size -= Object.values(value).reduce((n, b) => n + b.length, 0)
      }
      const prior = cached.get(key)
      if (prior) size -= Object.values(prior).reduce((n, b) => n + b.length, 0)
      cached.set(key, result)
      size += bytes
    }
    return result
  } finally {
    if (!signal) pending.delete(key)
  }
}
function playbackTransform(shift: number, speed: number) {
  const pitch = 2 ** (shift / 12)
  return (
    'aresample=44100,asetrate=' +
    Math.round(44100 * pitch) +
    ',aresample=44100,atempo=' +
    speed / pitch
  )
}
export async function readLibraryBacking(req: LibraryBackingRequest, signal?: AbortSignal) {
  await validate(req)
  if (
    !Number.isInteger(req.shift) ||
    Math.abs(req.shift) > 6 ||
    !Number.isFinite(req.speed) ||
    req.speed < 0.75 ||
    req.speed > 1.35
  )
    throw Error('MIXTAPE_INVALID_MATCH')
  if (req.continuation) {
    const dir = await mkdtemp(join(tmpdir(), 'frkb-mashup-continuation-'))
    const output = join(dir, 'full.pcm')
    try {
      await runProcess(
        resolveBundledFfmpegPath(),
        [
          '-v',
          'error',
          '-protocol_whitelist',
          'file,pipe',
          '-ss',
          String(req.start),
          '-t',
          String(req.end - req.start),
          '-i',
          req.filePath,
          '-vn',
          '-af',
          playbackTransform(req.shift, req.speed),
          '-ac',
          '2',
          '-f',
          'f32le',
          output
        ],
        { signal }
      )
      return await readFile(output)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
  const render = async (dir: string, paths: Record<WindowStem, string>) => {
    const input = (source: string) => [
      '-protocol_whitelist',
      'file,pipe',
      ...(req.stems ? ['-ss', String(req.start), '-t', String(req.end - req.start)] : []),
      '-i',
      source
    ]
    const pitch = await searchPhrasePitch(req, dir, paths, input, signal)
    const transform = playbackTransform(pitch?.shift ?? req.shift, req.speed)
    const output = join(dir, 'backing.pcm')
    if (req.splitBacking) {
      const bass = join(dir, 'bass.pcm')
      await runProcess(
        resolveBundledFfmpegPath(),
        [
          '-v',
          'error',
          ...input(paths.drums),
          ...input(paths.inst),
          ...input(paths.bass),
          '-filter_complex',
          '[0:a][1:a]amix=inputs=2:normalize=0,' + transform + '[bed];[2:a]' + transform + '[bass]',
          '-map',
          '[bed]',
          '-ac',
          '2',
          '-f',
          'f32le',
          output,
          '-map',
          '[bass]',
          '-ac',
          '2',
          '-f',
          'f32le',
          bass
        ],
        { signal }
      )
      return { bed: await readFile(output), bass: await readFile(bass) }
    }
    const vocal = req.role === 'vocal'
    const sources = vocal ? [paths.vocal] : [paths.drums, paths.bass, paths.inst]
    const measure = req.analysis && !vocal
    if (measure) sources.push(paths.vocal)
    const args = sources.flatMap(input)
    const tonal = join(dir, 'tonal.pcm')
    const reference = join(dir, 'reference.pcm')
    let referenceFilter = '[3:a]' + transform + '[reference]'
    const entryPath = join(dir, 'vocal-entry.pcm')
    if (req.vocalEntrySec !== undefined) {
      const seconds = (req.end - req.start) / req.speed
      if (
        !measure ||
        !Number.isFinite(req.vocalEntrySec) ||
        req.vocalEntrySec < 0 ||
        req.vocalEntrySec > seconds + 0.00001
      )
        throw Error('MIXTAPE_INVALID_MATCH')
      const first = Math.round(req.vocalEntrySec * WINDOW_SAMPLE_RATE)
      const end = Math.max(first + 1, Math.ceil(seconds * WINDOW_SAMPLE_RATE))
      referenceFilter =
        '[3:a]' +
        transform +
        ',aformat=channel_layouts=stereo,asplit[reference][entry];[entry]apad,atrim=start_sample=' +
        first +
        ':end_sample=' +
        end +
        '[lastbeat]'
    }
    const filters = vocal
      ? '[0:a]' + transform + '[out]'
      : '[0:a][1:a][2:a]amix=inputs=3:normalize=0,' + transform + '[out]'
    const outputs = ['-map', '[out]', '-ac', '2', '-f', 'f32le', output]
    if (measure) {
      for (const [label, path] of [
        ['tonal', tonal],
        ['reference', reference]
      ])
        outputs.push(
          '-map',
          '[' + label + ']',
          '-ac',
          req.stereoAnalysis ? '2' : '1',
          '-ar',
          '8000',
          '-f',
          'f32le',
          path
        )
    }
    if (req.vocalEntrySec !== undefined)
      outputs.push('-map', '[lastbeat]', '-ac', '2', '-f', 'f32le', entryPath)
    await runProcess(
      resolveBundledFfmpegPath(),
      [
        '-v',
        'error',
        ...args,
        '-filter_complex',
        filters +
          (measure
            ? ';[1:a][2:a]amix=inputs=2:normalize=0,' + transform + '[tonal];' + referenceFilter
            : ''),
        ...outputs
      ],
      { signal }
    )
    const pcm = await readFile(output)
    return req.analysis
      ? {
          pcm,
          ...(pitch && { pitch }),
          ...(req.vocalEntrySec !== undefined && { vocalEntry: await readFile(entryPath) }),
          ...(measure && { tonal: await readFile(tonal), reference: await readFile(reference) })
        }
      : pcm
  }
  if (!req.stems) return withinWindow(req, render, signal)
  for (const key of ['vocal', 'inst', 'bass', 'drums'] as const) {
    if (typeof req.stems[key] !== 'string' || !isAbsolute(req.stems[key]))
      throw Error('MIXTAPE_INVALID_FILE')
  }
  const dir = await mkdtemp(join(tmpdir(), 'frkb-mashup-stems-'))
  try {
    return await render(dir, req.stems)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
