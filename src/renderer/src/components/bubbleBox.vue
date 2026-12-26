<script lang="ts">
let nextFloatingTooltipId = 0
</script>

<script setup lang="ts">
import { onUnmounted, ref, watch, nextTick, computed, useSlots } from 'vue'
import type { PropType } from 'vue'
import {
  MINI_PLAYER_CHANNELS,
  type MiniPlayerTooltipPayload,
  type TooltipShortcut
} from '@shared/miniPlayerWindow'
import BubbleShortcutRows from './BubbleShortcutRows.vue'
import shortcutIconAsset from '@renderer/assets/shortcutIcon.svg?asset'
import { isOverlayAnchorVisible, OVERLAY_GAP } from '@renderer/utils/overlayLayout'
const shortcutIcon = shortcutIconAsset

type FloatingTooltipWindow = Window & {
  __FRKB_MINI_PLAYER_FLOATING_TOOLTIP__?: boolean
}

type BoundaryType = 'window' | 'element'

const props = defineProps({
  // 触发气泡的锚点 DOM
  dom: {
    type: Object as PropType<HTMLElement | null>,
    default: null
  },
  // 标题（若未提供默认插槽，则使用标题+快捷键信息的布局）
  title: {
    type: String,
    default: ''
  },
  // 快捷键信息（可选）
  shortcut: {
    type: String,
    default: ''
  },
  secondaryShortcut: Object as PropType<TooltipShortcut>,
  // 显示/隐藏延迟（毫秒）
  showDelay: {
    type: Number,
    default: 500
  },
  hideDelay: {
    type: Number,
    default: 80
  },
  // 边界感知：窗口或指定元素
  boundary: {
    type: String as PropType<BoundaryType>,
    default: 'window'
  },
  boundaryEl: {
    type: Object as PropType<HTMLElement | null>,
    default: null
  },
  // 偏移距离
  offset: {
    type: Number,
    default: 8
  },
  // 最大宽度（自动换行），高度自适应
  maxWidth: {
    type: Number,
    default: 280
  },
  // 是否允许气泡拦截鼠标事件。默认不拦截，否则会叠在指针上把 HTML5 拖拽抢走。
  interactive: {
    type: Boolean,
    default: false
  },
  // 是否跟随鼠标移动定位（默认不跟随，只锚定到触发元素）
  followMouse: {
    type: Boolean,
    default: false
  },
  // 鼠标静止后才显示；移动时立即收起，并重新等待 showDelay
  showWhenMouseIdle: {
    type: Boolean,
    default: false
  },
  // 层级
  zIndex: {
    type: [Number, String] as PropType<number | string>,
    default: 'var(--z-tooltip)'
  },
  // 仅当锚点元素内容发生溢出（如被省略号遮挡）时才显示气泡
  onlyWhenOverflow: {
    type: Boolean,
    default: false
  },
  // 强制保持可见（例如旋钮拖拽/滚轮实时数值反馈），跳过延时并不被 pointerdown 立即隐藏
  forceVisible: {
    type: Boolean,
    default: false
  },
  // 聚焦锚点时是否自动展示气泡提示（搜索框等输入控件应关闭，避免打字时常驻并拦截 Esc）
  showOnFocus: {
    type: Boolean,
    default: true
  },
  // 锚点处于原生或语义禁用状态时跳过展示（例如禁用搜索框不应误报 Ctrl+F）
  skipWhenDisabled: {
    type: Boolean,
    default: false
  }
})

const slots = useSlots()
const visible = ref(false)
const bubbleEl = ref<HTMLDivElement | null>(null)
const topPx = ref(0)
const leftPx = ref(0)
const hoverTimer = ref<NodeJS.Timeout | null>(null)
const hideTimer = ref<NodeJS.Timeout | null>(null)
const mouseX = ref<number | null>(null)
const mouseY = ref<number | null>(null)
const resizeListenerOptions = { passive: true } as const

const effectiveInteractive = computed(() => props.interactive)
const useFloatingTooltip = computed(
  () =>
    typeof window !== 'undefined' &&
    Boolean((window as FloatingTooltipWindow).__FRKB_MINI_PLAYER_FLOATING_TOOLTIP__) &&
    !props.interactive &&
    !slots.default
)
let anchorObserver: IntersectionObserver | undefined
let keyboardHint = false
let activeFloatingId = 0

