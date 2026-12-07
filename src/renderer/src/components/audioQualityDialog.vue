<script setup lang="ts">
import { computed, onMounted, ref, watch, useTemplateRef } from 'vue'
import SummaryDialogFrame from './SummaryDialogFrame.vue'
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

const loading = ref(true)
const errorText = ref('')
const result = ref<AudioQualityDetectionResult | null>(null)
const canvasRef = useTemplateRef<HTMLCanvasElement>('spectrumCanvas')

const titleLabel = computed(() => {
  const name = String(props.songTitle || '').trim()
  return name || props.filePath.split(/[/\\]/).pop() || props.filePath
})

const overallLabel = computed(() => {
  if (!result.value) return ''
  if (result.value.overall === 'suspicious') return t('audioQuality.overallSuspicious')
  if (result.value.overall === 'inconclusive') return t('audioQuality.overallInconclusive')
  return t('audioQuality.overallLooksOk')
})

const metaLabel = computed(() => {
  if (!result.value) return ''
  const meta = result.value.meta
  const bits =
    meta.bitsPerSample != null ? `${meta.bitsPerSample} bit` : t('audioQuality.bitsUnknown')
  const bitrate =
    meta.bitrateKbps != null ? `${meta.bitrateKbps} kbps` : t('audioQuality.bitrateUnknown')
  return t('audioQuality.fileMeta', {
    sampleRate: meta.sampleRate,
    bits,
    bitrate
  })
})

const cutoffLabel = computed(() => {
  if (!result.value) return ''
  const hz = result.value.cutoffHz
  if (hz == null) return t('audioQuality.cutoffUnknown')
  return t('audioQuality.cutoffLabel', { hz: Math.round(hz) })
})

const verdictClass = (verdict: AudioQualityVerdict) => `verdict-${verdict}`

const verdictText = (verdict: AudioQualityVerdict) => {
  if (verdict === 'pass') return t('audioQuality.verdictPass')
  if (verdict === 'fail') return t('audioQuality.verdictFail')
  if (verdict === 'inconclusive') return t('audioQuality.verdictInconclusive')
  return t('audioQuality.verdictNotApplicable')
}

const kindText = (kind: AudioQualityCheckResult['kind']) => t(`audioQuality.kind.${kind}`)

const messageText = (check: AudioQualityCheckResult) => {
  const key = `audioQuality.msg.${check.messageCode}`
  return t(key, check.params || {})
}

