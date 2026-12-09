import type { IMenu } from 'src/types/globals'
import { uniqueRendererFilePaths } from './filePathComparison'
import { isAnalysisLocked } from './analysisLockState'
import { t } from './translate'

export async function setAnalysisLocked(paths: string[], locked: boolean) {
  try {
    await window.electron.ipcRenderer.invoke('key-analysis:set-locks', paths, locked)
  } catch (error) {
    console.error('Failed to update analysis lock', error)
    const { default: confirm } = await import('@renderer/components/confirmDialog')
    await confirm({
      title: t('common.error'),
      content: [t('tracks.analysisLockFailed')],
      confirmShow: false
    })
  }
}

// The selection can change lock state while the analysis options dialog is open.
export async function showNewlySkippedAnalysisLocks(result: unknown) {
  if (!result || typeof result !== 'object' || !('skippedItems' in result)) return
  if (!Array.isArray(result.skippedItems)) return
  const count = result.skippedItems.filter((item) => item?.reason === 'analysis-locked').length
  if (!count) return
  const { default: confirm } = await import('@renderer/components/confirmDialog')
  await confirm({
    title: t('dialog.hint'),
    content: [t('tracks.analysisLocksSkipped', { count })],
    confirmShow: false
  })
}

export function addAnalysisLockMenu(groups: IMenu[][], paths: string[]) {
  const group = groups.find((items) =>
    items.some((item) => item.menuName === 'tracks.clearTrackCache')
  )
  const files = uniqueRendererFilePaths(paths.filter(Boolean))
  const locked = files.filter(isAnalysisLocked)
  const unlocked = files.filter((file) => !isAnalysisLocked(file))
  if (group && unlocked.length)
    group.push({
      menuName: 'tracks.lockAnalysis',
      count: files.length > 1 ? unlocked.length : undefined
    })
  if (group && locked.length)
    group.push({
      menuName: 'tracks.unlockAnalysis',
      count: files.length > 1 ? locked.length : undefined
    })
  return async (action: string) => {
    if (action === 'tracks.lockAnalysis') await setAnalysisLocked(unlocked, true)
    else if (action === 'tracks.unlockAnalysis') await setAnalysisLocked(locked, false)
    else return false
    return true
  }
}
