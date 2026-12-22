import type { MixxxWaveformData } from '../waveformCodec'
import {
  buildUnifiedDisplayWaveformDetailFromPersistedMixxx,
  type UnifiedDisplayWaveformDetailData
} from '../../shared/unifiedDisplayWaveform'
import {
  buildWaveformSurfaceFromUnifiedDisplay,
  type WaveformSurfaceKind,
  type WaveformSurfaceCacheData
} from '../../shared/waveformSurfaceCache'
import { getLibraryCacheIoWorkerRoot, runLibraryCacheIoTask } from './libraryCacheIoWorker'

type View = 'detail' | WaveformSurfaceKind
type Views = WaveformSurfaceCacheData & { detail: UnifiedDisplayWaveformDetailData }
export type PersistedWaveformRequest = { waveform: MixxxWaveformData; view: View }

export function buildPersistedWaveformView({
  waveform,
  view
}: PersistedWaveformRequest): Partial<Views> {
  const detail = buildUnifiedDisplayWaveformDetailFromPersistedMixxx(waveform)
  if (!detail) return {}
  if (view === 'detail') return { detail }
  const surface = buildWaveformSurfaceFromUnifiedDisplay(view, detail)
  if (!surface) return {}
  return surface.surfaceKind === 'listPreview'
    ? { listPreview: surface }
    : { globalOverview: surface }
}

export async function renderPersistedWaveform<K extends View>(
  waveform: MixxxWaveformData | null | undefined,
  view: K
): Promise<Views[K] | null> {
  if (!waveform) return null
  // Keep USB/source selection in the owning process. Only send the bands to the worker,
  // and return just the requested view instead of transferring full details for each row.
  const root = getLibraryCacheIoWorkerRoot()
  const request = { waveform, view }
  const result = root
    ? await runLibraryCacheIoTask(root, 'render-waveform', request)
    : buildPersistedWaveformView(request)
  return result[view] ?? null
}
