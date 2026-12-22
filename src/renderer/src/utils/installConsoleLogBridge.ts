import { createCaughtErrorReporter } from '../../../shared/caughtError'

type ConsoleMethod = 'log' | 'info' | 'warn' | 'error' | 'debug'

declare global {
  interface Window {
    __FRKB_CONSOLE_LOG_BRIDGE__?: boolean
  }
}

const stringifyArg = (value: unknown): string => {
  if (typeof value === 'string') return value
  if (value instanceof Error) return value.stack || value.message || String(value)
  try {
    return JSON.stringify(value)
  } catch {
    try {
      return String(value)
    } catch {
      return '[unserializable]'
    }
  }
}

export const installConsoleLogBridge = (scope: string) => {
  if (typeof window === 'undefined') return
  if (window.__FRKB_CONSOLE_LOG_BRIDGE__) return
  if (!window?.electron?.ipcRenderer?.send) return
  window.__FRKB_CONSOLE_LOG_BRIDGE__ = true

  const sendError = (message: string) => {
    try {
      window.electron.ipcRenderer.send('outputLog', {
        level: 'error',
        scope,
        source: 'renderer-console',
        message
      })
    } catch {
      // 窗口销毁时 IPC 可能已经失效，不能在日志桥里递归调用 console.error。
    }
  }
  const report = createCaughtErrorReporter((kind, detail) => sendError(`[${kind}] ${detail}`))
  window.addEventListener('error', (event) => {
    // 普通资源加载失败没有 JS 异常，交给各自的资源处理器。
    if (event.defaultPrevented || (!event.error && !event.message)) return
    report('window.error', event.error ?? new Error(event.message))
  })
  window.addEventListener('unhandledrejection', (event) => {
    if (!event.defaultPrevented) report('unhandledrejection', event.reason)
  })

  const methods: ConsoleMethod[] = ['log', 'info', 'warn', 'error', 'debug']
  for (const method of methods) {
    const original = console[method].bind(console)
    console[method] = (...args: unknown[]) => {
      original(...args)
      if (method !== 'error') return
      try {
        const message = args.map((item) => stringifyArg(item)).join(' ')
        sendError(`[console.${method}] ${message}`)
      } catch {}
    }
  }
}
