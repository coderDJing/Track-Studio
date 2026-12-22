import type { WebContents } from 'electron'
import { log } from '../log'

type Cleanup = () => void
const owners = new WeakMap<WebContents, { callbacks: Set<Cleanup>; destroy: Cleanup }>()

/** Share one destruction listener between the window's IPC operations. */
export function onSenderDestroyed(sender: WebContents, cleanup: Cleanup): Cleanup {
  if (sender.isDestroyed()) {
    cleanup()
    return () => {}
  }
  let owner = owners.get(sender)
  if (!owner) {
    const callbacks = new Set<Cleanup>()
    const destroy = () => {
      owners.delete(sender)
      for (const callback of callbacks) {
        try {
          callback()
        } catch (error) {
          log.error('[ipc] sender cleanup failed', error)
        }
      }
      callbacks.clear()
    }
    owner = { callbacks, destroy }
    owners.set(sender, owner)
    sender.once('destroyed', destroy)
  }
  const { callbacks, destroy } = owner
  callbacks.add(cleanup)
  return () => {
    if (!callbacks.delete(cleanup) || callbacks.size || owners.get(sender) !== owner) return
    owners.delete(sender)
    sender.removeListener('destroyed', destroy)
  }
}
