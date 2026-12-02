import { onScopeDispose, ref } from 'vue'

const endEvents = ['mouseup', 'dragend', 'drop', 'blur'] as const

export function useSongsAreaDragHint(onEnd?: () => void) {
  const dragHintVisible = ref(false)

  const hideDragHint = () => {
    if (!dragHintVisible.value) return
    dragHintVisible.value = false
    for (const event of endEvents) window.removeEventListener(event, hideDragHint)
    onEnd?.()
  }

  const showDragHint = () => {
    if (dragHintVisible.value) return
    dragHintVisible.value = true
    for (const event of endEvents) window.addEventListener(event, hideDragHint)
  }

  onScopeDispose(hideDragHint)
  return { dragHintVisible, showDragHint, hideDragHint }
}
