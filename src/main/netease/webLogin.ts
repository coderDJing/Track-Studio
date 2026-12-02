import { BrowserWindow, session } from 'electron'
import { randomUUID } from 'node:crypto'
import type { NeteaseSocialMethod } from '@shared/neteaseLogin'

const musicOrigin = 'https://music.163.com'
const providerIds = { wechat: '10', qq: '5', weibo: '2' }
const providerHosts = {
  wechat: ['open.weixin.qq.com', 'lp.open.weixin.qq.com'],
  qq: ['qq.com', 'tenpay.com'],
  weibo: ['weibo.com', 'weibo.cn', 'sina.com.cn']
}

export function officialLoginUrl(method: NeteaseSocialMethod | 'website') {
  if (method === 'website') return musicOrigin
  const url = new URL('/api/sns/authorize', musicOrigin)
  url.search = new URLSearchParams({
    snsType: providerIds[method],
    clientType: 'web2',
    callbackType: 'Login',
    forcelogin: 'true'
  }).toString()
  return url.href
}
function secureWeiboCallback(raw: string, method: NeteaseSocialMethod | 'website') {
  if (method !== 'weibo' && method !== 'website') return
  const url = new URL(raw)
  if (
    url.origin !== 'http://music.163.com' ||
    url.pathname !== '/back/weibo' ||
    url.username ||
    url.password
  )
    return
  url.protocol = 'https:'
  return url.href
}
export function allowedLoginPage(raw: string, method: NeteaseSocialMethod | 'website') {
  try {
    const url = new URL(raw)
    const domains = [
      'music.163.com',
      'reg.163.com',
      'dl.reg.163.com',
      'dun.163.com',
      'id.163.com',
      ...(method === 'website' ? Object.values(providerHosts).flat() : providerHosts[method])
    ]
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      domains.some((domain) => url.hostname === domain || url.hostname.endsWith('.' + domain))
    )
  } catch {
    return false
  }
}

export function openOfficialLogin(parent: BrowserWindow, method: NeteaseSocialMethod | 'website') {
  const isolated = session.fromPartition('netease-login-' + randomUUID(), { cache: false })
  // The official Weibo authorization URL still advertises an HTTP callback. Upgrade before any network I/O.
  isolated.webRequest.onBeforeRequest(
    { urls: ['http://music.163.com/back/weibo*'] },
    (details, reply) => {
      const redirectURL = secureWeiboCallback(details.url, method)
      reply(redirectURL ? { redirectURL } : { cancel: true })
    }
  )
  isolated.setPermissionRequestHandler((_wc, _permission, reply) => reply(false))
  isolated.setPermissionCheckHandler(() => false)
  isolated.on('will-download', (event) => event.preventDefault())
  const win = new BrowserWindow({
    parent,
    modal: true,
    width: 790,
    height: 690,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      session: isolated,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false
    }
  })
  win.removeMenu()
  const contents = win.webContents
  let failed = false
  const guard = (event: Electron.Event, url: string) => {
    if (!allowedLoginPage(url, method) && !secureWeiboCallback(url, method)) event.preventDefault()
  }
  contents.on('will-navigate', guard)
  contents.on('will-redirect', guard)
  contents.setWindowOpenHandler(({ url }) => {
    if (allowedLoginPage(url, method)) void contents.loadURL(url).catch(() => {})
    return { action: 'deny' }
  })
  let disposed = false
  function dispose() {
    if (disposed) return
    disposed = true
    if (!win.isDestroyed()) win.destroy()
    void isolated.clearStorageData().catch(() => {})
  }
  const start = async () => {
    const proxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY
    await isolated.setProxy(
      proxy ? { mode: 'fixed_servers', proxyRules: proxy } : { mode: 'system' }
    )
    if (disposed || win.isDestroyed()) return
    win.show()
    await contents.loadURL(officialLoginUrl(method))
  }
  void start().catch(() => {
    if (disposed || win.isDestroyed()) return
    failed = true
    win.close()
  })
  return {
    async credentials() {
      if (disposed) return ''
      if (failed) throw new Error('官方登录页未能加载，请重新打开')
      const cookies = await isolated.cookies.get({ url: musicOrigin + '/' })
      if (!cookies.some((c) => c.name === 'MUSIC_U' && c.value)) return ''
      return cookies
        .filter((c) => ['MUSIC_U', '__csrf', '_csrf'].includes(c.name))
        .map((c) => c.name + '=' + c.value)
        .join('; ')
    },
    closed: () => win.isDestroyed(),
    dispose
  }
}
