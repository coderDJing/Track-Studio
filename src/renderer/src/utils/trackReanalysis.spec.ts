// Run: pnpm exec vitest run src/renderer/src/utils/trackReanalysis.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import { DEFAULT_TRACK_REANALYSIS_SELECTION } from '@shared/trackReanalysisSelection'
import { promptTrackAnalysisSelection } from './trackReanalysis'

const mocks = vi.hoisted(() => ({ dialog: vi.fn(), runtime: { setting: {} } }))
vi.mock('@renderer/stores/runtime', () => ({ useRuntimeStore: () => mocks.runtime }))
vi.mock('@renderer/components/trackReanalysisDialog', () => ({ default: mocks.dialog }))
vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/utils/trackReanalysisRuntimeGate', () => ({
  showTrackReanalysisRuntimeBlockedHint: vi.fn()
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  mocks.runtime.setting = {}
})

it('首次分析与重新分析共用上次确认的偏好，取消不再保存', async () => {
  const filePaths = ['test.wav']
  const invoke = vi.fn()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  mocks.dialog.mockResolvedValueOnce({
    selection: DEFAULT_TRACK_REANALYSIS_SELECTION,
    analysisConcurrencyMode: 'performance'
  })
  await promptTrackAnalysisSelection({ filePaths, purpose: 'missing' })
  expect(mocks.dialog).toHaveBeenCalledWith(
    expect.objectContaining({ initialConcurrencyMode: 'smooth' })
  )
  expect(invoke).toHaveBeenCalledWith(
    'setSetting',
    expect.objectContaining({ analysisConcurrencyMode: 'performance' })
  )

  mocks.dialog.mockResolvedValueOnce(null)
  await promptTrackAnalysisSelection({ filePaths, purpose: 'reanalysis' })
  expect(mocks.dialog).toHaveBeenLastCalledWith(
    expect.objectContaining({ initialConcurrencyMode: 'performance' })
  )
  expect(invoke).toHaveBeenCalledOnce()
})
