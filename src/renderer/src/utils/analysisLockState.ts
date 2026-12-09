import { shallowRef } from 'vue'
import { rendererFilePathKey } from './filePathComparison'

const locks = shallowRef<ReadonlySet<string>>(new Set())
export const isAnalysisLocked = (filePath: string) => locks.value.has(rendererFilePathKey(filePath))

export function analysisFilePath(
  song?: {
    filePath?: unknown
    neteaseLocalPath?: string
    icloudOrigin?: { localFilePath?: string }
  } | null
) {
  const file = song?.icloudOrigin?.localFilePath || song?.neteaseLocalPath || song?.filePath
  return typeof file === 'string' && /^(?:[a-z]:[/\\]|[/\\]{2}|\/)/i.test(file) ? file : ''
}

let revision = 0
export async function loadAnalysisLocks() {
  const request = ++revision
  const snapshot: string[] = await window.electron.ipcRenderer.invoke('key-analysis:list-locks')
  if (request === revision) applyAnalysisLocks(snapshot)
}

export function applyAnalysisLocks(paths: string[]) {
  revision++
  locks.value = new Set(paths.map(rendererFilePathKey))
}