function hideFloatingTooltip() {
  if (!activeFloatingId) return
  const id = activeFloatingId
  activeFloatingId = 0
  window.electron?.ipcRenderer?.send(MINI_PLAYER_CHANNELS.hideTooltip, { id })
}

function syncFloatingTooltip() {
  if (!useFloatingTooltip.value || !visible.value) return
  const anchor = props.dom
  if (!anchor || !isOverlayAnchorVisible(anchor) || (!props.title && !props.shortcut)) {
    hideImmediately()
    return
  }
  const rect = anchor.getBoundingClientRect()
  const id = activeFloatingId || ++nextFloatingTooltipId
  activeFloatingId = id
  const payload: MiniPlayerTooltipPayload = {
    id,
    title: props.title,
    shortcut: props.shortcut,
    secondaryShortcut: props.secondaryShortcut && { ...props.secondaryShortcut },
    maxWidth: props.maxWidth,
    anchor: {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.max(1, Math.round(rect.width)),
      height: Math.max(1, Math.round(rect.height))
    }
  }
  void window.electron?.ipcRenderer?.invoke(MINI_PLAYER_CHANNELS.showTooltip, payload)
}

function clearTimers() {
  if (hoverTimer.value) {
    clearTimeout(hoverTimer.value)
    hoverTimer.value = null
  }
  if (hideTimer.value) {
    clearTimeout(hideTimer.value)
    hideTimer.value = null
  }
}

function isAnchorOverflow(anchor: HTMLElement) {
  return anchor.scrollWidth > anchor.clientWidth || anchor.scrollHeight > anchor.clientHeight
}

function isAnchorDisabled(anchor: HTMLElement) {
  if ('disabled' in anchor && Boolean((anchor as HTMLInputElement).disabled)) return true
  return anchor.getAttribute('aria-disabled') === 'true'
}

function queueShowForAnchor(anchor: HTMLElement | null, immediate = false) {
  if (!anchor) return
  if (props.skipWhenDisabled && isAnchorDisabled(anchor)) return
  if (hideTimer.value) {
    clearTimeout(hideTimer.value)
    hideTimer.value = null
  }
  if (hoverTimer.value) {
    clearTimeout(hoverTimer.value)
    hoverTimer.value = null
  }
  const showNow = async () => {
    if (props.dom !== anchor || !isOverlayAnchorVisible(anchor)) return
    if (!slots.default && !props.title && !props.shortcut) return
    if (props.skipWhenDisabled && isAnchorDisabled(anchor)) return
    if (!immediate && props.onlyWhenOverflow && !isAnchorOverflow(anchor)) return
    visible.value = true
    await nextTick()
    updatePosition()
  }
  if (visible.value) {
    if (immediate) updatePosition()
    return
  }
  if (immediate || props.showDelay <= 0) {
    void showNow()
    return
  }
  hoverTimer.value = setTimeout(() => {
    hoverTimer.value = null
    void showNow()
  }, props.showDelay)
}

function onAnchorMouseEnter(e: MouseEvent) {
  // 记录进入时的鼠标坐标，避免延时期间位置偏差
  mouseX.value = e.clientX
  mouseY.value = e.clientY
  queueShowForAnchor(props.dom)
}

function onAnchorMouseLeave(e: MouseEvent) {
  if (keyboardHint || props.forceVisible) return
  if (hoverTimer.value) {
    clearTimeout(hoverTimer.value)
    hoverTimer.value = null
  }
  if (hideTimer.value) {
    clearTimeout(hideTimer.value)
    hideTimer.value = null
  }
  const rt = (e && (e.relatedTarget as Node | null)) || null
  // 若移入的是气泡本身或其子元素，则不触发隐藏
  if (rt && bubbleEl.value && bubbleEl.value.contains(rt)) {
    return
  }
  queueHide()
}

function onAnchorMouseMove(e: MouseEvent) {
  // 总是记录最新鼠标位置
  mouseX.value = e.clientX
  mouseY.value = e.clientY
  if (props.showWhenMouseIdle && !keyboardHint) {
    if (visible.value) {
      visible.value = false
    }
    queueShowForAnchor(props.dom)
    return
  }
  // 仅在需要跟随且已显示时才实时更新
  if (props.followMouse && visible.value) updatePosition()
}

