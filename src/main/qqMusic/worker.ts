import { parentPort, workerData, type MessagePort } from 'node:worker_threads'
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici'
import { appQrRelay } from './appQr'
import handle from '@yakult-green-tea/qq-music-api/serverless'
import { downloadGrant } from './downloadGrant'

// Only this worker hosts the SDK. Its fetch calls follow the main process's proxy.
const proxy: string = workerData.proxy
if (proxy) {
  setGlobalDispatcher(new EnvHttpProxyAgent({ httpProxy: proxy, httpsProxy: proxy, noProxy: '' }))
}

type Call = {
  body?: Record<string, unknown>
  appQr: boolean
  port: MessagePort
  path: string
  method: string
  secret: string
  token: string
}

parentPort?.on('message', async ({ port, path, method, secret, token, appQr, body }: Call) => {
  try {
    if (path === '/frkb/download-grant') {
      port.postMessage(await downloadGrant(secret, token, body))
      return
    }
    const response = await handle(
      new Request(new URL(path, 'https://frkb.invalid'), {
        method,
        headers: {
          ...(token ? { 'X-QQ-Session': token } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        body: body ? JSON.stringify(body) : undefined
      }),
      { QQ_SESSION_SECRET: secret, QQ_PLAYBACK_FALLBACK_ENABLED: '0' },
      appQr ? { qqRelay: appQrRelay } : {}
    )
    const responseBody: unknown = await response.json()
    port.postMessage({ status: response.status, body: responseBody })
  } catch {
    port.postMessage({ status: 502, body: { message: 'QQ 音乐服务请求失败' } })
  } finally {
    port.close()
  }
})
