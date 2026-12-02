import type { ExternalLibraryKind } from '@shared/externalLibrary'
import type { SeratoWaveformOverviewData } from '@shared/seratoWaveformOverview'
import type { WaveformListPreviewData } from '@shared/waveformSurfaceCache'
import { RendererFilePathMap } from './filePathComparison'

type Overview =
  | { kind: 'serato'; data: SeratoWaveformOverviewData }
  | { kind: 'compactVisual'; data: WaveformListPreviewData }
type Item = { filePath: string; data: SeratoWaveformOverviewData | WaveformListPreviewData | null }

export async function loadExternalLibraryOverviews(
  kind: ExternalLibraryKind,
  sourcePath: string,
  filePaths: string[]
) {
  const entries = new RendererFilePathMap<Overview>()
  try {
    // The main process caps each request at 128 paths.
    for (let start = 0; start < filePaths.length; start += 128) {
      const result = (await window.electron.ipcRenderer.invoke(
        'external-library:load-waveform-overviews',
        {
          kind,
          path: sourcePath,
          filePaths: filePaths.slice(start, start + 128)
        }
      )) as { items?: Item[] }
      for (const { filePath, data } of result?.items || []) {
        if (kind === 'serato' && data && 'pixels' in data)
          entries.set(filePath, { kind: 'serato', data })
        if (data && 'surfaceKind' in data) entries.set(filePath, { kind: 'compactVisual', data })
      }
    }
  } catch (error) {
    console.error('[external-library-waveform-overview] load failed', error)
  }
  return entries
}
