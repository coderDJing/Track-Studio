import { onMounted, onUnmounted, ref } from 'vue'

const DIALOG_TRANSITION_DURATION = 240

export function useDialogTransition(duration = DIALOG_TRANSITION_DURATION, autoShow = true) {
  const dialogVisible = ref(false)
  const closing = ref(false)
  let openFrame: number | null = null
  let closeTimer: number | null = null
  let unmounted = false

  const show = () => {
    if (unmounted) return
    closing.value = false
    if (openFrame !== null) {
      window.cancelAnimationFrame(openFrame)
    }
    openFrame = window.requestAnimationFrame(() => {
      openFrame = null
      if (unmounted) return
      dialogVisible.value = true
    })
  }

  // 注意：关闭动画进行中再次调用时，新的 afterClose 回调会被静默丢弃。
  // 这是故意的设计：快速连续触发关闭是异常操作，丢弃回调比执行多次更安全。
  const closeWithAnimation = (afterClose: () => void) => {
    if (unmounted || closeTimer !== null) return
    closing.value = true
    if (openFrame !== null) {
      window.cancelAnimationFrame(openFrame)
      openFrame = null
    }
    dialogVisible.value = false
    closeTimer = window.setTimeout(() => {
      closeTimer = null
      if (unmounted) return
      afterClose()
    }, duration)
  }

  onMounted(() => {
    if (autoShow) {
      show()
    }
  })

  onUnmounted(() => {
    unmounted = true
    closing.value = false
    if (openFrame !== null) {
      window.cancelAnimationFrame(openFrame)
      openFrame = null
    }
    if (closeTimer !== null) {
      window.clearTimeout(closeTimer)
      closeTimer = null
    }
  })

  return {
    dialogVisible,
    closing,
    closeWithAnimation,
    show
  }
}
