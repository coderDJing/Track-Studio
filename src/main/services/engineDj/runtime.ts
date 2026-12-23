import { mainFilePathKey } from '../../filePathComparison'
import type { IPioneerPlaylistTrack, IPioneerPreviewWaveformData } from '../../../types/globals'
import { readLibrary } from './database'
import { readPerformance, unpack } from './performance'
import { performanceTable } from './schema'
import { resolveAudio } from './library'

function parseReference(value: string) {
  const match = /^engine-dj\/(m\.db|hm\.db)\/([\w-]+)\/([1-9]\d*)$/.exec(value)
  if (!match || !Number.isSafeInteger(Number(match[3]))) throw new Error('Engine DJ 分析路径无效')
  return { name: match[1] as 'm.db' | 'hm.db', uuid: match[2], id: Number(match[3]) }
}

export function engineRuntime(root: string, tracks: IPioneerPlaylistTrack[]) {
  const results = new Map<string, Partial<IPioneerPlaylistTrack>>()
  for (const name of ['m.db', 'hm.db'] as const) {
    const group = tracks.filter((t) => t.analyzePath && parseReference(t.analyzePath).name === name)
    if (!group.length) continue
    readLibrary(
      root,
      (db) => {
        const uuid = db.prepare('SELECT uuid FROM Information').get()?.uuid
        const table = performanceTable(db)
        const audio = db.prepare('SELECT path FROM Track WHERE id=?')
        for (const track of group) {
          const ref = parseReference(track.analyzePath!)
          if (ref.uuid !== uuid) throw new Error('Engine DJ 设备已更换')
          const row = audio.get(ref.id)
          if (
            !row ||
            mainFilePathKey(resolveAudio(root, String(row.path)).filePath) !==
              mainFilePathKey(track.filePath)
          )
            throw new Error('Engine DJ 曲目已变化')
          if (table && !results.has(track.analyzePath!))
            results.set(track.analyzePath!, readPerformance(db, table, ref.id))
        }
      },
      name
    )
  }
  return tracks.map((track) => ({ ...track, ...results.get(track.analyzePath || '') }))
}

export function enginePreview(root: string, paths: string[]) {
  const items = new Map<
    string,
    { analyzePath: string; data: IPioneerPreviewWaveformData | null; error?: string }
  >()
  for (const name of ['m.db', 'hm.db'] as const) {
    const refs = [...new Set(paths)]
      .map((analyzePath) => ({ analyzePath, ...parseReference(analyzePath) }))
      .filter((ref) => ref.name === name)
    if (!refs.length) continue
    readLibrary(
      root,
      (db) => {
        const uuid = db.prepare('SELECT uuid FROM Information').get()?.uuid
        const table = performanceTable(db)
        if (!table) return
        const query = db.prepare(
          `SELECT overviewWaveFormData AS data FROM ${table} WHERE ${table === 'Track' ? 'id' : 'trackId'}=?`
        )
        for (const { analyzePath, id, uuid: expected } of refs) {
          if (uuid !== expected) throw new Error('Engine DJ 设备已更换')
          try {
            const bytes = unpack(query.get(id)?.data)
            const count = Number(bytes.readBigInt64BE())
            if (
              count < 1 ||
              count > 32768 ||
              count !== Number(bytes.readBigInt64BE(8)) ||
              bytes.length < 27 + count * 3
            )
              throw new Error('无效 Engine DJ 波形')
            const columns = Array.from({ length: count }, (_, i) => {
              const off = 24 + i * 3
              const [r, g, b] = bytes.subarray(off, off + 3)
              const height = Math.max(r, g, b)
              return {
                backHeight: height,
                frontHeight: height,
                backColorR: r,
                backColorG: g,
                backColorB: b,
                frontColorR: r,
                frontColorG: g,
                frontColorB: b
              }
            })
            items.set(analyzePath, {
              analyzePath,
              data: {
                style: 'rgb',
                analyzeFilePath: analyzePath,
                previewFilePath: analyzePath,
                columnCount: count,
                maxHeight: 255,
                columns
              }
            })
          } catch (error) {
            items.set(analyzePath, { analyzePath, data: null, error: String(error) })
          }
        }
      },
      name
    )
  }
  return {
    drivePath: root,
    items: paths.map((analyzePath) => items.get(analyzePath) || { analyzePath, data: null })
  }
}

export function engineAudioForAnalysis(root: string, analyzePath: string) {
  const ref = parseReference(analyzePath)
  return readLibrary(
    root,
    (db) => {
      if (db.prepare('SELECT uuid FROM Information').get()?.uuid !== ref.uuid)
        throw new Error('Engine DJ 设备已更换')
      const row = db.prepare('SELECT path FROM Track WHERE id=?').get(ref.id)
      const audio = resolveAudio(root, String(row?.path || ''))
      if (audio.fileMissing) throw new Error('找不到曲目文件')
      return audio.filePath
    },
    ref.name
  )
}
