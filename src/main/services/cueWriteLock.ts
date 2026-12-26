import { mainFilePathKey } from '../filePathComparison'

// A template updates both lists. Serialize with individual pad and memory edits as well.
const writers = new Map<string, Promise<unknown>>()

export function withCueWriteLock<T>(filePath: string, task: () => Promise<T>): Promise<T> {
  const key = mainFilePathKey(filePath)
  const previous = writers.get(key) ?? Promise.resolve()
  const pending = previous.then(task, task)
  writers.set(key, pending)
  return pending.finally(() => {
    if (writers.get(key) === pending) writers.delete(key)
  })
}