const drawSpectrum = () => {
  const canvas = canvasRef.value
  const data = result.value?.spectrum
  if (!canvas || !data?.length) return
  const width = canvas.clientWidth || 480
  const height = 160
  const dpr = window.devicePixelRatio || 1
  canvas.width = Math.floor(width * dpr)
  canvas.height = Math.floor(height * dpr)
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)

  const styles = getComputedStyle(canvas)
  const bg = styles.getPropertyValue('--dialog-bg').trim() || '#1c1c1f'
  const accent = styles.getPropertyValue('--accent').trim() || '#6aa8ff'
  const muted = styles.getPropertyValue('--text-secondary').trim() || '#8a8a93'
  const line = styles.getPropertyValue('--border-color').trim() || '#333'

  ctx.fillStyle = bg
  ctx.fillRect(0, 0, width, height)

  // grid
  ctx.strokeStyle = line
  ctx.globalAlpha = 0.35
  ctx.lineWidth = 1
  for (let i = 1; i < 4; i += 1) {
    const y = (height / 4) * i
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(width, y)
    ctx.stroke()
  }
  ctx.globalAlpha = 1

  const minDb = -90
  const maxDb = 0
  const toY = (db: number) => {
    const tNorm = (db - minDb) / (maxDb - minDb)
    return height - Math.min(1, Math.max(0, tNorm)) * (height - 8) - 4
  }

  ctx.beginPath()
  data.forEach((point, index) => {
    const x = point.x * (width - 2) + 1
    const y = toY(point.db)
    if (index === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  ctx.strokeStyle = accent
  ctx.lineWidth = 2
  ctx.stroke()

  const cutoff = result.value?.cutoffHz
  const nyquist = result.value?.evidence.nyquistHz || 0
  if (cutoff != null && nyquist > 0) {
    const x = (cutoff / nyquist) * (width - 2) + 1
    ctx.strokeStyle = muted
    ctx.setLineDash([4, 4])
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, height)
    ctx.stroke()
    ctx.setLineDash([])
  }
}

watch(result, () => {
  requestAnimationFrame(drawSpectrum)
})

onMounted(async () => {
  loading.value = true
  errorText.value = ''
  try {
    result.value = await invokeAudioQualityDetect(props.filePath)
  } catch (error) {
    errorText.value = t('audioQuality.analyzeFailed', {
      error: error instanceof Error ? error.message : String(error)
    })
  } finally {
    loading.value = false
    requestAnimationFrame(drawSpectrum)
  }
})

const close = () => props.onClose?.()
</script>

<template>
  <SummaryDialogFrame :title="t('audioQuality.dialogTitle')" @close="close">
    <div class="aq-body">
      <div class="aq-title">{{ titleLabel }}</div>
      <div v-if="loading" class="aq-status">{{ t('audioQuality.analyzing') }}</div>
      <div v-else-if="errorText" class="aq-error">{{ errorText }}</div>
      <template v-else-if="result">
        <div class="aq-overall" :data-overall="result.overall">{{ overallLabel }}</div>
        <div class="aq-meta">{{ metaLabel }}</div>
        <div class="aq-checks">
          <div v-for="check in result.checks" :key="check.kind" class="aq-check">
            <div class="aq-check-head">
              <span class="aq-kind">{{ kindText(check.kind) }}</span>
              <span class="aq-verdict" :class="verdictClass(check.verdict)">{{
                verdictText(check.verdict)
              }}</span>
            </div>
            <div class="aq-msg">{{ messageText(check) }}</div>
          </div>
        </div>
        <div class="aq-spectrum-block">
          <div class="aq-spectrum-title">{{ t('audioQuality.spectrumTitle') }}</div>
          <canvas ref="spectrumCanvas" class="aq-canvas" />
          <div class="aq-cutoff">{{ cutoffLabel }}</div>
          <div class="aq-hint">{{ t('audioQuality.spectrumHint') }}</div>
        </div>
        <div class="aq-disclaimer">{{ t('audioQuality.disclaimer') }}</div>
      </template>
    </div>
  </SummaryDialogFrame>
</template>

<style scoped>
:deep(.inner) {
  width: 560px;
}
.aq-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.aq-title {
  font-weight: 600;
  line-height: 1.35;
}
.aq-status,
.aq-meta,
.aq-hint,
.aq-disclaimer,
.aq-cutoff,
.aq-msg {
  color: var(--text-secondary, #8a8a93);
  font-size: 12px;
  line-height: 1.45;
}
.aq-error {
  color: var(--danger, #ff6b6b);
  font-size: 13px;
}
.aq-overall {
  font-size: 14px;
  font-weight: 600;
}
.aq-overall[data-overall='suspicious'] {
  color: var(--danger, #ff6b6b);
}
.aq-overall[data-overall='inconclusive'] {
  color: var(--warning, #e6b35a);
}
.aq-overall[data-overall='looksOk'] {
  color: var(--success, #5dce8e);
}
.aq-checks {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.aq-check {
  border: 1px solid var(--border-color, #333);
  border-radius: 8px;
  padding: 10px 12px;
}
.aq-check-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
}
.aq-kind {
  font-weight: 600;
  font-size: 13px;
}
.aq-verdict {
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--border-color, #333);
}
.verdict-pass {
  color: var(--success, #5dce8e);
}
.verdict-fail {
  color: var(--danger, #ff6b6b);
}
.verdict-inconclusive {
  color: var(--warning, #e6b35a);
}
.verdict-notApplicable {
  color: var(--text-secondary, #8a8a93);
}
.aq-spectrum-title {
  font-weight: 600;
  font-size: 13px;
  margin-bottom: 8px;
}
.aq-canvas {
  width: 100%;
  height: 160px;
  border-radius: 8px;
  border: 1px solid var(--border-color, #333);
  display: block;
}
.aq-disclaimer {
  margin-top: 4px;
}
</style>
