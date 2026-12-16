<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  toRef,
  useId,
  useTemplateRef,
  watch
} from 'vue'
import hotkeys from 'hotkeys-js'
import { v4 as uuidV4 } from 'uuid'
import utils from '@renderer/utils/utils'
import { t } from '@renderer/utils/translate'
import { useDialogFocus } from '@renderer/composables/useDialogFocus'
import { getUserGuideCardCopy } from '@renderer/composables/userGuideCopy'
import { useUserGuideSpotlight } from '@renderer/composables/useUserGuideSpotlight'
import {
  USER_GUIDE_DEFAULT_BEAT_ID,
  type UserGuideBeatId,
  type UserGuideStepId
} from '@shared/userGuide'

const props = defineProps<{
  step: UserGuideStepId
  beat?: UserGuideBeatId
  rekordboxUser: boolean
  beatNumber?: number
  beatCount?: number
  hasNext?: boolean
}>()

const emit = defineEmits<{
  next: []
  skip: []
}>()

const uuid = uuidV4()
const titleId = useId()
const panelEl = ref<HTMLElement | null>(null)
const primaryButton = useTemplateRef<HTMLButtonElement>('primaryButton')
const { keepTabInDialog } = useDialogFocus(panelEl)
const stepRef = toRef(props, 'step')
const beatRef = computed(() => props.beat || USER_GUIDE_DEFAULT_BEAT_ID)
const rekordboxUserRef = toRef(props, 'rekordboxUser')
const {
  hole,
  retriesExhausted,
  panelStyle,
  arrowSide,
  panelWidth,
  holeRadius,
  viewWidth,
  viewHeight,
  maskPath,
  update
} = useUserGuideSpotlight(stepRef, beatRef, rekordboxUserRef, panelEl)
const copy = computed(() => getUserGuideCardCopy(props.step, beatRef.value, props.rekordboxUser))
const showProgress = computed(() => (props.beatCount || 1) > 1)
const showSpotlight = computed(() => Boolean(hole.value) || retriesExhausted.value)
const progressText = computed(() =>
  t('userGuide.progress', {
    current: props.beatNumber || 1,
    total: props.beatCount || 1
  })
)
const primaryLabel = computed(() => (props.hasNext ? t('userGuide.next') : t('userGuide.gotIt')))
const holeStyle = computed(() => {
  if (!hole.value) return {}
  return {
    left: `${Math.round(hole.value.x)}px`,
    top: `${Math.round(hole.value.y)}px`,
    width: `${Math.round(hole.value.w)}px`,
    height: `${Math.round(hole.value.h)}px`,
    borderRadius: `${holeRadius}px`
  }
})

const goNext = () => emit('next')
const skip = () => emit('skip')
const spotlightEl = ref<HTMLElement | null>(null)

const setHtmlDragActive = (active: boolean) => {
  spotlightEl.value?.classList.toggle('is-html-drag-active', active)
}

const handleHtmlDragStart = () => setHtmlDragActive(true)
const handleHtmlDragFinish = () => setHtmlDragActive(false)
const handleWindowKeydown = (event: KeyboardEvent) => {
  if (!showSpotlight.value || event.isComposing || event.keyCode === 229) return
  if (hotkeys.getScope() !== uuid) return
  if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) {
    const panel = panelEl.value
    const active = typeof document !== 'undefined' ? document.activeElement : null
    const inside =
      panel !== null &&
      active !== null &&
      typeof Node !== 'undefined' &&
      active instanceof Node &&
      panel.contains(active)
    if (panel && !inside) {
      keepTabInDialog(event)
    }
    return
  }
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    skip()
    return
  }
  if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault()
    event.stopPropagation()
    goNext()
  }
}

watch(
  [showSpotlight, () => props.step, () => props.beat],
  async ([visible]) => {
    if (!visible) return
    await nextTick()
    primaryButton.value?.focus({ preventScroll: true })
  },
  { flush: 'post' }
)

