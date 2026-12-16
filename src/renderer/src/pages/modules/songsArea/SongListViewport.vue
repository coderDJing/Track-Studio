<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'

const props = withDefaults(
  defineProps<{
    horizontalOverflow?: 'scroll' | 'hidden'
    keyboardScrollable?: boolean
    regionLabel?: string
  }>(),
  {
    horizontalOverflow: 'scroll',
    keyboardScrollable: false,
    regionLabel: ''
  }
)
const scroller = ref<InstanceType<typeof OverlayScrollbarsComponent>>()
const emit = defineEmits<{ (event: 'viewport', element: HTMLElement): void }>()
let viewportEl: HTMLElement | null = null
let resizeObserver: ResizeObserver | null = null

const syncViewportAccessibility = () => {
  if (!viewportEl) return
  if (!props.keyboardScrollable) {
    viewportEl.removeAttribute('tabindex')
    viewportEl.removeAttribute('role')
    viewportEl.removeAttribute('aria-label')
    return
  }
  const scrollable =
    viewportEl.scrollHeight > viewportEl.clientHeight + 1 ||
    viewportEl.scrollWidth > viewportEl.clientWidth + 1
  viewportEl.tabIndex = scrollable ? 0 : -1
  if (props.regionLabel) {
    viewportEl.setAttribute('role', 'region')
    viewportEl.setAttribute('aria-label', props.regionLabel)
  } else {
    viewportEl.removeAttribute('role')
    viewportEl.removeAttribute('aria-label')
  }
}

const bindResizeObserver = (viewport: HTMLElement) => {
  resizeObserver?.disconnect()
  resizeObserver = null
  if (!props.keyboardScrollable || typeof ResizeObserver === 'undefined') return
  resizeObserver = new ResizeObserver(syncViewportAccessibility)
  resizeObserver.observe(viewport)
  if (viewport.firstElementChild instanceof HTMLElement) {
    resizeObserver.observe(viewport.firstElementChild)
  }
}

const emitViewport = () => {
  const viewport = scroller.value?.osInstance()?.elements().viewport
  if (!viewport) return
  viewportEl = viewport
  bindResizeObserver(viewport)
  syncViewportAccessibility()
  emit('viewport', viewport)
}

watch(
  () => [props.keyboardScrollable, props.regionLabel],
  () => {
    if (viewportEl) bindResizeObserver(viewportEl)
    syncViewportAccessibility()
  }
)
onMounted(emitViewport)
onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  viewportEl = null
})
defineExpose({ osInstance: () => scroller.value?.osInstance() })
</script>
<template>
  <OverlayScrollbarsComponent
    ref="scroller"
    :options="{
      scrollbars: { autoHide: 'leave', autoHideDelay: 50, clickScroll: true },
      overflow: { x: props.horizontalOverflow, y: 'scroll' }
    }"
    element="div"
    class="song-list-viewport"
    style="height: 100%; width: 100%; position: relative"
    @os-initialized="emitViewport"
    @os-updated="syncViewportAccessibility"
  >
    <slot />
  </OverlayScrollbarsComponent>
</template>
<style scoped>
.song-list-viewport :deep([data-overlayscrollbars-viewport]:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
</style>
