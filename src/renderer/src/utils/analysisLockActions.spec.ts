// Run: pnpm exec vitest run src/renderer/src/utils/analysisLockActions.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import type { IMenu } from 'src/types/globals'
import { addAnalysisLockMenu } from './analysisLockActions'
import { applyAnalysisLocks } from './analysisLockState'
import { collectMissingAnalysisFilesFromSongs } from './manualKeyAnalysisCompleteness'
import { promptTrackAnalysisSelection } from './trackReanalysis'

const mocks = vi.hoisted(() => ({ dialog: vi.fn(), hint: vi.fn() }))
vi.mock('@renderer/components/confirmDialog', () => ({ default: mocks.hint }))
vi.mock('@renderer/components/trackReanalysisDialog', () => ({ default: mocks.dialog }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/stores/runtime', () => ({ useRuntimeStore: () => ({ setting: {} }) }))
const a = '/music/a.wav'
const b = '/music/b.wav'
afterEach(() => {
  applyAnalysisLocks([])
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
it('applies explicit lock or unlock to the matching subset of a mixed selection', async () => {
  const invoke = vi.fn()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  applyAnalysisLocks([a])
  const groups: IMenu[][] = [[{ menuName: 'tracks.clearTrackCache' }]]
  const handle = addAnalysisLockMenu(groups, [a, b, b])
  expect(groups[0].slice(1)).toEqual([
    { menuName: 'tracks.lockAnalysis', count: 1 },
    { menuName: 'tracks.unlockAnalysis', count: 1 }
  ])
  await handle('tracks.lockAnalysis')
  await handle('tracks.unlockAnalysis')
  expect(invoke.mock.calls).toEqual([
    ['key-analysis:set-locks', [b], true],
    ['key-analysis:set-locks', [a], false]
  ])
})
it('counts eligible files in the dialog and excludes locks from the missing analysis prompt', async () => {
  applyAnalysisLocks([a])
  expect(collectMissingAnalysisFilesFromSongs([{ filePath: a }, { filePath: b }], true)).toEqual([
    b
  ])
  await promptTrackAnalysisSelection({ filePaths: [a, b], purpose: 'reanalysis' })
  expect(mocks.dialog).toHaveBeenCalledWith(expect.objectContaining({ count: 1, lockedCount: 1 }))
  await promptTrackAnalysisSelection({ filePaths: [a], purpose: 'reanalysis' })
  expect(mocks.dialog).toHaveBeenCalledTimes(1)
  expect(mocks.hint).toHaveBeenCalledOnce()
})
