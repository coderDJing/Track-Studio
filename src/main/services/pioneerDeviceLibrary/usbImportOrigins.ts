import path from 'node:path'
import { audioIdentity, type MatchedAudio } from './usbImportIdentity'
import { numberField as n, type CatalogRow } from './usbCatalog'

export type CollectionSource = {
  file: string
  size: number
  masterDbId: number
  masterContentId: number
  information: number
  cue: number
  analysis: number
  dateCreated?: string
  dateAdded?: string
}

export type CollectionReader = (
  files: { file: string; size: number }[]
) => Promise<CollectionSource[]>

export const originKey = (db: number, song: number) => db + '/' + song
export const rowOrigin = (row: CatalogRow) =>
  originKey(n(row, 'masterDbId'), n(row, 'masterContentId'))
const ambiguous = 'rekordbox 收藏中有多条匹配的记录，请使用要导出的那一条收藏的原文件'
const exactKey = (file: string) =>
  process.platform === 'win32' ? path.normalize(file).toLowerCase() : path.normalize(file)
const nameKey = (file: string) => path.basename(file).normalize('NFC').toLowerCase()

function validDate(value?: string) {
  if (value === undefined) return true
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const stamp = Date.parse(value)
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value
}

function byPath(rows: CollectionSource[]) {
  const paths = new Map<string, CollectionSource[]>()
  for (const row of rows) {
    if (
      !path.isAbsolute(row.file) ||
      /^[\\/]{2}/.test(row.file) ||
      ![row.masterDbId, row.masterContentId, row.information, row.cue, row.analysis].every(
        (v) => Number.isSafeInteger(v) && v >= 0 && v <= 0xffffffff
      ) ||
      !validDate(row.dateCreated) ||
      !validDate(row.dateAdded) ||
      !row.masterDbId ||
      !row.masterContentId
    )
      throw new Error('rekordbox 收藏来源记录无效')
    const key = exactKey(row.file)
    const items = paths.get(key) ?? []
    items.push(row)
    paths.set(key, items)
  }
  return paths
}

// Prefer the actual collection path. A copy needs a complete audio match. An
// ambiguous copy cannot identify which record a future desktop export will use.
export async function bindImportSources(
  sources: MatchedAudio[],
  root: string,
  read: CollectionReader
) {
  const paths = byPath(
    await read(
      sources.flatMap((s) => [s.file, ...(s.aliases ?? [])].map((file) => ({ file, size: s.size })))
    )
  )
  const unresolved = new Map<string, MatchedAudio>()
  const claimed = new Set<string>()
  function bind(src: MatchedAudio, choices: CollectionSource[]) {
    if (choices.length !== 1) throw new Error(ambiguous)
    const row = choices[0]
    const key = originKey(row.masterDbId, row.masterContentId)
    if (claimed.has(key)) throw new Error(ambiguous)
    claimed.add(key)
    src.collection = row
  }
  for (const src of sources) {
    const hits = [...new Set([src.file, ...(src.aliases ?? [])].map(exactKey))].flatMap(
      (f) => paths.get(f) ?? []
    )
    if (hits.length) bind(src, hits)
    else unresolved.set(src.key, src)
  }
  if (!unresolved.size) return
  const pending = [...unresolved.values()]
  const sizes = new Set(pending.map((item) => item.size))
  const basenames = new Set(
    pending.flatMap((item) => [item.file, ...(item.aliases ?? [])].map(nameKey))
  )
  const copies = new Map<string, CollectionSource[]>()
  const target = path.resolve(root)
  for (const records of paths.values()) {
    const file = records[0].file
    if (!basenames.has(nameKey(file)) && !records.some((r) => sizes.has(r.size))) continue
    const relative = path.relative(target, file)
    if (
      !relative ||
      (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
    )
      continue
    if (!/\.(mp3|wav|flac)$/i.test(file)) continue
    let key: string
    try {
      key = (await audioIdentity(file)).key
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    if (!unresolved.has(key)) continue
    const matches = copies.get(key) ?? []
    matches.push(...records)
    copies.set(key, matches)
  }
  for (const [key, hits] of copies) {
    const source = unresolved.get(key)!
    const names = new Set([source.file, ...(source.aliases ?? [])].map(nameKey))
    const named = hits.filter((t) => names.has(nameKey(t.file)))
    bind(source, named.length ? named : hits)
  }
}

// Native exports skip a category when its counter equals the desktop value.
// Keep an already different value on a new row or after a change of ownership.
export function exportCounter(current: number, desktop: number) {
  return current !== desktop ? current : desktop > 0 ? desktop - 1 : 1
}

export function associateImport(
  row: CatalogRow,
  source: CollectionSource | undefined,
  origins: Set<string>,
  tagChange: boolean,
  device?: CatalogRow
) {
  const key = source && originKey(source.masterDbId, source.masterContentId)
  const relink = key !== undefined && rowOrigin(row) !== key
  if (relink && source) {
    if (origins.has(key)) throw new Error('同一收藏来源已关联其他曲目，请先核对曲库')
    origins.add(key)
    row.masterDbId = source.masterDbId
    row.masterContentId = source.masterContentId
  }
  if (relink || tagChange) {
    const prior = n(device ?? row, 'informationUpdateCount')
    const next = prior >= 0xffffffff ? 1 : prior + 1
    row.informationUpdateCount = source ? exportCounter(next, source.information) : next
  }
  return relink
}
