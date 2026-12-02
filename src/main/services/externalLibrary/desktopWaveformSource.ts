import { stat } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import type { WaveformListPreviewData } from '../../../shared/waveformSurfaceCache'
import { mainFilePathKey } from '../../filePathComparison'
import path from 'node:path'
import * as LibraryCacheDb from '../../libraryCacheDb'
import { findSongListRoot } from '../cacheMaintenance'
import { decodeAudioShared } from '../audioDecodePool'
import { buildUnifiedDisplayWaveformDetailFromPersistedMixxx } from '../../../shared/unifiedDisplayWaveform'
import { buildWaveformSurfaceCacheDataFromUnifiedDisplay } from '../../../shared/waveformSurfaceCache'

export async function loadEngineExportOverview(filePath: string) {
  const fileStat = await stat(filePath)
  const root = await findSongListRoot(path.dirname(filePath))
  if (root) {
    const cached = await LibraryCacheDb.loadWaveformGlobalOverviewCacheData(
      root,
      filePath,
      fileStat
    )
    if (cached) return cached
  }
  const overview = (await decodedSurfaces(filePath, fileStat))?.globalOverview
  if (!overview) throw new Error('无法生成 Engine DJ 波形：' + path.basename(filePath))
  return overview
}

async function decodedSurfaces(filePath: string, fileStat: Stats) {
  const cached = await LibraryCacheDb.loadExternalAnalysisWaveformCacheDataByFilePath(
    filePath,
    fileStat
  )
  const waveform =
    cached ||
    (
      await decodeAudioShared(filePath, {
        fileStat,
        analyzeKey: false,
        needWaveform: true,
        priority: 'low',
        traceLabel: 'desktopLibraryWaveform'
      })
    ).mixxxWaveformData
  const detail = waveform && buildUnifiedDisplayWaveformDetailFromPersistedMixxx(waveform)
  return buildWaveformSurfaceCacheDataFromUnifiedDisplay(detail)
}

const previews = new Map<string, { stamp: string; data: Promise<WaveformListPreviewData | null> }>()

export async function desktopAudioPreview(filePath: string) {
  try {
    const fileStat = await stat(filePath)
    if (!fileStat.isFile()) return null
    const key = mainFilePathKey(filePath)
    const stamp = [
      fileStat.dev,
      fileStat.ino,
      fileStat.size,
      fileStat.mtimeMs,
      fileStat.ctimeMs
    ].join(':')
    const previous = previews.get(key)
    if (previous?.stamp === stamp) return await previous.data
    const data = (async () => {
      const root = await findSongListRoot(path.dirname(filePath))
      if (root) {
        const cached = await LibraryCacheDb.loadWaveformListPreviewCacheData(
          root,
          filePath,
          fileStat
        )
        if (cached) return cached
      }
      return (await decodedSurfaces(filePath, fileStat))?.listPreview ?? null
    })()
    if (previews.size >= 128) previews.delete(previews.keys().next().value!)
    previews.set(key, { stamp, data })
    try {
      return await data
    } catch (error) {
      if (previews.get(key)?.data === data) previews.delete(key)
      throw error
    }
  } catch (error) {
    if (!(
      error instanceof Error &&
      'code' in error &&
      ['ENOENT', 'ENOTDIR'].includes(String(error.code))
    ))
      console.error('[desktop-library] waveform preview failed', filePath, error)
    return null
  }
}
