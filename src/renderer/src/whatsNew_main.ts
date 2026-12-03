import { createApp, h, shallowRef, watch } from 'vue'
import { createPinia } from 'pinia'
import App from './WhatsNew.vue'
import './styles/main.scss'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { i18n } from '@renderer/i18n'
import 'overlayscrollbars/overlayscrollbars.css'
import { installConsoleLogBridge } from '@renderer/utils/installConsoleLogBridge'
import { applyAccentColor } from '@renderer/utils/accentColor'
import type { WhatsNewReleasePayload } from 'src/main/window/whatsNewWindow'

const pinia = createPinia()
const release = shallowRef<WhatsNewReleasePayload | null>()
window.electron.ipcRenderer.on('whatsNew-data', (_event, payload) => {
  release.value = payload && typeof payload === 'object' ? payload : null
})
const app = createApp({ render: () => h(App, { release: release.value }) })

installConsoleLogBridge('whats-new')

app.config.errorHandler = (err: Error) => {
  console.error('VUE全局错误捕获', err)
}

app.use(pinia)
app.use(i18n)

const initializeApp = async () => {
  const runtime = useRuntimeStore()
  runtime.setting = await window.electron.ipcRenderer.invoke('getSetting')
  // 主题：根据设置为根容器添加 theme-light/theme-dark 类
  const rootEl = document.getElementById('app')
  const prefersDarkMedia = window.matchMedia
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null
  const getSystemDark = () => {
    try {
      return !!prefersDarkMedia?.matches
    } catch {
      return false
    }
  }
  const applyThemeClass = (mode: 'system' | 'light' | 'dark', isSystemDark?: boolean) => {
    try {
      const htmlEl = document.documentElement
      const bodyEl = document.body
      if (rootEl) rootEl.classList.remove('theme-dark', 'theme-light')
      htmlEl.classList.remove('theme-dark', 'theme-light')
      bodyEl.classList.remove('theme-dark', 'theme-light')
      const effectiveDark = mode === 'dark' || (mode === 'system' && !!isSystemDark)
      const themeClass = effectiveDark ? 'theme-dark' : 'theme-light'
      if (rootEl) rootEl.classList.add(themeClass)
      htmlEl.classList.add(themeClass)
      bodyEl.classList.add(themeClass)
    } catch {}
  }
  // 首次启动按设置（默认 system）或用户选择
  applyThemeClass(runtime.setting.themeMode || 'system', getSystemDark())
  watch(() => runtime.setting.accentColor, applyAccentColor, { immediate: true })
  try {
    watch(
      () => runtime.setting.themeMode,
      (mode: 'system' | 'light' | 'dark') => applyThemeClass(mode || 'system', getSystemDark())
    )
    // 监听主进程广播的设置变更（主题切换时同步）
    window.electron.ipcRenderer.on('setting-changed', (_e, newSetting) => {
      if (newSetting && typeof newSetting === 'object') {
        runtime.setting = newSetting
      }
    })
    prefersDarkMedia?.addEventListener?.('change', (e: MediaQueryListEvent) => {
      if ((runtime.setting.themeMode || 'system') === 'system') {
        applyThemeClass('system', !!e.matches)
      }
    })
  } catch {}
  // macOS 下为根容器增加 is-mac 类，用于样式细节覆盖
  try {
    if (runtime.setting.platform === 'darwin' && rootEl) {
      rootEl.classList.add('is-mac')
    }
  } catch {}
  // 根据设置更新i18n语言
  const { setLocale } = await import('@renderer/i18n')
  if (runtime.setting.language === 'enUS') {
    setLocale('en-US')
  } else {
    setLocale('zh-CN')
  }
  // 监听设置中的语言变更，实时应用到 i18n
  watch(
    () => runtime.setting.language,
    (lang) => {
      i18n.global.locale.value = lang === 'enUS' ? 'en-US' : 'zh-CN'
    }
  )
  app.mount('#app')
}

initializeApp()
