import type { WebContents } from 'electron'
import { v4 as uuidV4 } from 'uuid'
import type { SetCustodyProgress } from '../services/appendSetCustodyItems'

export async function withSetCustodyProgress<T>(
  sender: Pick<WebContents, 'isDestroyed' | 'send'>,
  run: (update: (progress: SetCustodyProgress) => void) => Promise<T>,
  preparationTitle?: string
): Promise<T> {
  // Import tasks stay visible until explicitly dismissed, including after the last copy.
  const id = `import_set_custody_${uuidV4()}`
  const send = (payload: {
    titleKey?: string
    now?: number
    total?: number
    isInitial?: boolean
    noProgress?: boolean
    dismiss?: boolean
  }) => {
    if (!sender.isDestroyed()) sender.send('progressSet', { id, ...payload })
  }
  const showStatus = (titleKey: string) => send({ titleKey, isInitial: true, noProgress: true })

  if (preparationTitle) showStatus(preparationTitle)
  try {
    return await run((progress) => {
      if (progress.phase === 'saving') {
        showStatus('library.savingSetPlaylist')
      } else {
        send({
          titleKey: 'tracks.copyingTracks',
          now: progress.done,
          total: progress.total,
          noProgress: false
        })
      }
    })
  } finally {
    send({ dismiss: true })
  }
}