function onAnchorFocusIn(event: FocusEvent) {
  if (!props.showOnFocus || props.interactive || !(event.target instanceof HTMLElement)) return
  if (!event.target.matches(':focus-visible')) return
  keyboardHint = true
  queueShowForAnchor(props.dom)
}

function onAnchorFocusOut(event: FocusEvent) {
  if (!keyboardHint || isInside(event.relatedTarget, props.dom)) return
  keyboardHint = false
  if (!props.dom?.matches(':hover')) hideImmediately()
}

function onAnchorKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
  if (keyboardHint && (visible.value || hoverTimer.value)) {
    event.preventDefault()
    event.stopPropagation()
  }
  hideImmediately()
}

function onBubbleMouseEnter() {
  if (hideTimer.value) {
    clearTimeout(hideTimer.value)
    hideTimer.value = null
  }
}

function hideImmediately() {
  clearTimers()
  keyboardHint = false
  visible.value = false
  hideFloatingTooltip()
}

function showAtAnchor() {
  mouseX.value = null
  mouseY.value = null
  queueShowForAnchor(props.dom)
}

defineExpose({ show: showAtAnchor, hide: hideImmediately })

function queueHide() {
  if (hideTimer.value) clearTimeout(hideTimer.value)
  hideTimer.value = setTimeout(hideImmediately, props.hideDelay)
}

const isInside = (target: EventTarget | null, element: HTMLElement | null) =>
  target instanceof Node && !!element?.contains(target)

function onWindowPointerMove(event: PointerEvent) {
  if (!visible.value || props.forceVisible) return
  // 锚点被重建或窗口边界切换时，浏览器不一定会补发 mouseleave。
  // 用下一次指针事件校正状态，避免气泡脱离锚点后永久残留。
  if (keyboardHint || props.dom?.matches(':hover') || isInside(event.target, bubbleEl.value)) return
  if (effectiveInteractive.value) {
    if (!hideTimer.value) queueHide()
    return
  }
  hideImmediately()
}

function onWindowBlur() {
  hideImmediately()
}

function onDocumentVisibilityChange() {
  if (document.visibilityState !== 'visible') hideImmediately()
}

function onWindowPointerDown(event: PointerEvent) {
  if (props.forceVisible || isInside(event.target, bubbleEl.value)) {
    return
  }
  hideImmediately()
}

function onBubbleMouseLeave() {
  queueHide()
}

function getBoundaryRect(): DOMRect {
  const left = OVERLAY_GAP
  const top = OVERLAY_GAP
  const right = window.innerWidth - OVERLAY_GAP
  const bottom = window.innerHeight - OVERLAY_GAP
  if (props.boundary === 'element' && props.boundaryEl) {
    const rect = props.boundaryEl.getBoundingClientRect()
    const x = Math.max(rect.left, left)
    const y = Math.max(rect.top, top)
    return new DOMRect(
      x,
      y,
      Math.max(0, Math.min(rect.right, right) - x),
      Math.max(0, Math.min(rect.bottom, bottom) - y)
    )
  }
  return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top))
}

function getAnchorBasePoint() {
  const boundary = getBoundaryRect()
  if (
    !keyboardHint &&
    (props.followMouse || props.showWhenMouseIdle) &&
    mouseX.value !== null &&
    mouseY.value !== null
  ) {
    return { x: mouseX.value, y: mouseY.value, boundary }
  }
  if (props.dom) {
    const rect = props.dom.getBoundingClientRect()
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height / 2
    return { x, y, boundary }
  }
  return { x: boundary.left + boundary.width / 2, y: boundary.top + boundary.height / 2, boundary }
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n))
}

