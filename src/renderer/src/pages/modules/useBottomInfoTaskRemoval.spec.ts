import { effectScope, ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useBottomInfoTaskRemoval } from './useBottomInfoTaskRemoval'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function setup() {
  const tasks = ref([{ id: 'task', removing: false }])
  const removed = vi.fn()
  const local = effectScope()
  const removal = local.run(() => useBottomInfoTaskRemoval(tasks, removed))!
  return { ...removal, tasks, removed, stop: () => local.stop() }
}

it('keeps a task that resumes before the previous completion timer fires', () => {
  const model = setup()
  try {
    model.scheduleRemoval('task', 500)
    vi.advanceTimersByTime(250)
    model.cancelRemoval('task')
    vi.advanceTimersByTime(300)
    expect(model.tasks.value).toEqual([{ id: 'task', removing: false }])
    expect(model.removed).not.toHaveBeenCalled()

    model.scheduleRemoval('task', 500)
    vi.advanceTimersByTime(500)
    expect(model.tasks.value).toEqual([])
    expect(model.removed).toHaveBeenCalledExactlyOnceWith('task')
  } finally {
    model.stop()
  }
})

it('does not remove a new task with the same id or run timers after disposal', () => {
  const model = setup()
  try {
    model.scheduleRemoval('task', 500)
    model.removeTask('task')
    model.tasks.value.push({ id: 'task', removing: false })
    vi.advanceTimersByTime(500)
    expect(model.tasks.value).toHaveLength(1)
    model.scheduleRemoval('task', 500)
    model.stop()
    vi.advanceTimersByTime(500)
    expect(model.tasks.value).toHaveLength(1)
    expect(model.removed).toHaveBeenCalledTimes(1)
  } finally {
    model.stop()
  }
})
