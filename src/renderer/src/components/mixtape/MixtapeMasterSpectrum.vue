<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import type { useMixtape } from '../../composables/useMixtape'
const props = defineProps<{ mix: ReturnType<typeof useMixtape>; running: boolean }>()
const { t } = useI18n()
const path = ref('')
const empty = () => ({ peak: -Infinity, rms: -Infinity })
const channels = ref([empty(), empty()])
const peakHold = ref(-Infinity)
const clipped = ref(false)
const frozen = ref(false)
function resetPeakHold() {
  peakHold.value = -Infinity
  clipped.value = false
}
function toggleFreeze() {
  if (!props.running && !frozen.value) return
  frozen.value = !frozen.value
}
function onStageKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
  if (event.key === ' ' || event.key === 'Enter' || (!event.repeat && event.code === 'KeyF')) {
    event.preventDefault()
    toggleFreeze()
  } else if (
    !event.repeat &&
    (event.key === 'Home' || event.key === '0' || event.code === 'KeyR' || event.code === 'KeyC')
  ) {
    event.preventDefault()
    resetPeakHold()
  }
}
const format = (db: number) => (Number.isFinite(db) && db > -100 ? db.toFixed(1) : '−∞')
const peak = computed(() => Math.max(...channels.value.map((c) => c.peak)))
const rms = computed(
  () => 10 * Math.log10(channels.value.reduce((sum, c) => sum + 10 ** (c.rms / 10), 0) / 2)
)
const crestHint = computed(() => {
  if (
    !Number.isFinite(peak.value) ||
    !Number.isFinite(rms.value) ||
    peak.value <= -100 ||
    rms.value <= -100
  )
    return ''
  const crestText = t('mixtape.studio.spectrumCrestHint', {
    crest: '+' + Math.max(0, peak.value - rms.value).toFixed(1)
  })
  const [left, right] = channels.value
  if (
    left &&
    right &&
    Number.isFinite(left.rms) &&
    Number.isFinite(right.rms) &&
    left.rms > -90 &&
    right.rms > -90
  ) {
    const diff = right.rms - left.rms
    if (Math.abs(diff) >= 0.5) {
      return `${crestText} · ${diff > 0 ? 'R' : 'L'} +${Math.abs(diff).toFixed(1)} dB`
    }
  }
  return crestText
})
function percent(db: number) {
  return Math.min(100, Math.max(0, 100 + (100 * db) / 60)) + '%'
}
watch(
  () => props.running,
  (on, _, clean) => {
    if (!on) {
      channels.value = [empty(), empty()]
      path.value = ''
      frozen.value = false
      resetPeakHold()
      return
    }
    const { output, context } = props.mix.transitionAudio.output()
    const splitter = context.createChannelSplitter(2)
    output.connect(splitter)
    const analyzers = [0, 1].map((i) => {
      const node = context.createAnalyser()
      node.fftSize = 4096
      node.smoothingTimeConstant = 0.72
      splitter.connect(node, i)
      return {
        node,
        samples: new Float32Array(node.fftSize),
        bins: new Float32Array(node.frequencyBinCount)
      }
    })
    let frame = 0,
      last = -Infinity
    const rate = context.sampleRate
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick)
      if (frozen.value || now - last < 40) return
      last = now
      channels.value = analyzers.map(({ node, samples, bins }) => {
        node.getFloatTimeDomainData(samples)
        node.getFloatFrequencyData(bins)
        let max = 0,
          power = 0
        for (const value of samples) {
          max = Math.max(max, Math.abs(value))
          power += value * value
        }
        return { peak: 20 * Math.log10(max), rms: 10 * Math.log10(power / samples.length) }
      })
      const framePeak = Math.max(...channels.value.map((c) => c.peak))
      if (Number.isFinite(framePeak)) {
        if (framePeak > peakHold.value) peakHold.value = framePeak
        if (framePeak > 0) clipped.value = true
      }
      const bin = (i: number) =>
        Math.min(analyzers[0].bins.length - 1, Math.round((20 * 1000 ** (i / 96) * 4096) / rate))
      let line = ''
      for (let i = 0; i < 96; i++) {
        const from = bin(i),
          to = Math.max(from + 1, bin(i + 1))
        let max = -90
        for (let k = from; k < to; k++)
          max = Math.max(max, analyzers[0].bins[k], analyzers[1].bins[k])
        line += 'M' + (i * 3 + 1.5) + ' 90V' + Math.max(0, -max).toFixed(1)
      }
      path.value = line
    }
    frame = requestAnimationFrame(tick)
    clean(() => {
      cancelAnimationFrame(frame)
      output.disconnect(splitter)
      splitter.disconnect()
    })
  },
  { immediate: true }
)
</script>
<template>
  <section class="master-spectrum" :aria-label="t('mixtape.studio.spectrum')">
    <header>
      <strong>{{ t('mixtape.studio.spectrum') }}</strong>
      <button v-if="frozen" type="button" class="frozen-pill" @click="frozen = false">
        {{ t('mixtape.studio.spectrumFrozen') }}
      </button>
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="peak-hold-btn"
        :class="{ hot: clipped || peak > 0 }"
        :title="t('mixtape.studio.peakHoldResetHint')"
        :aria-label="t('mixtape.studio.peakHoldResetHint')"
        @click="resetPeakHold"
      >
        {{ clipped ? 'CLIP' : 'Peak' }} {{ format(Number.isFinite(peakHold) ? peakHold : peak) }} dB
      </BubbleBoxTrigger>
      <BubbleBoxTrigger tag="span" :title="crestHint">RMS {{ format(rms) }} dB</BubbleBoxTrigger>
    </header>
    <BubbleBoxTrigger
      tag="div"
      role="button"
      :tabindex="running || frozen ? 0 : -1"
      :aria-pressed="frozen"
      :aria-label="t('mixtape.studio.spectrumFreezeHint')"
      class="spectrum-stage"
      :class="{ 'is-frozen': frozen, 'is-interactive': running || frozen }"
      :title="t('mixtape.studio.spectrumFreezeHint')"
      @click="toggleFreeze"
      @dblclick="resetPeakHold"
      @keydown="onStageKeydown"
    >
      <svg viewBox="0 0 288 90" preserveAspectRatio="none" aria-hidden="true">
        <path
          d="M0 18H288M0 36H288M0 54H288M0 72H288M67 0V90M163 0V90M259 0V90"
          stroke="var(--border)"
          fill="none"
        />
        <path
          :d="path"
          stroke-width="2.4"
          :stroke="frozen ? 'var(--studio-amber)' : 'var(--studio-sample)'"
          fill="none"
        />
      </svg>
    </BubbleBoxTrigger>
    <div class="labels">
      <span>20</span><span>100</span><span>1k</span><span>10k</span><span>20k Hz</span>
    </div>
    <div v-for="(ch, i) in channels" :key="i" class="meter" @dblclick="resetPeakHold">
      <span>{{ i ? 'R' : 'L' }}</span>
      <div>
        <b :style="{ width: percent(ch.rms) }"></b><i :style="{ left: percent(ch.peak) }"></i>
      </div>
      <output :class="{ hot: ch.peak > 0 }">{{ format(ch.peak) }}</output>
    </div>
  </section>