function updatePosition() {
  if (!visible.value) return
  if (useFloatingTooltip.value) {
    syncFloatingTooltip()
    return
  }
  const el = bubbleEl.value
  if (!el) return
  if (!props.dom || !isOverlayAnchorVisible(props.dom)) {
    hideImmediately()
    return
  }
  const { x, y, boundary } = getAnchorBasePoint()
  if (!boundary.width || !boundary.height) {
    hideImmediately()
    return
  }
  el.style.maxWidth = `${Math.min(props.maxWidth, boundary.width)}px`
  el.style.maxHeight = `${boundary.height}px`
  // 先确保元素渲染后再量尺寸
  const w = el.offsetWidth
  const h = el.offsetHeight
  const leftSpace = x - boundary.left
  const rightSpace = boundary.right - x
  const topSpace = y - boundary.top
  const bottomSpace = boundary.bottom - y

  const verticalOrder = bottomSpace >= topSpace ? ['bottom', 'top'] : ['top', 'bottom']
  const horizontalOrder = rightSpace >= leftSpace ? ['right', 'left'] : ['left', 'right']

  type V = 'top' | 'bottom'
  type H = 'left' | 'right'
  const candidates: Array<{ v: V; h: H }> = []
  for (const v of verticalOrder as V[]) {
    for (const hDir of horizontalOrder as H[]) {
      candidates.push({ v, h: hDir })
    }
  }

  let finalTop = 0
  let finalLeft = 0
  let placed = false
  // 必须离开指针一定距离：贴在光标上时，即便暂时可穿透，后续若被设为可交互也会吞掉拖拽。
  const effectiveOffset = Math.max(8, Number(props.offset) || 0)

  for (const c of candidates) {
    const t = c.v === 'bottom' ? y + effectiveOffset : y - h - effectiveOffset
    const l = c.h === 'right' ? x + effectiveOffset : x - w - effectiveOffset
    const fits =
      t >= boundary.top && l >= boundary.left && t + h <= boundary.bottom && l + w <= boundary.right
    if (fits) {
      finalTop = t
      finalLeft = l
      placed = true
      break
    }
  }

  if (!placed) {
    // 若都不完全适配，则对当前优先方向进行 clamp
    const v = verticalOrder[0] as V
    const hDir = horizontalOrder[0] as H
    const t = v === 'bottom' ? y + effectiveOffset : y - h - effectiveOffset
    const l = hDir === 'right' ? x + effectiveOffset : x - w - effectiveOffset
    finalTop = clamp(t, boundary.top, boundary.bottom - h)
    finalLeft = clamp(l, boundary.left, boundary.right - w)
  }

  topPx.value = Math.round(finalTop)
  leftPx.value = Math.round(finalLeft)
}

function addAnchorListeners(anchor: HTMLElement | null) {
  if (!anchor) return
  anchor.addEventListener('mouseenter', onAnchorMouseEnter)
  anchor.addEventListener('mouseleave', onAnchorMouseLeave)
  anchor.addEventListener('mousemove', onAnchorMouseMove)
  anchor.addEventListener('focusin', onAnchorFocusIn)
  anchor.addEventListener('focusout', onAnchorFocusOut)
  anchor.addEventListener('keydown', onAnchorKeydown)
  // 条件渲染下，气泡组件挂载时锚点可能已经处于 hover 中，这里补一次显示调度。
  if (anchor.matches(':hover')) {
    mouseX.value = null
    mouseY.value = null
    queueShowForAnchor(anchor)
  }
}

function removeAnchorListeners(anchor: HTMLElement | null) {
  if (!anchor) return
  anchor.removeEventListener('mouseenter', onAnchorMouseEnter)
  anchor.removeEventListener('mouseleave', onAnchorMouseLeave)
  anchor.removeEventListener('mousemove', onAnchorMouseMove)
  anchor.removeEventListener('focusin', onAnchorFocusIn)
  anchor.removeEventListener('focusout', onAnchorFocusOut)
  anchor.removeEventListener('keydown', onAnchorKeydown)
}

watch(
  () => props.dom,
  (newEl, oldEl) => {
    if (newEl !== oldEl) hideImmediately()
    removeAnchorListeners(oldEl as HTMLElement | null)
    addAnchorListeners(newEl as HTMLElement | null)
  },
  { immediate: true }
)

const bindDragHideListeners = () => {
  window.addEventListener('scroll', updatePosition, true)
  window.addEventListener('resize', updatePosition, resizeListenerOptions)
  window.addEventListener('dragstart', hideImmediately, true)
  window.addEventListener('pointerdown', onWindowPointerDown, true)
  window.addEventListener('pointermove', onWindowPointerMove, true)
  window.addEventListener('keydown', onAnchorKeydown, true)
  window.addEventListener('blur', onWindowBlur)
  document.addEventListener('visibilitychange', onDocumentVisibilityChange)
}

