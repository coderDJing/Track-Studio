<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { withBase } from 'vitepress'

const props = defineProps<{ ids: string[]; steps: string[]; en: boolean }>()
const rail = ref<HTMLElement>()
const positions = ref<number[]>([])
const progress = ref(0)
const active = ref(-1)
let end = 1
let observer: ResizeObserver | undefined
let frame = 0
const trackScroll = () => {
  frame = 0
  progress.value = Math.min(1, Math.max(0, window.scrollY / end))
  active.value = positions.value.filter((pos) => progress.value >= pos - 1 / end).length - 1
}
const schedule = () => {
  if (!frame) frame = requestAnimationFrame(trackScroll)
}
const measure = () => {
  end = Math.max(1, document.documentElement.scrollHeight - window.innerHeight)
  const offset = (rail.value?.offsetHeight ?? 0) + 12
  rail.value?.closest<HTMLElement>('.home-root')?.style.setProperty('--rail-offset', offset + 'px')
  positions.value = props.ids.map((id) => {
    const section = document.getElementById(id)
    return section
      ? Math.min(
          1,
          Math.max(0, (section.getBoundingClientRect().top + window.scrollY - offset) / end)
        )
      : 0
  })
  trackScroll()
}
const scrub = (event: Event) => {
  const input = event.currentTarget as HTMLInputElement
  window.scrollTo({ top: (end * input.valueAsNumber) / 1000, behavior: 'instant' })
  trackScroll()
}
onMounted(() => {
  measure()
  window.addEventListener('scroll', schedule, { passive: true })
  window.addEventListener('resize', measure)
  observer = new ResizeObserver(measure)
  observer.observe(document.body)
  if (rail.value) observer.observe(rail.value)
})
onUnmounted(() => {
  window.removeEventListener('scroll', schedule)
  window.removeEventListener('resize', measure)
  observer?.disconnect()
  cancelAnimationFrame(frame)
})
</script>
<template>
  <div id="workflow" ref="rail" class="cue-rail">
    <div class="site-width rail-inner">
      <div class="rail-readout">
        <b>Hot Cue</b
        ><span
          >{{ en ? 'Page position' : '阅读进度' }}
          <output>{{ Math.round(progress * 100) }}%</output></span
        >
      </div>
      <div class="rail-score">
        <nav class="rail-links" :aria-label="en ? 'Workflow chapters' : '演出准备章节'">
          <a
            v-for="(step, i) in steps"
            :key="ids[i]"
            :href="'#' + ids[i]"
            @click.stop
            :aria-current="i === active ? 'location' : undefined"
            :style="positions.length ? { left: positions[i] * 100 + '%' } : {}"
            ><span class="cue-mark" :class="'cue-' + i">{{ String.fromCharCode(65 + i) }}</span
            >{{ step }}</a
          >
        </nav>
        <div class="rail-wave">
          <img class="rail-shape" :src="withBase('/assets/chapter-waveform.svg')" alt="" />
          <span class="rail-veil" :style="{ width: progress * 100 + '%' }"></span>
          <i
            v-for="(p, i) in positions"
            :key="i"
            :class="'cue-' + i"
            :style="{ left: p * 100 + '%' }"
          ></i>
          <b class="rail-needle" :style="{ left: progress * 100 + '%' }"></b>
          <input
            type="range"
            min="0"
            max="1000"
            :value="Math.round(progress * 1000)"
            :aria-valuetext="Math.round(progress * 100) + '%'"
            :aria-label="en ? 'Scrub through the page' : '拖动波形浏览官网'"
            @input="scrub"
          />
        </div>
      </div>
    </div>
  </div>
</template>
<style scoped>
.cue-rail {
  position: sticky;
  top: 0;
  z-index: 20;
  border-block: 1px solid var(--rule);
  background: var(--page);
}
.rail-inner {
  display: flex;
  align-items: center;
  gap: 24px;
  padding-block: 8px;
}
.rail-readout {
  flex: 0 0 110px;
  display: grid;
  gap: 4px;
}
.rail-readout b {
  white-space: nowrap;
  font:
    italic 750 21px/1 'Segoe UI',
    sans-serif;
  letter-spacing: -0.07em;
}
.rail-readout span {
  color: var(--sub);
  font-size: 12px;
}
.rail-readout output {
  font:
    600 12px/1 ui-monospace,
    Consolas,
    monospace;
  color: var(--ink);
}
.rail-score {
  min-width: 0;
  flex: 1;
}
.rail-links {
  position: relative;
  height: 26px;
  display: flex;
  justify-content: space-around;
}
.rail-links a {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  color: var(--sub);
}
.rail-links a[style*='left'] {
  position: absolute;
  top: 0;
  white-space: nowrap;
}
.rail-links a[aria-current] {
  color: var(--ink);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.rail-links .cue-mark {
  width: 17px;
  height: 18px;
  font-size: 11px;
}
.rail-wave {
  position: relative;
  height: 30px;
  background-color: var(--waveform-bg);
  isolation: isolate;
}
.rail-shape {
  display: block;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.rail-veil,
.rail-needle,
.rail-wave i {
  position: absolute;
  inset: 0 auto 0 0;
  pointer-events: none;
}
.rail-veil {
  background: var(--ink);
  opacity: 0.22;
}
.rail-wave i {
  width: 2px;
}
.rail-needle {
  width: 2px;
  background: var(--ink);
  box-shadow: 0 0 0 1px var(--page);
}
.rail-wave input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: ew-resize;
}
.rail-wave:focus-within {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}
@media (max-width: 760px) {
  .rail-inner {
    gap: 12px;
  }
  .rail-readout {
    flex-basis: 54px;
  }
  .rail-readout b {
    font-size: 17px;
  }
  .rail-readout span {
    display: grid;
    gap: 2px;
  }
  .rail-links {
    justify-content: space-between;
    height: auto;
  }
  .rail-links a[style*='left'] {
    position: static;
  }
  .rail-links a {
    min-height: 29px;
    gap: 3px;
  }
  .rail-wave {
    height: 25px;
  }
}
@media (max-width: 510px) {
  .rail-inner {
    display: block;
  }
  .rail-readout {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  .rail-readout b {
    font-size: 14px;
  }
  .rail-readout span {
    display: inline;
  }
  .rail-links a {
    white-space: normal;
    font-size: 12px;
  }
}
@media (pointer: coarse) {
  .rail-links a {
    min-height: 44px;
  }
  .rail-links {
    height: 44px;
  }
  .rail-wave input {
    top: 0;
    height: calc(100% + 8px);
  }
}
</style>
