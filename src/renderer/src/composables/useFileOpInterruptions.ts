import { computed, ref } from 'vue'

interface FileOpInterruption {
  batchId: string
  context: string
  done: number
  running: number
  pending: number
}

type Decision = 'resume' | 'cancel'

export function useFileOpInterruptions(send: (batchId: string, action: Decision) => void) {
  const queue = ref<FileOpInterruption[]>([])
  const current = computed(() => queue.value[0])
  const enqueue = (_event: unknown, item: FileOpInterruption) => {
    if (item?.batchId && !queue.value.some((entry) => entry.batchId === item.batchId)) {
      queue.value.push(item)
    }
  }
  const decide = (batchId: string, action: Decision) => {
    if (current.value?.batchId !== batchId) return
    send(batchId, action)
    queue.value.shift()
  }
  return { current, enqueue, decide }
}