const unbindDragHideListeners = () => {
  window.removeEventListener('scroll', updatePosition, true)
  window.removeEventListener('resize', updatePosition)
  window.removeEventListener('dragstart', hideImmediately, true)
  window.removeEventListener('pointerdown', onWindowPointerDown, true)
  window.removeEventListener('pointermove', onWindowPointerMove, true)
  window.removeEventListener('keydown', onAnchorKeydown, true)
  window.removeEventListener('blur', onWindowBlur)
  document.removeEventListener('visibilitychange', onDocumentVisibilityChange)
}

watch(
  () => props.forceVisible,
  (forced) => {
    if (forced) {
      mouseX.value = null
      mouseY.value = null
      queueShowForAnchor(props.dom, true)
      return
    }
    if (!keyboardHint && !props.dom?.matches(':hover')) {
      hideImmediately()
    }
  },
  { immediate: true }
)

watch(
  () => [props.title, props.shortcut, props.secondaryShortcut, props.maxWidth] as const,
  () => {
    if (!visible.value) return
    if (!slots.default && !props.title && !props.shortcut) {
      hideImmediately()
      return
    }
    void nextTick().then(() => updatePosition())
  }
)

watch(visible, (isVisible) => {
  if (!isVisible) {
    hideFloatingTooltip()
    anchorObserver?.disconnect()
    anchorObserver = undefined
    unbindDragHideListeners()
    return
  }
  bindDragHideListeners()
  if (!props.dom) return
  const current = new IntersectionObserver(([entry]) => {
    if (anchorObserver !== current || !entry) return
    if (!entry.isIntersecting || !entry.intersectionRect.width || !entry.intersectionRect.height) {
      hideImmediately()
    }
  })
  anchorObserver = current
  current.observe(props.dom)
})

onUnmounted(() => {
  hideFloatingTooltip()
  anchorObserver?.disconnect()
  unbindDragHideListeners()
  removeAnchorListeners(props.dom)
  clearTimers()
})
</script>

<template>
  <teleport v-if="!useFloatingTooltip" :to="dom?.closest('dialog') ?? 'body'">
    <transition name="fade">
      <div
        v-if="visible"
        ref="bubbleEl"
        class="frkb-bubble"
        :class="{ 'frkb-bubble--interactive': effectiveInteractive }"
        :role="effectiveInteractive ? undefined : 'tooltip'"
        :draggable="false"
        :style="{
          top: topPx + 'px',
          left: leftPx + 'px',
          zIndex: zIndex,
          pointerEvents: effectiveInteractive ? 'auto' : 'none',
          userSelect: effectiveInteractive ? 'text' : 'none'
        }"
        @mouseenter="onBubbleMouseEnter"
        @mouseleave="onBubbleMouseLeave"
      >
        <slot>
          <BubbleShortcutRows
            v-if="secondaryShortcut"
            :title="title"
            :shortcut="shortcut"
            :secondary="secondaryShortcut"
          />
          <div v-else class="frkb-bubble-row">
            <span>{{ title }}</span>
            <div v-if="shortcut" class="frkb-bubble-shortcut">
              <img :src="shortcutIcon" :draggable="false" alt="" />
              <span>{{ shortcut }}</span>
            </div>
          </div>
        </slot>
      </div>
    </transition>
  </teleport>
</template>

<style scoped lang="scss">
.frkb-bubble {
  position: fixed;
  box-sizing: border-box;
  background-color: var(--bg-elev);
  color: var(--text);
  border: 1px solid var(--border-strong, var(--border));
  border-radius: 4px;
  padding: 5px 9px;
  font-size: 12px;
  line-height: 1.4;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.36);
  pointer-events: none;
  user-select: none;
  -webkit-user-drag: none;
}

.frkb-bubble--interactive {
  overflow: auto;
}

.frkb-bubble:not(.frkb-bubble--interactive) {
  overflow: hidden;
}

.frkb-bubble-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.frkb-bubble-row > span {
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.frkb-bubble-shortcut {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  img {
    width: 16px;
    height: 16px;
  }
}
</style>
