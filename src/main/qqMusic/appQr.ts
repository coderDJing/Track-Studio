import { getGlobalDispatcher, WebSocket } from 'undici'
import { createMqttListenOver, type QrEvent } from '@yakult-green-tea/qq-music-api/mqtt'
import type { QqQrRelay } from '@yakult-green-tea/qq-music-api/serverless'

const listen = createMqttListenOver(
  (url, protocol, handlers) =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(url, { protocols: [protocol], dispatcher: getGlobalDispatcher() })
      ws.binaryType = 'arraybuffer'
      const timeout = setTimeout(() => {
        ws.close()
        reject(new Error('QQ 音乐扫码连接超时'))
      }, 12000)
      ws.onopen = () => {
        clearTimeout(timeout)
        resolve({ send: (data) => ws.send(data), close: () => ws.close() })
      }
      ws.onmessage = (event) => handlers.message(Buffer.from(event.data as ArrayBuffer))
      ws.onerror = () => {
        clearTimeout(timeout)
        const error = new Error('QQ 音乐扫码连接失败')
        reject(error)
        handlers.error(error)
      }
      ws.onclose = () => {
        clearTimeout(timeout)
        reject(new Error('QQ 音乐扫码连接已关闭'))
        handlers.close()
      }
    })
)

// The scan occurs between IPC calls. Keep its official socket in this worker until it expires.
const scans = new Map<
  string,
  { image: string; events: QrEvent[]; close: () => void; failed: boolean }
>()
function close(id: string) {
  const scan = scans.get(id)
  scans.delete(id)
  scan?.close()
}
export const appQrRelay: QqQrRelay = {
  async open(id, image, ttl) {
    for (const previous of scans.keys()) close(previous)
    const events: QrEvent[] = []
    const listener = listen(id, (e) => events.push(e), ttl)
    const timer = setTimeout(() => close(id), ttl)
    const scan = {
      image,
      events,
      failed: false,
      close: () => {
        clearTimeout(timer)
        listener.close()
      }
    }
    scans.set(id, scan)
    void listener.done.catch(() => {
      scan.failed = true
    })
    try {
      await listener.ready
    } catch (error) {
      close(id)
      throw error
    }
  },
  async image(id) {
    return scans.get(id)?.image || ''
  },
  async poll(id) {
    const scan = scans.get(id)
    if (!scan || (scan.failed && !scan.events.length)) throw new Error('QQ 音乐二维码已失效')
    return scan.events.slice()
  },
  async close(id) {
    close(id)
  }
}
