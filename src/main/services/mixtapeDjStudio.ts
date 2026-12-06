import { readDjStudioEdit } from './djStudioMixEdits'
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { HOT_CUE_SLOT_COUNT } from '../../shared/hotCues'
import type { DjStudioAudio, DjStudioProject, DjStudioTrack } from '../../shared/mixtapeDjStudio'

type Row = Record<string, unknown>
const row = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {})
const list = (v: unknown): Row[] => (Array.isArray(v) ? v.map(row) : [])
const str = (v: unknown) => (typeof v === 'string' ? v : '')

async function record(file: string): Promise<Row> {
  const text = (await readFile(file, 'utf8')).trimStart()
  try {
    return row(JSON.parse(text))
  } catch (error) {
    // Some databases contain extra bytes after a complete project record.
    const end = /after JSON at position (\d+)/.exec(String(error))
    if (!end) throw error
    return row(JSON.parse(text.slice(0, Number(end[1]))))
  }
}

async function files(dir: string, buckets = false): Promise<Map<string, string>> {
  const result = new Map<string, string>()
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const file = path.join(dir, entry.name)
    if (entry.isFile()) result.set(entry.name, file)
    else if (buckets && entry.isDirectory())
      for (const [key, child] of await files(file)) result.set(key, child)
  }
  return result
}

export async function openDjStudioDatabase(root: string) {
  const versions = await files(path.join(root, 'projects-table'))
  const meta = await files(path.join(root, 'projects-meta-table')).catch(
    (e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return new Map<string, string>()
      throw e
    }
  )
  const current = new Map<string, { key: string; name: string; date: string }>()
  if (meta.size) {
    for (const [id, file] of meta) {
      const data = await record(file)
      if (data.isDeleted) continue
      const key =
        list(data.versions)
          .map((v) => str(v.key))
          .reverse()
          .find((k) => versions.has(k)) ?? str(data.key)
      if (versions.has(key)) current.set(id, { key, name: str(data.name), date: '' })
    }
  } else {
    for (const [key, file] of versions) {
      const data = await record(file)
      if (data.isDeleted) continue
      const id = str(data.metaKey) || key
      const date = str(data.lastModified)
      if (!current.has(id) || current.get(id)!.date < date)
        current.set(id, { key, name: str(data.name), date })
    }
  }
  const projects: DjStudioProject[] = []
  const orders = new Map<string, Row>()
  for (const { key, name } of current.values()) {
    const data = await record(versions.get(key)!)
    const order = list(data.mixList).map((item) => str(item.libraryKey))
    if (!order.length) continue
    orders.set(key, data)
    projects.push({ key, name: name || str(data.name) || key, count: order.length })
  }
  const library = await files(path.join(root, 'audio-library-table'), true)
  return {
    projects: projects.sort((a, b) => a.name.localeCompare(b.name)),
    async tracks(project: string) {
      const data = orders.get(project)
      if (!data) throw Error('Unknown DJ.Studio project')
      const items = list(data.mixList)
      const order = items.map((item) => str(item.libraryKey))
      const tempos = new Map<string, number>()
      const tracks = new Map<string, DjStudioTrack>()
      for (const key of new Set(order)) {
        const file = library.get(key)
        const data = file ? await record(file) : {}
        tempos.set(key, Number(list(data.bpmLine)[0]?.value))
        const ext = row(data.externalRec)
        const paths = [str(ext.fileLocationPath), str(ext.lastKnownFilePath)].filter(Boolean)
        let audio: DjStudioAudio | null = null
        for (const location of new Set(paths)) {
          if (!path.isAbsolute(location)) continue
          audio = await readDjStudioAudio(location)
          if (audio) break
        }
        tracks.set(key, { key, location: paths[0] || key, audio, ...djStudioCues(data) })
      }
      const result: DjStudioTrack[] = []
      for (const [i, item] of items.entries()) {
        const key = order[i]
        const edit = await readDjStudioEdit(root, project, data, item, tempos.get(key) ?? 0, record)
        result.push({ ...tracks.get(key)!, ...(edit && { edit }) })
      }
      return result
    }
  }
}

export async function readDjStudioAudio(filePath: string): Promise<DjStudioAudio | null> {
  try {
    if (!(await stat(filePath)).isFile()) return null
    const { parseFile } = await import('music-metadata')
    const { common, format } = await parseFile(filePath, { duration: true, skipCovers: true })
    if (!format.duration || !Number.isFinite(format.duration) || !format.numberOfChannels)
      return null
    const sec = Math.max(1, Math.round(format.duration))
    const duration = Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0')
    return {
      filePath,
      durationSec: format.duration,
      title: common.title || path.parse(filePath).name,
      artist: common.artist || '',
      duration
    }
  } catch {
    return null
  }
}

export function djStudioCues(data: Row): Pick<DjStudioTrack, 'hotCues' | 'memoryCues'> {
  const result: Pick<DjStudioTrack, 'hotCues' | 'memoryCues'> = { hotCues: [], memoryCues: [] }
  const grid = list(data.bpmLine)
  const anchors = grid
    .map((a) => ({ beat: a.beatNr, sec: a.time }))
    .filter(
      (a): a is { beat: number; sec: number } =>
        typeof a.beat === 'number' &&
        Number.isFinite(a.beat) &&
        typeof a.sec === 'number' &&
        Number.isFinite(a.sec)
    )
  if (
    anchors.length < 2 ||
    anchors.some((a, i) => i && (a.beat <= anchors[i - 1].beat || a.sec <= anchors[i - 1].sec))
  )
    return result
  const cueData = row(data.cueData)
  function cues(field: string) {
    return list(cueData[field]).flatMap((c, slot) => {
      const beat = c.beat
      if (typeof beat !== 'number' || !Number.isFinite(beat) || beat < 0) return []
      const end = anchors.findIndex((a, i) => i > 0 && a.beat >= beat)
      const j = end < 0 ? anchors.length - 1 : end
      const a = anchors[j - 1],
        b = anchors[j]
      const sec = Math.max(0, a.sec + ((beat - a.beat) * (b.sec - a.sec)) / (b.beat - a.beat))
      return [{ slot, sec, label: str(c.name), source: 'djstudio' }]
    })
  }
  for (const cue of cues('hotCuePoints')) {
    if (cue.slot < HOT_CUE_SLOT_COUNT) result.hotCues.push(cue)
    else
      result.memoryCues.push({
        sec: cue.sec,
        source: cue.source,
        comment: cue.label || 'Hot Cue ' + (cue.slot + 1)
      })
  }
  result.memoryCues.push(
    ...cues('memCuePoints').map((c) => ({ sec: c.sec, comment: c.label, source: c.source }))
  )
  for (const cue of cues('systemCuePoints').filter((c) => c.slot < 2))
    result.memoryCues.push({
      sec: cue.sec,
      source: cue.source,
      comment: cue.label || (cue.slot === 0 ? 'Mix In' : 'Mix Out')
    })
  return result
}
