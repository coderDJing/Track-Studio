import { ipcMain } from 'electron'
import { onSenderDestroyed } from './senderLifecycle'
import { runSetPreflight } from '../services/setPreflight'

export function registerSetPreflightHandlers() {
  const jobs = new Map<string, AbortController>()
  ipcMain.handle('setList:preflight-run', async ({ sender }, uuid: string, runId: string) => {
    const key = sender.id + '/' + runId
    if (jobs.has(key)) throw Error('SET check already running')
    const job = new AbortController()
    const abort = () => job.abort()
    jobs.set(key, job)
    const detach = onSenderDestroyed(sender, abort)
    try {
      return await runSetPreflight(uuid, runId, job.signal, (event) => {
        if (!sender.isDestroyed()) sender.send('setList:preflight-progress', event)
      })
    } catch (error) {
      if (job.signal.aborted) return null
      throw error
    } finally {
      jobs.delete(key)
      detach()
    }
  })
  ipcMain.handle('setList:preflight-cancel', ({ sender }, runId: string) =>
    jobs.get(sender.id + '/' + runId)?.abort()
  )
}
