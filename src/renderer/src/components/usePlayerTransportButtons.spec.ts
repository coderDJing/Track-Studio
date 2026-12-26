// Run: pnpm exec vitest run src/renderer/src/components/usePlayerTransportButtons.spec.ts
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, expect, it, vi } from 'vitest'
import { h, nextTick } from 'vue'
import { HostNode, renderer, text } from '../../../../tests/vueHost'
import { setLocale } from '@renderer/i18n'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { applyUiSettings, readUiSettings } from '@renderer/utils/uiSettingsStorage'
import { usePlayerTransportButtons } from './usePlayerTransportButtons'

afterEach(() => {
  setLocale('zh-CN')
  vi.unstubAllGlobals()
})

it('keeps seek labels in sync with both directions and settings from another player window', async () => {
  vi.stubGlobal('window', new EventTarget())
  setActivePinia(createPinia())
  const runtime = useRuntimeStore()
  const host = new HostNode('root')
  const app = renderer.createApp({
    setup() {
      const { fastBackwardLabel, fastForwardLabel } = usePlayerTransportButtons(vi.fn())
      return () => h('span', [fastBackwardLabel.value, ' / ', fastForwardLabel.value])
    }
  })
  app.mount(host)
  try {
    expect(text(host)).toBe('快退 5 秒 / 快进 10 秒')
    runtime.setting.fastForwardUnit = 'bars'
    await nextTick()
    expect(text(host)).toBe('快退 5 秒 / 快进 8 小节')
    vi.stubGlobal('localStorage', {
      getItem: () =>
        JSON.stringify({ fastBackwardUnit: 'bars', fastBackwardBars: 1, fastForwardBars: 16 })
    })
    const settings = { ...runtime.setting }
    applyUiSettings(settings, readUiSettings())
    runtime.setting = settings
    await nextTick()
    expect(text(host)).toBe('快退 1 小节 / 快进 16 小节')
    setLocale('en-US')
    await nextTick()
    expect(text(host)).toContain('1 bar / ')
    expect(text(host)).toContain('16 bars')
  } finally {
    app.unmount()
  }
})
