import { onBeforeUnmount, onMounted } from 'vue'
import { resolveWaveformTimelineTickThemeVariant } from '@renderer/components/waveformTimelineTicks'

// 跟随系统时 themeMode 始终为 system。使用与绘制时一致的实际主题判断缓存是否失效。
export const useWaveformThemeRedraw = (redraw: () => void) => {
  let observer: MutationObserver | undefined
  onMounted(() => {
    let theme = resolveWaveformTimelineTickThemeVariant()
    observer = new MutationObserver(() => {
      const next = resolveWaveformTimelineTickThemeVariant()
      if (theme === next) return
      theme = next
      redraw()
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  })
  onBeforeUnmount(() => observer?.disconnect())
}
