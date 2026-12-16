<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import type { OverlayScrollbars } from 'overlayscrollbars'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { t } from '@renderer/utils/translate'
import { invokeAudioQualityDetect } from '@renderer/utils/audioQualityActions'
import type {
  AudioQualityCheckResult,
  AudioQualityDetectionResult,
  AudioQualityVerdict
} from '@shared/audioQualityDetection'

const props = defineProps<{
  filePath: string
  songTitle?: string
  onClose?: () => void
}>()

const { dialogVisible, closeWithAnimation } = useDialogTransition()
const shell = useTemplateRef<HTMLElement>('shell')
const close = () => closeWithAnimation(() => props.onClose?.())
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, close)
useConfirmDialogPresence()

const loading = ref(true)
const errorText = ref('')
const result = ref<AudioQualityDetectionResult | null>(null)
const canvasRef = useTemplateRef<HTMLCanvasElement>('spectrumCanvas')
let resizeObserver: ResizeObserver | null = null

const songLabel = computed(() => {
  const name = String(props.songTitle || '').trim()
  return name || props.filePath.split(/[/\\]/).pop() || props.filePath
})

const overallTone = computed(() => {
  if (loading.value) return 'loading'
  if (errorText.value) return 'error'
  if (!result.value) return 'neutral'
  return result.value.overall
})

const overallLabel = computed(() => {
  if (!result.value) return ''
  if (result.value.overall === 'suspicious') return t('audioQuality.overallSuspicious')
  if (result.value.overall === 'inconclusive') return t('audioQuality.overallInconclusive')
  return t('audioQuality.overallLooksOk')
})

const overallLead = computed(() => {
  if (!result.value) return ''
  if (result.value.overall === 'suspicious') return t('audioQuality.overallLeadSuspicious')
  if (result.value.overall === 'inconclusive') return t('audioQuality.overallLeadInconclusive')
  return t('audioQuality.overallLeadLooksOk')
})

const metaLabel = computed(() => {
  if (!result.value) return ''
  const meta = result.value.meta
  const khz = Math.round((meta.sampleRate / 1000) * 10) / 10
  const bits =
    meta.bitsPerSample != null
      ? t('audioQuality.bitsLabel', { bits: meta.bitsPerSample })
      : t('audioQuality.bitsUnknown')
  const bitrate =
    meta.bitrateKbps != null
      ? t('audioQuality.bitrateLabel', { kbps: meta.bitrateKbps })
      : t('audioQuality.bitrateUnknown')
  return t('audioQuality.fileMeta', {
    rate: t('audioQuality.rateLabel', { khz }),
    bits,
    bitrate
  })
})

const visibleChecks = computed(() =>
  (result.value?.checks || []).filter((item) => item.verdict !== 'notApplicable')
)

const skippedCount = computed(
  () => (result.value?.checks || []).filter((item) => item.verdict === 'notApplicable').length
)

const spectrumCaption = computed(() => {
  if (!result.value) return ''
  if (result.value.cutoffHz == null) return t('audioQuality.cutoffUnknown')
  return t('audioQuality.cutoffSoft')
})

const verdictText = (verdict: AudioQualityVerdict) => {
  if (verdict === 'pass') return t('audioQuality.verdictPass')
  if (verdict === 'fail') return t('audioQuality.verdictFail')
  if (verdict === 'inconclusive') return t('audioQuality.verdictInconclusive')
  return t('audioQuality.verdictNotApplicable')
}

const kindText = (kind: AudioQualityCheckResult['kind']) => t(`audioQuality.kind.${kind}`)

const messageText = (check: AudioQualityCheckResult) =>
  t(`audioQuality.msg.${check.messageCode}`, check.params || {})

const makeBodyScrollable = (instance: OverlayScrollbars) => {
  const { viewport } = instance.elements()
  viewport.tabIndex = 0
  viewport.setAttribute('role', 'region')
  viewport.setAttribute('aria-labelledby', titleId)
}

