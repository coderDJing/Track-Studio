import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

type WriteQueue = { tail: Promise<void>; syncRevision: number }
const queues = new Map<string, WriteQueue>()

export async function writeConfigFile(file: string, config: object): Promise<void> {
  const contents = JSON.stringify(config) + '\n'
  const queue = queues.get(file) ?? { tail: Promise.resolve(), syncRevision: 0 }
  const revision = queue.syncRevision
  const save = queue.tail.then(async () => {
    if (revision !== queue.syncRevision) return
    await fs.promises.mkdir(path.dirname(file), { recursive: true })
    const temporary = file + '.' + randomUUID() + '.tmp'
    try {
      await fs.promises.writeFile(temporary, contents, { mode: 0o600, flag: 'wx' })
      // 同步保存可能发生在等待文件写入期间。检查与替换之间不能再让出事件循环。
      if (revision === queue.syncRevision) {
        fs.renameSync(temporary, file)
        return
      }
    } catch (error) {
      await fs.promises.rm(temporary, { force: true })
      throw error
    }
    await fs.promises.rm(temporary, { force: true })
  })
  const tail = save.catch(() => {})
  queue.tail = tail
  queues.set(file, queue)
  try {
    await save
  } finally {
    if (queue.tail === tail) queues.delete(file)
  }
}

export function writeConfigFileSync(file: string, config: object): void {
  const contents = JSON.stringify(config) + '\n'
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    fs.writeFileSync(temporary, contents, { mode: 0o600, flag: 'wx' })
    fs.renameSync(temporary, file)
  } catch (error) {
    fs.rmSync(temporary, { force: true })
    throw error
  }
  const queue = queues.get(file)
  if (queue) queue.syncRevision++
}
