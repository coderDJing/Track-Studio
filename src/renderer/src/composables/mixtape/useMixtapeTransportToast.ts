import { onScopeDispose, ref } from 'vue'

export function useMixtapeTransportToast() {
  const transportToastVisible = ref(false)
  const transportToastMessage = ref('')
  const transportToastPriority = ref<'polite' | 'assertive'>('assertive')
  let transportToastTimer: ReturnType<typeof setTimeout> | null = null

  const clearTransportToastTimer = () => {
    if (!transportToastTimer) return
    clearTimeout(transportToastTimer)
    transportToastTimer = null
  }

  const showTransportToast = (message: string, priority: 'polite' | 'assertive' = 'assertive') => {
    const text = String(message || '').trim()
    if (!text) return
    transportToastMessage.value = text
    transportToastPriority.value = priority
    transportToastVisible.value = true
    clearTransportToastTimer()
    transportToastTimer = setTimeout(() => {
      transportToastVisible.value = false
      transportToastTimer = null
    }, 4000)
  }

  const dismissTransportToast = () => {
    clearTransportToastTimer()
    transportToastVisible.value = false
  }

  onScopeDispose(clearTransportToastTimer)
  return {
    transportToastVisible,
    transportToastMessage,
    transportToastPriority,
    showTransportToast,
    dismissTransportToast
  }
}
