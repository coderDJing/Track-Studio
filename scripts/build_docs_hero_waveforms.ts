// 将桌面端导出的两首曲目分析和统一波形打包为官网静音演示。
// pnpm exec tsx scripts/build_docs_hero_waveforms.ts <capture-directory>
// decks.json 按 A、B 顺序分别含 { song, durationSec, startSec }。
// deck-a.json、deck-b.json 分别为 unified-display-waveform-cache:batch 的 item.data，字节数组编码为 base64。
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { normalizeSongBeatGridMapV2 } from '../src/shared/songBeatGridMapV2'
import { normalizeSongStructureAnalysis } from '../src/shared/songStructure'
import { normalizeSongHotCues } from '../src/shared/hotCues'
import { normalizeSongMemoryCues } from '../src/shared/memoryCues'

const fields = [
  'height',
  'attack',
  'colorIndex',
  'colorLow',
  'colorMid',
  'colorHigh',
  'colorRed',
  'colorGreen',
  'colorBlue',
  'body',
  'overviewHeight'
] as const
const ids = ['deck-a', 'deck-b'] as const
const number = (value: unknown, label: string) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Invalid ${label}`)
  return value
}
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Expected an object')
  return value as Record<string, unknown>
}
const requiredText = (value: unknown, label: string) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Missing ${label}`)
  return value.trim()
}
const readJson = async (file: string): Promise<unknown> => JSON.parse(await readFile(file, 'utf8'))

const packDeck = async (dir: string, id: string, capture: unknown) => {
  const entry = record(capture)
  const source = record(entry.song)
  const data = record(await readJson(path.join(dir, `${id}.json`)))
  const duration = number(data.duration, 'duration')
  const detailRate = number(data.detailRate, 'detailRate')
  const overviewRate = number(data.overviewRate, 'overviewRate')
  const bodyRateDivisor = number(data.bodyRateDivisor, 'bodyRateDivisor')
  const startSec = number(entry.startSec, 'startSec')
  if (
    Math.abs(duration - number(entry.durationSec, 'durationSec')) > 1 ||
    startSec < 0 ||
    startSec >= duration
  ) {
    throw new Error(`${id}: waveform duration or starting position does not match`)
  }
  const detailFrames = Math.ceil(duration * detailRate)
  const buffers = fields.map((field) => {
    const bytes = Buffer.from(requiredText(data[field], field), 'base64')
    const expected =
      field === 'body'
        ? Math.ceil(detailFrames / bodyRateDivisor)
        : field === 'overviewHeight'
          ? Math.ceil(duration * overviewRate)
          : detailFrames
    if (bytes.length !== expected)
      throw new Error(`${id}.${field}: expected ${expected} bytes, got ${bytes.length}`)
    return bytes
  })
  const binary = Buffer.concat(buffers)
  const waveformHash = createHash('sha256').update(binary).digest('hex').slice(0, 16)
  const beatGridMap = normalizeSongBeatGridMapV2(source.beatGridMap, {
    durationSec: duration,
    allowSingleClip: true
  })
  if (!beatGridMap) throw new Error(`${id}: missing or invalid desktop beat grid`)
  const songStructure = normalizeSongStructureAnalysis(source.songStructure)
  if (source.songStructure && !songStructure)
    throw new Error(`${id}: invalid desktop song structure`)
  const fileName = path.win32.basename(requiredText(source.fileName, 'fileName'))
  const fileFormat = path.extname(fileName).slice(1).toUpperCase()
  const song = {
    fileName,
    fileFormat,
    title: requiredText(source.title, 'title'),
    artist: requiredText(source.artist, 'artist'),
    album: typeof source.album === 'string' ? source.album : undefined,
    duration: requiredText(source.duration, 'duration'),
    key: typeof source.key === 'string' ? source.key : undefined,
    energyScore: source.energyScore == null ? undefined : number(source.energyScore, 'energyScore'),
    timeBasisOffsetMs:
      source.timeBasisOffsetMs == null
        ? undefined
        : number(source.timeBasisOffsetMs, 'timeBasisOffsetMs'),
    beatGridMap,
    songStructure,
    hotCues: normalizeSongHotCues(source.hotCues, duration),
    memoryCues: normalizeSongMemoryCues(source.memoryCues, duration)
  }
  const manifest = {
    file: `${id}.bin`,
    waveformHash,
    version: number(data.version, 'version'),
    parameterVersion: number(data.parameterVersion, 'parameterVersion'),
    duration,
    sampleRate: number(data.sampleRate, 'sampleRate'),
    detailRate,
    overviewRate,
    bodyRateDivisor,
    fields,
    lengths: buffers.map((buffer) => buffer.length)
  }
  return {
    id,
    binary,
    manifest,
    track: { id, waveformHash, durationSec: duration, startSec, song }
  }
}

const main = async () => {
  const dir = process.argv[2]
  if (!dir) throw new Error('Pass the directory containing the desktop analysis export')
  const captures = await readJson(path.join(dir, 'decks.json'))
  if (!Array.isArray(captures) || captures.length !== 2)
    throw new Error('Expected two desktop tracks')
  const decks = await Promise.all(ids.map((id, index) => packDeck(dir, id, captures[index])))
  const outputDir = 'docs/public/assets/unified-waveforms'
  for (const deck of decks) await writeFile(path.join(outputDir, deck.manifest.file), deck.binary)
  await writeFile(
    path.join(outputDir, 'manifest.json'),
    JSON.stringify(Object.fromEntries(decks.map((deck) => [deck.id, deck.manifest])), null, 2) +
      '\n'
  )
  await writeFile(
    'docs/.vitepress/theme/app/desktopDecks.json',
    JSON.stringify(
      decks.map((deck) => deck.track),
      null,
      2
    ) + '\n'
  )
}

void main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
