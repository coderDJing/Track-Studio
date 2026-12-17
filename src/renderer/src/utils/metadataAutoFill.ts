import type { IMetadataAutoFillSummary } from 'src/types/globals'
import { t } from './translate'

let autoFillInFlight = false

export async function invokeMetadataAutoFill(
  filePaths: string[],
  progressId?: string
): Promise<IMetadataAutoFillSummary | null> {
  if (autoFillInFlight) {
    throw new Error(t('import.waitForTask'))
  }
  const uniquePaths = Array.from(
    new Set(
      (filePaths || [])
        .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
        .map((p) => p.trim())
    )
  )
  if (!uniquePaths.length) {
    return null
  }
  autoFillInFlight = true
  try {
    const payload = {
      filePaths: uniquePaths,
      progressId: progressId || `metadata_auto_${Date.now()}`
    }
    const summary = (await window.electron.ipcRenderer.invoke(
      'metadata:autoFill',
      payload
    )) as IMetadataAutoFillSummary
    return summary
  } finally {
    autoFillInFlight = false
  }
}