const drawSpectrum = () => {
  const canvas = canvasRef.value
  const data = result.value?.spectrum
  if (!canvas || !data?.length) return
  const width = Math.max(1, canvas.clientWidth || 420)
  const height = 132
  const dpr = window.devicePixelRatio || 1
  canvas.width = Math.floor(width * dpr)
  canvas.height = Math.floor(height * dpr)
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)

  const styles = getComputedStyle(canvas)
  const accent = styles.getPropertyValue('--accent').trim() || '#6aa8ff'
  const textWeak = styles.getPropertyValue('--text-weak').trim() || '#8a8a93'
  const border = styles.getPropertyValue('--border').trim() || 'rgba(255,255,255,0.08)'

  const padX = 2
  const padY = 6
  const minDb = -90
  const maxDb = 0
  const toX = (x: number) => padX + x * (width - padX * 2)
  const toY = (db: number) => {
    const tNorm = (db - minDb) / (maxDb - minDb)
    return height - padY - Math.min(1, Math.max(0, tNorm)) * (height - padY * 2)
  }

  // quiet baseline
  ctx.strokeStyle = border
  ctx.globalAlpha = 0.7
  ctx.beginPath()
  ctx.moveTo(padX, height - padY)
  ctx.lineTo(width - padX, height - padY)
  ctx.stroke()
  ctx.globalAlpha = 1

  // filled area
  ctx.beginPath()
  data.forEach((point, index) => {
    const x = toX(point.x)
    const y = toY(point.db)
    if (index === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  const last = data[data.length - 1]
  const first = data[0]
  ctx.lineTo(toX(last.x), height - padY)
  ctx.lineTo(toX(first.x), height - padY)
  ctx.closePath()
  const fill = ctx.createLinearGradient(0, padY, 0, height - padY)
  fill.addColorStop(0, accent)
  fill.addColorStop(1, 'transparent')
  ctx.globalAlpha = 0.22
  ctx.fillStyle = fill
  ctx.fill()
  ctx.globalAlpha = 1

  // line
  ctx.beginPath()
  data.forEach((point, index) => {
    const x = toX(point.x)
    const y = toY(point.db)
    if (index === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  ctx.strokeStyle = accent
  ctx.lineWidth = 1.75
  ctx.lineJoin = 'round'
  ctx.stroke()

  const cutoff = result.value?.cutoffHz
  const nyquist = result.value?.evidence.nyquistHz || 0
  if (cutoff != null && nyquist > 0) {
    const x = toX(Math.min(1, Math.max(0, cutoff / nyquist)))
    ctx.strokeStyle = textWeak
    ctx.globalAlpha = 0.55
    ctx.setLineDash([3, 4])
    ctx.beginPath()
    ctx.moveTo(x, padY)
    ctx.lineTo(x, height - padY)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.globalAlpha = 1
  }
}

let disposed = false
const runDetect = async () => {
  loading.value = true
  errorText.value = ''
  result.value = null
  shell.value?.focus({ preventScroll: true })
  try {
    const next = await invokeAudioQualityDetect(props.filePath)
    if (!disposed) result.value = next
  } catch (error) {
    if (!disposed) errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    if (!disposed) {
      loading.value = false
      await nextTick()
      requestAnimationFrame(drawSpectrum)
    }
  }
}

watch(result, async () => {
  await nextTick()
  requestAnimationFrame(drawSpectrum)
})

watch(
  canvasRef,
  (canvas) => {
    resizeObserver?.disconnect()
    resizeObserver = null
    if (canvas && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => requestAnimationFrame(drawSpectrum))
      resizeObserver.observe(canvas)
    }
  },
  { flush: 'post' }
)

onMounted(async () => {
  await runDetect()
})

onUnmounted(() => {
  disposed = true
  resizeObserver?.disconnect()
  resizeObserver = null
})
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="titleId" class="dialog-title dialog-header">
        {{ t('audioQuality.dialogTitle') }}
      </div>
      <OverlayScrollbarsComponent
        class="stats-body"
        :options="{
          scrollbars: { autoHide: 'leave', autoHideDelay: 50, clickScroll: true },
          overflow: { x: 'hidden', y: 'scroll' }
        }"
        @os-initialized="makeBodyScrollable"
      >
        <div class="stats">
          <div class="hero">
            <span
              class="status-mark"
              :class="{
                loading: overallTone === 'loading',
                error: overallTone === 'error',
                suspicious: overallTone === 'suspicious',
                inconclusive: overallTone === 'inconclusive',
                looksOk: overallTone === 'looksOk'
              }"
              aria-hidden="true"
            >
              <svg
                v-if="overallTone === 'loading'"
                class="spin"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
              >
                <path d="M12 3a9 9 0 1 1-9 9" />
              </svg>
              <svg
                v-else-if="overallTone === 'error' || overallTone === 'suspicious'"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M12 6v7m0 4v.2" />
              </svg>
              <svg
                v-else-if="overallTone === 'inconclusive'"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M12 17h.01M9.1 9a3 3 0 1 1 4.7 2.5c-.8.7-1.3 1.2-1.3 2.2" />
              </svg>
              <svg
                v-else
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="m5 12 4.5 4.5L19 7" />
              </svg>
            </span>
            <div class="hero-copy">
              <h2 v-if="loading">{{ t('audioQuality.analyzing') }}</h2>
              <h2 v-else-if="errorText">{{ t('audioQuality.analyzeFailed') }}</h2>
              <h2 v-else>{{ overallLabel }}</h2>
              <p class="song-name">{{ songLabel }}</p>
              <p v-if="loading" class="lead">{{ t('audioQuality.analyzingHint') }}</p>
              <p v-else-if="errorText" class="lead">{{ t('audioQuality.analyzeFailedHint') }}</p>
              <p v-else class="lead">{{ overallLead }}</p>
              <p v-if="result && !loading" class="meta">{{ metaLabel }}</p>
            </div>
          </div>

          <template v-if="result && !loading">
            <section
              v-if="visibleChecks.length"
              class="checks"
              :aria-label="t('audioQuality.checksHeading')"
            >
              <div
                v-for="check in visibleChecks"
                :key="check.kind"
                class="check-row"
                :data-verdict="check.verdict"
              >
                <div class="check-top">
                  <span class="check-kind">{{ kindText(check.kind) }}</span>
                  <span class="check-verdict" :data-verdict="check.verdict">{{
                    verdictText(check.verdict)
                  }}</span>
                </div>
                <p class="check-msg">{{ messageText(check) }}</p>
              </div>
            </section>
            <p v-if="skippedCount" class="skipped">
              {{ t('audioQuality.skippedNote', { count: skippedCount }) }}
            </p>

            <section class="spectrum-card" :aria-label="t('audioQuality.spectrumTitle')">
              <div class="spectrum-head">
                <span class="spectrum-title">{{ t('audioQuality.spectrumTitle') }}</span>
                <span class="spectrum-range">{{ t('audioQuality.spectrumRange') }}</span>
              </div>
              <canvas ref="spectrumCanvas" class="spectrum-canvas" />
              <p class="spectrum-caption">{{ spectrumCaption }}</p>
              <p class="spectrum-hint">{{ t('audioQuality.spectrumHint') }}</p>
            </section>

            <p class="disclaimer">{{ t('audioQuality.disclaimer') }}</p>
          </template>
        </div>
      </OverlayScrollbarsComponent>
      <div class="dialog-footer">
        <button v-if="errorText && !loading" class="button" type="button" @click="runDetect">
          {{ t('audioQuality.retry') }}
        </button>
        <button class="button" type="button" @click="close">{{ t('common.close') }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.inner {
  width: 480px;
  padding: 0;
  display: flex;
  flex-direction: column;
}
.stats-body {
  flex: 0 1 auto;
  min-height: 0;
}
.stats {
  padding: 18px 18px 14px;
  overflow-wrap: anywhere;
  color: var(--text);
}
.hero {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}
.status-mark {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  margin-top: 2px;
  flex: none;
  border-radius: 50%;
  color: var(--text-weak);
  background: color-mix(in srgb, currentColor 12%, transparent);
}
.status-mark svg {
  width: 19px;
  height: 19px;
}
.status-mark.looksOk {
  color: var(--success-text);
}
.status-mark.suspicious,
.status-mark.error {
  color: var(--warning-text);
}
.status-mark.inconclusive,
.status-mark.loading {
  color: var(--text-weak);
}
.spin {
  transform-origin: 12px 12px;
  animation: aq-spin 0.9s linear infinite;
}
@keyframes aq-spin {
  to {
    transform: rotate(360deg);
  }
}
.hero-copy {
  min-width: 0;
  flex: 1;
}
h2 {
  margin: 0;
  font-size: 19px;
  font-weight: 600;
  line-height: 1.35;
}
.song-name {
  margin: 4px 0 0;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
}
.lead,
.meta,
.skipped,
.spectrum-caption,
.spectrum-hint,
.disclaimer,
.check-msg {
  margin: 6px 0 0;
  color: var(--text-weak);
  font-size: 12px;
  line-height: 1.5;
}
.meta {
  margin-top: 8px;
}
.checks {
  margin-top: 16px;
  padding-top: 4px;
  border-top: 1px solid var(--border);
}
.check-row {
  padding: 12px 0;
}
.check-row + .check-row {
  border-top: 1px solid color-mix(in srgb, var(--border) 80%, transparent);
}
.check-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.check-kind {
  font-size: 13px;
  font-weight: 600;
}
.check-verdict {
  flex: none;
  font-size: 12px;
  padding: 1px 8px;
  border-radius: 999px;
  border: 1px solid var(--border);
  color: var(--text-weak);
}
.check-verdict[data-verdict='pass'] {
  color: var(--success-text);
  border-color: color-mix(in srgb, var(--success-text) 35%, var(--border));
}
.check-verdict[data-verdict='fail'] {
  color: var(--warning-text);
  border-color: color-mix(in srgb, var(--warning-text) 40%, var(--border));
}
.check-verdict[data-verdict='inconclusive'] {
  color: var(--text-weak);
}
.skipped {
  margin-top: 4px;
}
.spectrum-card {
  margin-top: 14px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-elev, transparent) 70%, transparent);
}
.spectrum-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
}
.spectrum-title {
  font-size: 13px;
  font-weight: 600;
}
.spectrum-range {
  color: var(--text-weak);
  font-size: 11px;
}
.spectrum-canvas {
  width: 100%;
  height: 132px;
  display: block;
  border-radius: 6px;
}
.spectrum-caption {
  margin-top: 8px;
}
.spectrum-hint,
.disclaimer {
  margin-top: 4px;
}
.disclaimer {
  margin-top: 12px;
}
.dialog-footer {
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 16px;
}
.dialog-footer button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
