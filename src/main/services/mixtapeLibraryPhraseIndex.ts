import {
  mkdtemp,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile
} from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { dirname, join, isAbsolute } from 'node:path'
import { tmpdir } from 'node:os'
import { serialize, deserialize } from 'node:v8'
import { mainFilePathKey } from '../filePathComparison'
import { resolveBundledFfmpegPath } from '../ffmpeg'
import {
  computeLibraryStemSourceSignature,
  getLibraryStemCacheRootAbs
} from './libraryStemAssetStorage'
import { runProcess } from './mixtapeStemSeparationShared'
import { barGrid, type MatchGrid } from './mixtapeMatchPlacements'
import { measureVocalFrames } from './mixtapeVocalEntries'
import { measureBarBands, validBarBands } from '../../shared/mixtapePhraseBands'
import { barChroma } from '../../shared/mixtapePhraseHarmony'
import type { LibraryMatch } from '../../shared/mixtapeLibraryMatch'

import type { Bar, LibraryPhraseIndex } from './mixtapeIndexedPlacement'

type Stems = NonNullable<LibraryMatch['stems']>
export type PhraseAsset = { stems: Stems; signature?: string }
let coldAnalysis = Promise.resolve()
const version = 2

// Read each grid-aligned bar from disk; a long recording never needs to fit in RAM.
async function analyze(
  stems: Stems,
  grid: MatchGrid,
  dir: string,
  signal?: AbortSignal
): Promise<LibraryPhraseIndex> {
  const file = join(dir, 'tones.pcm')
  await runProcess(
    resolveBundledFfmpegPath(),
    [
      '-v',
      'error',
      ...[stems.vocal, stems.bass, stems.inst].flatMap((p) => [
        '-protocol_whitelist',
        'file,pipe',
        '-i',
        p
      ]),
      '-filter_complex',
      '[0:a]aformat=sample_rates=8000:channel_layouts=stereo[v];[1:a][2:a]amix=inputs=2:normalize=0,aformat=sample_rates=8000:channel_layouts=stereo[b];[v][b]join=inputs=2:channel_layout=quad:map=0.0-FL|0.1-FR|1.0-BL|1.1-BR',
      '-f',
      'f32le',
      file
    ],
    { signal }
  )
  const handle = await open(file, 'r')
  const bars: Bar[] = []
  let seconds = 0
  try {
    seconds = Math.floor((await handle.stat()).size / 16) / 8000
    const segments = barGrid({
      ...grid,
      seconds: Math.min(grid.seconds || seconds, seconds)
    }).segments
    for (const segment of segments)
      for (let i = 0; i < segment.count; i++) {
        signal?.throwIfAborted()
        const start = segment.first + i * segment.barSec,
          end = Math.min(start + segment.barSec, segment.end, seconds)
        const from = Math.round(start * 8000),
          count = Math.round(end * 8000) - from
        if (count <= 0) continue
        const data = Buffer.allocUnsafe(count * 16)
        let read = 0
        while (read < data.length) {
          const { bytesRead } = await handle.read(data, read, data.length - read, from * 16 + read)
          if (!bytesRead) throw Error('MIXTAPE_INCOMPLETE_PHRASE_INDEX')
          read += bytesRead
        }
        const values = new Float32Array(data.buffer, data.byteOffset, count * 4)
        const parts = Array.from({ length: 4 }, () => new Float32Array(count))
        for (let j = 0; j < count; j++)
          for (let ch = 0; ch < 4; ch++) parts[ch][j] = values[j * 4 + ch]
        const voice = { samples: parts[0], right: parts[1], rate: 8000 }
        const backing = { samples: parts[2], right: parts[3], rate: 8000 }
        const duration = count / 8000
        bars.push({
          start,
          end,
          vocal: barChroma(voice, 0, duration),
          backing: barChroma(backing, 0, duration),
          bands: measureBarBands(voice, backing, voice, 0, duration)
        })
      }
  } finally {
    await handle.close()
  }
  const levels = await measureVocalFrames(
    { vocalPath: stems.vocal, instPath: stems.inst, drumsPath: stems.drums },
    dir,
    signal
  )
  return { bars, levels, seconds }
}

