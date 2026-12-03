import { onMounted, ref } from 'vue'

export function usePreviewCacheUsage(
  readBytes: () => Promise<number>,
  clearCache: () => Promise<unknown>
) {
  const bytes = ref<number | null>(null)
  const errorKey = ref('')
  const clearing = ref(false)
  let revision = 0

  async function readUsage(request: number, operationError = '') {
    try {
      const size = await readBytes()
      if (request === revision) {
        bytes.value = size
        errorKey.value = operationError
      }
    } catch {
      if (request === revision) {
        bytes.value = null
        errorKey.value = operationError || 'netease.settings.cacheReadFailed'
      }
    }
  }

  async function runAndRefresh(action: () => Promise<unknown>, failureKey: string) {
    const request = ++revision
    let operationError = ''
    try {
      await action()
    } catch {
      operationError = failureKey
      if (request === revision) errorKey.value = failureKey
    }
    if (request === revision) await readUsage(request, operationError)
  }

  async function clear() {
    if (clearing.value) return
    clearing.value = true
    try {
      await runAndRefresh(clearCache, 'netease.settings.cacheClearFailed')
    } finally {
      clearing.value = false
    }
  }

  onMounted(() => readUsage(++revision))
  return { bytes, errorKey, clearing, runAndRefresh, clear }
}
