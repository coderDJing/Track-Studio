import { onScopeDispose, type Ref } from 'vue'

type RemovableTask = { id: string; removing?: boolean }

export function useBottomInfoTaskRemoval<T extends RemovableTask>(
  tasks: Ref<T[]>,
  onRemoved: (id: string) => void
) {
  const timers = new Map<string, ReturnType<typeof setTimeout>>()

  function cancelRemoval(id: string) {
    const timer = timers.get(id)
    if (timer === undefined) return
    clearTimeout(timer)
    timers.delete(id)
    const task = tasks.value.find((item) => item.id === id)
    if (task) task.removing = false
  }

  function removeTask(id: string) {
    cancelRemoval(id)
    const remaining = tasks.value.filter((item) => item.id !== id)
    if (remaining.length !== tasks.value.length) tasks.value = remaining
    onRemoved(id)
  }

  function scheduleRemoval(id: string, delay: number) {
    const task = tasks.value.find((item) => item.id === id)
    if (!task || timers.has(id)) return
    task.removing = true
    const timer = setTimeout(() => {
      if (timers.get(id) !== timer) return
      timers.delete(id)
      if (tasks.value.find((item) => item.id === id) === task) removeTask(id)
    }, delay)
    timers.set(id, timer)
  }

  onScopeDispose(() => {
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
  })

  return { cancelRemoval, removeTask, scheduleRemoval }
}
