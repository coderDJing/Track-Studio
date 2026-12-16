import { nextTick, onMounted, onScopeDispose, ref } from 'vue'

export function usePreviewCacheUsage(
  readBytes: () => Promise<number>,
  clearCache: () => Promise<unknown>
) {
  const bytes = ref<number | null>(null)
  const errorKey = ref('')
  const clearing = ref(false)
  let revision = 0
  let mounted = true

  async function readUsage(request: number, operationError = '') {
    try {
      const size = await readBytes()
      if (mounted && request === revision) {
        bytes.value = size
        errorKey.value = operationError
      }
    } catch {
      if (mounted && request === revision) {
        bytes.value = null
        errorKey.value = operationError || 'netease.settings.cacheReadFailed'
      }
    }
  }

  async function runAndRefresh(action: () => Promise<unknown>, failureKey: string) {
    if (!mounted) return
    const request = ++revision
    let operationError = ''
    try {
      await action()
    } catch {
      operationError = failureKey
      if (mounted && request === revision) errorKey.value = failureKey
    }
    if (mounted && request === revision) await readUsage(request, operationError)
  }

  async function clear() {
    if (clearing.value || !mounted) return
    const opener =
      typeof document !== 'undefined' &&
      typeof HTMLElement !== 'undefined' &&
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    clearing.value = true
    try {
      await runAndRefresh(clearCache, 'netease.settings.cacheClearFailed')
    } finally {
      clearing.value = false
      if (mounted && opener && typeof document !== 'undefined') {
        await nextTick()
        if (
          mounted &&
          document.activeElement === document.body &&
          opener.isConnected &&
          !opener.matches(':disabled')
        ) {
          opener.focus({ preventScroll: true })
        }
      }
    }
  }

  onMounted(() => void readUsage(++revision))
  onScopeDispose(() => {
    mounted = false
    revision += 1
  }, true)
  return { bytes, errorKey, clearing, runAndRefresh, clear }
}
