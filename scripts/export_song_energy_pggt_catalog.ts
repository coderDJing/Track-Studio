import { readdirSync, realpathSync, statSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IAudioMetadata } from 'music-metadata'
import { auditInput, readEnergyLibrary } from './lib/songEnergyAudit'
import { hashEnergyBenchmarkAudio } from './lib/songEnergyBenchmarkInputs'

type Source = 'library' | 'demo'
type CatalogTrack = {
  sha256: string
  artist: string
  title: string
  duration: number
  spotifyId?: string
  source: Source
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

// Reports only select hashes. Paths, labels and metadata in them are never trusted.
export function scoredHashes(report: unknown, source: Source) {
  if (
    !isRecord(report) ||
    report.sampleRate !== 32000 ||
    (source === 'library' && report.gainDb !== 0) ||
    !Array.isArray(report.tracks) ||
    !report.tracks.length
  )
    throw new Error('无效的原曲评分报告')
  const hashes = new Set<string>()
  for (const row of report.tracks as unknown[]) {
    if (!isRecord(row) || typeof row.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(row.sha256))
      throw new Error('评分报告缺少合法音频 SHA-256')
    if (hashes.has(row.sha256)) throw new Error('评分报告包含重复音频')
    const scores = source === 'demo' ? row.original : row
    for (const version of [18, 19]) {
      const score = isRecord(scores) && scores['v' + version]
      if (
        !isRecord(score) ||
        score.version !== version ||
        typeof score.energy !== 'number' ||
        !Number.isFinite(score.energy) ||
        score.energy < 0 ||
        score.energy > 100
      )
        throw new Error('缺少原曲能量评分 v' + version)
    }
    hashes.add(row.sha256)
  }
  return hashes
}

function spotifyTrackId(native: IAudioMetadata['native']) {
  const ids = new Set<string>()
  for (const { id, value } of Object.values(native).flat()) {
    if (
      typeof value !== 'string' ||
      !/^(?:TXXX:)?spotify[ _-]?(?:track[ _-]?)?(?:id|uri|url)$/i.test(id)
    )
      continue
    const text = value.trim()
    const uri =
      /^(?:spotify:track:|https:\/\/open\.spotify\.com\/track\/)([a-zA-Z0-9]{22})(?:\?[^ ]*)?$/.exec(
        text
      )
    if (uri) ids.add(uri[1])
    else if (/id$/i.test(id) && /^[a-zA-Z0-9]{22}$/.test(text)) ids.add(text)
  }
  return ids.size === 1 ? [...ids][0] : undefined
}

export function catalogMetadata(
  artist: string | undefined,
  title: string | undefined,
  duration: number | undefined,
  native: IAudioMetadata['native']
) {
  const clean = (value?: string) => value?.trim().replace(/\s+/g, ' ')
  artist = clean(artist)
  title = clean(title)
  const pathOrUrl = /(?:[a-z]:[\\/]|\\\\|(?:^|\s)\/\S|:\/\/)/i
  if (
    !artist ||
    !title ||
    pathOrUrl.test(artist) ||
    pathOrUrl.test(title) ||
    duration === undefined ||
    !Number.isFinite(duration) ||
    duration <= 0
  )
    return null
  const spotifyId = spotifyTrackId(native)
  return { artist, title, duration, ...(spotifyId ? { spotifyId } : {}) }
}

export async function exportCatalog(audit: string, demo: string, output: string) {
  const libraryHashes = scoredHashes(JSON.parse(await readFile(audit, 'utf8')), 'library')
  const demoHashes = scoredHashes(JSON.parse(await readFile(demo, 'utf8')), 'demo')
  const { root, rows } = readEnergyLibrary()
  const out = join(realpathSync(dirname(output)), basename(output))
  const rel = relative(root, out)
  if (!isAbsolute(rel) && !rel.startsWith('..' + sep)) throw new Error('输出文件必须位于曲库外')

  const { parseFile } = await import('music-metadata')
  const tracks = new Map<string, CatalogTrack>()
  async function visit(path: string, hashes: Set<string>, source: Source) {
    const before = statSync(path)
    const sha256 = await hashEnergyBenchmarkAudio(path)
    if (!hashes.has(sha256) || tracks.has(sha256)) return
    const { common, format, native } = await parseFile(path, { skipCovers: true })
    const after = statSync(path)
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ino !== after.ino)
      throw new Error('读取期间文件发生变化')
    const metadata = catalogMetadata(common.artist, common.title, format.duration, native)
    if (metadata) tracks.set(sha256, { sha256, ...metadata, source })
  }
  for (const row of rows) {
    const candidate = auditInput(root, row)
    if (typeof candidate !== 'string') await visit(candidate.path, libraryHashes, 'library')
  }
  const demos = join(realpathSync('.'), 'resources', 'demoMusic')
  if (realpathSync(demos) !== demos) throw new Error('示例曲目录指向了其他位置')
  for (const file of readdirSync(demos, { withFileTypes: true })) {
    if (!file.isFile() || !/\.mp3$/i.test(file.name)) continue
    const path = join(demos, file.name)
    if (realpathSync(path) === path) await visit(path, demoHashes, 'demo')
  }
  const catalog = { tracks: [...tracks.values()] }
  if (!tracks.size) throw new Error('没有可关联的原曲')
  await writeFile(out, JSON.stringify(catalog, null, 2) + '\n', { flag: 'wx' })
  return {
    requested: new Set([...libraryHashes, ...demoHashes]).size,
    library: catalog.tracks.filter((t) => t.source === 'library').length,
    demo: catalog.tracks.filter((t) => t.source === 'demo').length,
    spotify: catalog.tracks.filter((t) => t.spotifyId).length
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.length !== 3)
    throw new Error(
      'pnpm exec tsx scripts/export_song_energy_pggt_catalog.ts <scores.json> <demo.json> <output.json>'
    )
  exportCatalog(args[0], args[1], args[2]).then(
    (summary) => process.stdout.write(JSON.stringify(summary) + '\n'),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : '曲目目录导出失败')
      process.exitCode = 1
    }
  )
}
