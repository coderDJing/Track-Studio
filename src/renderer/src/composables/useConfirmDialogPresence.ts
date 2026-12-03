import { onMounted, onUnmounted } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'

export function useConfirmDialogPresence() {
  const runtime = useRuntimeStore()
  onMounted(() => {
    runtime.openConfirmDialogCount++
  })
  onUnmounted(() => {
    runtime.openConfirmDialogCount--
  })
  return runtime
}