async function stamp(files: string[]) {
  return Promise.all(
    files.map(async (file) => {
      if (!isAbsolute(file)) throw Error('MIXTAPE_INVALID_FILE')
      const f = await stat(file)
      if (!f.isFile()) throw Error('MIXTAPE_INVALID_FILE')
      return [mainFilePathKey(file), f.size, f.mtimeMs, f.ctimeMs]
    })
  )
}

function directory() {
  const root = getLibraryStemCacheRootAbs()
  return root && join(dirname(root), 'mashup-analysis')
}
export function phraseIndexName(file: string) {
  return createHash('sha256').update(mainFilePathKey(file)).digest('hex') + '.bin'
}
export async function savedPhraseIndexNames() {
  const dir = directory()
  if (!dir) return new Set<string>()
  const names = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return []
  })
  return new Set(names.filter((name) => /^[a-f0-9]{64}\.bin$/.test(name)))
}
async function cachedRecord(path: string) {
  const cached = await readFile(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (cached)
    try {
      return deserialize(cached)
    } catch {
      /* Ignore an incomplete or obsolete derived file. */
    }
}
export async function savedPhraseFile(name: string) {
  const dir = directory()
  if (!dir) return
  const record = await cachedRecord(join(dir, name))
  if (typeof record?.file === 'string' && phraseIndexName(record.file) === name)
    return record.file as string
}
export async function loadLibraryPhraseIndex(
  file: string,
  asset: PhraseAsset | undefined,
  grid: MatchGrid,
  signal?: AbortSignal
) {
  const dir = directory()
  if (!dir) return
  const path = join(dir, phraseIndexName(file))
  const files = asset
    ? [file, asset.stems.vocal, asset.stems.inst, asset.stems.bass, asset.stems.drums]
    : [file]
  const original = await stamp(files)
  const sourceAtVersion = (v: number) =>
    JSON.stringify([v, original[0], barGrid(grid).segments.map((s) => [s.first, s.end, s.barSec])])
  const source = sourceAtVersion(version)
  const identity = asset && JSON.stringify([asset.signature, original.slice(1)])
  signal?.throwIfAborted()
  async function readIndex() {
    const record = await cachedRecord(path)
    if (!record) return
    try {
      const index: LibraryPhraseIndex = record.index
      // Older analyses still identify the pitch when the session's stems have been cleared.
      // Upgrade them from audio the next time separated stems are available.
      const legacy = !asset && record.source === sourceAtVersion(1)
      if (
        (legacy || record.source === source) &&
        (!asset || record.identity === identity) &&
        Number.isFinite(index.seconds) &&
        index.seconds > 0 &&
        index.levels instanceof Float32Array &&
        Array.isArray(index.bars) &&
        index.bars.every(
          (bar) =>
            Number.isFinite(bar.start) &&
            Number.isFinite(bar.end) &&
            bar.end > bar.start &&
            (legacy || validBarBands(bar.bands)) &&
            [bar.vocal, bar.backing].every(
              (notes) =>
                notes === null ||
                (notes instanceof Float64Array &&
                  notes.length === 12 &&
                  notes.every(Number.isFinite))
            )
        )
      )
        return index
    } catch {
      /* Rebuild unreadable derived analysis from audio. */
    }
  }
  const cached = await readIndex()
  if (cached || !asset) return cached
  const previous = coldAnalysis
  let release!: () => void
  coldAnalysis = new Promise<void>((resolve) => {
    release = resolve
  })
  try {
    await previous
    signal?.throwIfAborted()
    if (JSON.stringify(await stamp(files)) !== JSON.stringify(original)) return
    const published = await readIndex()
    if (published) return published
    if (asset.signature && (await computeLibraryStemSourceSignature(file)) !== asset.signature)
      return
    signal?.throwIfAborted()
    const work = await mkdtemp(join(tmpdir(), 'frkb-phrase-index-'))
    const temp = path + '.' + randomUUID() + '.tmp'
    try {
      const index = await analyze(asset.stems, grid, work, signal)
      signal?.throwIfAborted()
      if (JSON.stringify(await stamp(files)) !== JSON.stringify(original)) return
      await mkdir(dir, { recursive: true })
      await writeFile(temp, serialize({ file, source, identity, index }))
      signal?.throwIfAborted()
      await rename(temp, path)
      return index
    } finally {
      await Promise.all([rm(work, { recursive: true, force: true }), rm(temp, { force: true })])
    }
  } finally {
    release()
  }
}