onMounted(() => {
  hotkeys('Enter,E', uuid, (event) => {
    if (!showSpotlight.value || event.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter' && event.target instanceof HTMLButtonElement) return
    if (event.repeat) return false
    goNext()
    return false
  })
  hotkeys('Esc', uuid, (event) => {
    if (!showSpotlight.value || event.isComposing || event.keyCode === 229) return
    if (event.repeat) return false
    skip()
    return false
  })
  utils.setHotkeysScpoe(uuid)
  window.addEventListener('keydown', handleWindowKeydown, true)
  window.addEventListener('dragstart', handleHtmlDragStart, true)
  window.addEventListener('dragend', handleHtmlDragFinish, true)
  window.addEventListener('drop', handleHtmlDragFinish, true)
  void nextTick(() => {
    update()
    if (showSpotlight.value) primaryButton.value?.focus({ preventScroll: true })
  })
})

onUnmounted(() => {
  utils.delHotkeysScope(uuid)
  window.removeEventListener('keydown', handleWindowKeydown, true)
  window.removeEventListener('dragstart', handleHtmlDragStart, true)
  window.removeEventListener('dragend', handleHtmlDragFinish, true)
  window.removeEventListener('drop', handleHtmlDragFinish, true)
  setHtmlDragActive(false)
})
</script>

<template>
  <div
    ref="spotlightEl"
    class="user-guide-spotlight unselectable"
    :class="{ 'is-pending': !showSpotlight }"
    role="dialog"
    aria-modal="true"
    :aria-labelledby="titleId"
  >
    <template v-if="showSpotlight">
      <svg
        class="user-guide-mask"
        :viewBox="`0 0 ${viewWidth} ${viewHeight}`"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path :d="maskPath" fill-rule="evenodd" @click="goNext" />
      </svg>
      <div v-if="hole" class="user-guide-hole" :style="holeStyle" aria-hidden="true">
        <div class="user-guide-hole__ring"></div>
        <div class="user-guide-hole__pulse"></div>
      </div>
      <div
        ref="panelEl"
        class="user-guide-panel"
        :class="`user-guide-panel--arrow-${arrowSide}`"
        :style="{ width: `${panelWidth}px`, ...panelStyle }"
        tabindex="-1"
        @keydown.tab.capture="keepTabInDialog"
      >
        <div v-if="copy.kicker || showProgress" class="user-guide-panel__meta">
          <div v-if="copy.kicker" class="user-guide-panel__kicker">{{ copy.kicker }}</div>
          <div v-if="showProgress" class="user-guide-panel__progress">{{ progressText }}</div>
        </div>
        <div :id="titleId" class="user-guide-panel__title">{{ copy.title }}</div>
        <p v-for="(line, index) in copy.lines" :key="index" class="user-guide-panel__line">
          {{ line }}
        </p>
        <p v-if="copy.hint" class="user-guide-panel__hint">
          {{ copy.hint }}
        </p>
        <div class="user-guide-panel__actions">
          <button
            v-if="showProgress && hasNext"
            type="button"
            class="button user-guide-panel__btn"
            @click="skip"
          >
            {{ t('userGuide.skip') }}
          </button>
          <button
            ref="primaryButton"
            type="button"
            class="button user-guide-panel__btn"
            @click="goNext"
          >
            {{ primaryLabel }}
          </button>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped lang="scss">
.user-guide-spotlight {
  position: fixed;
  inset: 0;
  z-index: var(--z-blocking-overlay);
  pointer-events: none;
}

.user-guide-spotlight.is-pending {
  visibility: hidden;
}

.user-guide-mask {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  color: var(--user-guide-mask);
  pointer-events: none;
}

.user-guide-mask path {
  fill: currentColor;
  pointer-events: fill;
  cursor: default;
}

.user-guide-spotlight.is-html-drag-active .user-guide-mask path {
  pointer-events: none;
}

.user-guide-hole {
  position: absolute;
  pointer-events: none;
}

.user-guide-hole__ring {
  position: absolute;
  inset: 0;
  box-sizing: border-box;
  border-radius: inherit;
  border: 2px solid var(--accent);
  box-shadow: 0 0 14px color-mix(in srgb, var(--accent) 42%, transparent);
}

.user-guide-hole__pulse {
  position: absolute;
  inset: 0;
  box-sizing: border-box;
  border-radius: inherit;
  border: 2px solid color-mix(in srgb, var(--accent) 80%, transparent);
  animation: user-guide-pulse 1.8s ease-out infinite;
}

.user-guide-panel {
  position: absolute;
  z-index: 1;
  pointer-events: auto;
  box-sizing: border-box;
  padding: 16px 18px 14px;
  border: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  border-radius: 10px;
  background: var(--user-guide-panel);
  color: var(--text);
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.28);
  backdrop-filter: blur(12px);
}

.user-guide-panel__meta {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 6px;
}

.user-guide-panel__kicker {
  font-size: 11px;
  letter-spacing: 0.04em;
  color: var(--accent);
}

.user-guide-panel__progress {
  font-size: 11px;
  color: var(--text-weak);
  white-space: nowrap;
}

.user-guide-panel__title {
  margin-bottom: 8px;
  font-size: 16px;
  font-weight: 600;
}

.user-guide-panel__line {
  margin: 0 0 8px;
  font-size: 13px;
  line-height: 1.55;
}

.user-guide-panel__hint {
  margin: 2px 0 12px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-weak);
}

.user-guide-panel__actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}

.user-guide-panel__btn {
  border: 0;
  font: inherit;
  color: var(--text);
}

.user-guide-panel__btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.user-guide-panel::before {
  content: '';
  position: absolute;
  width: 12px;
  height: 12px;
  background: var(--user-guide-panel);
  border: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  transform: rotate(45deg);
}

.user-guide-panel--arrow-none::before {
  display: none;
}

.user-guide-panel--arrow-left::before {
  left: -7px;
  top: calc(var(--user-guide-arrow-offset, 22px) - 6px);
  border-right: none;
  border-top: none;
}

.user-guide-panel--arrow-right::before {
  right: -7px;
  top: calc(var(--user-guide-arrow-offset, 22px) - 6px);
  border-left: none;
  border-bottom: none;
}

.user-guide-panel--arrow-top::before {
  top: -7px;
  left: calc(var(--user-guide-arrow-offset, 22px) - 6px);
  border-right: none;
  border-bottom: none;
}

.user-guide-panel--arrow-bottom::before {
  bottom: -7px;
  left: calc(var(--user-guide-arrow-offset, 22px) - 6px);
  border-left: none;
  border-top: none;
}

@keyframes user-guide-pulse {
  0% {
    transform: scale(1);
    opacity: 0.72;
  }
  100% {
    transform: scale(1.16);
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .user-guide-hole__pulse {
    animation: none;
    display: none;
  }
}
</style>