</template>
<style scoped>
.master-spectrum {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
  font: 10px/1.3 var(--font-mono, monospace);
  color: var(--text-secondary);
}
header,
.meter {
  display: flex;
  align-items: center;
  gap: 8px;
}
header {
  min-height: 24px;
  justify-content: space-between;
  flex-wrap: wrap;
  row-gap: 2px;
}
header strong {
  color: var(--text);
  font-size: 12px;
}
.spectrum-stage {
  display: flex;
  height: 0;
  flex: 1 1 0;
  min-height: 52px;
  width: 100%;
}
.spectrum-stage.is-interactive {
  cursor: pointer;
}
.spectrum-stage:focus-visible {
  outline: 1px solid var(--studio-amber);
  outline-offset: -1px;
}
.spectrum-stage.is-frozen svg {
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--studio-amber) 55%, transparent);
}
svg {
  width: 100%;
  height: 100%;
  background: var(--waveform-bg);
}
.frozen-pill {
  font: inherit;
  color: var(--studio-amber);
  background: color-mix(in srgb, var(--studio-amber) 14%, var(--bg-elev));
  border: 1px solid color-mix(in srgb, var(--studio-amber) 50%, var(--border));
  border-radius: 3px;
  padding: 0 5px;
  cursor: pointer;
}
.labels {
  display: grid;
  grid-template-columns: 23% 33% 1fr 12% auto;
  white-space: nowrap;
}
.meter div {
  position: relative;
  flex: 1;
  height: 6px;
  background: var(--border);
}
b,
i {
  display: block;
  position: absolute;
  height: 100%;
  background: var(--studio-sample);
}
i {
  width: 2px;
  background: var(--studio-amber);
}
output {
  width: 34px;
  text-align: right;
}
.hot {
  color: var(--mixtape-error-soft);
}
.peak-hold-btn {
  font: inherit;
  color: inherit;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 3px;
  padding: 0 4px;
  cursor: pointer;
}
.peak-hold-btn:hover {
  border-color: var(--border);
  background: var(--hover);
}
.peak-hold-btn.hot {
  color: var(--mixtape-error-soft);
  border-color: color-mix(in srgb, var(--mixtape-error-soft) 55%, transparent);
  font-weight: 600;
}
</style>
