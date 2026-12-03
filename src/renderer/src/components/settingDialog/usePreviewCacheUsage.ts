import { onMounted, ref } from 'vue'

export function usePreviewCacheUsage(
  readBytes: () => Promise<number>,
  clearCache: () => Promise<unknown>
) {
  const bytes = ref<number | null>(null)
  const errorKey = ref('')
  const clearing = ref(false)
  let revision = 0

  async function refresh() {
    const request = ++revision
    try {
      const size = await readBytes()
      if (request === revision) {
        bytes.value = size
        errorKey.value = ''
      }
    } catch {
      if (request === revision) {
        bytes.value = null
        errorKey.value = 'netease.settings.cacheReadFailed'
      }
    }
  }

  async function clear() {
    if (clearing.value) return
    clearing.value = true
    try {
      await clearCache()
      await refresh()
    } catch {
      await refresh()
      errorKey.value = 'netease.settings.cacheClearFailed'
    } finally {
      clearing.value = false
    }
  }

  onMounted(refresh)
  return { bytes, errorKey, clearing, refresh, clear }
}
