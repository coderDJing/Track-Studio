import { ipcMain } from 'electron'
import path from 'node:path'
import { getLibraryDb } from '../libraryDb'
import { resolveCacheFilePath } from '../libraryCacheDb'
import { mainFilePathKey } from '../filePathComparison'
import {
  rankNextTrackCandidates,
  type NextTrackCandidateInput,
  type NextTrackSuggestReference
} from '../../shared/mixtapeNextTrackSuggest'

type SongCacheRow = {
  id: number
  list_root: string
  file_path: string
  info_json: string
}

export function registerMixtapeNextTrackHandler() {
  ipcMain.handle(
    'mixtape:suggest-next-tracks',
    async (_event, request?: NextTrackSuggestReference) => {
      if (!request || !(Number(request.bpm) > 0)) return []
      const db = getLibraryDb()
      if (!db) return []
      const excluded = new Set(
        (request.excludeFilePaths ?? []).filter(Boolean).map((p) => mainFilePathKey(p))
      )
      const seen = new Set<string>()
      const candidates: NextTrackCandidateInput[] = []
      const stmt = db.prepare<SongCacheRow>(
        'SELECT rowid AS id, list_root, file_path, info_json FROM song_cache WHERE rowid > ? ORDER BY rowid LIMIT 400'
      )
      let cursor = 0
      for (;;) {
        const rows = stmt.all(cursor)
        if (!rows.length) break
        for (const row of rows) {
          cursor = row.id
          const resolvedPath = resolveCacheFilePath(row.list_root, row.file_path)
          if (!resolvedPath) continue
          const key = mainFilePathKey(resolvedPath)
          if (excluded.has(key) || seen.has(key)) continue
          seen.add(key)
          let info: Record<string, unknown>
          try {
            info = JSON.parse(row.info_json || '{}')
          } catch {
            continue
          }
          const bpm = Number(info.bpm)
          if (!Number.isFinite(bpm) || bpm <= 0) continue
          candidates.push({
            filePath: resolvedPath,
            title: String(info.title || path.basename(resolvedPath, path.extname(resolvedPath))),
            artist: typeof info.artist === 'string' ? info.artist : '',
            bpm,
            key: typeof info.key === 'string' ? info.key : '',
            duration: typeof info.duration === 'string' ? info.duration : '',
            energyScore:
              typeof info.energyScore === 'number' && Number.isFinite(info.energyScore)
                ? info.energyScore
                : undefined
          })
        }
      }
      return rankNextTrackCandidates(request, candidates)
    }
  )
}
