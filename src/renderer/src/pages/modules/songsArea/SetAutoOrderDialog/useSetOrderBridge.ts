import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import type { SetAutoOrderResult } from '@shared/setAutoOrder'
import { replaceSetBridgeTrack, type SetBridgeOptions } from '@shared/setAutoOrderBridge'
import { t } from '@renderer/utils/translate'

export function useSetOrderBridge(selectedIds: Ref<string[]>, notice: Ref<string>) {
  const bridgeOpen = ref(false)
  const source = ref<SetBridgeOptions['source']>('set')
  const limit = ref<SetBridgeOptions['limit']>(2)
  const preserve = ref(true)
  const bridge = shallowRef<Extract<SetAutoOrderResult, { status: 'bridged' }>>()
  const bridgeOrder = shallowRef<string[]>()
  const bridgeSlots = computed(() => {
    const slots = new Map<string, string[]>()
    const plan = bridge.value?.plan
    const order = bridgeOrder.value
    if (!plan || !order) return slots
    const positions = new Map(plan.orderedIds.map((id, i) => [id, i]))
    for (const slot of plan.slots) {
      const choices = [slot.id, ...slot.alternatives]
      const index = positions.get(slot.id)
      if (index !== undefined) slots.set(order[index], choices)
    }
    return slots
  })
  function resetBridgeResult() {
    bridge.value = undefined
    bridgeOrder.value = undefined
    notice.value = ''
  }
  function resetBridge() {
    bridgeOpen.value = false
    resetBridgeResult()
  }
  function openBridge() {
    notice.value = ''
    bridgeOpen.value = true
  }
  watch([source, limit, preserve], resetBridgeResult)
  const addedCount = computed(() => (source.value === 'curated' ? bridgeSlots.value.size : 0))
  const bridgeNotice = computed(() => {
    const plan = bridge.value?.plan
    if (!plan)
      return t(
        selectedIds.value.length === 1
          ? 'playlist.setBridge.singleHint'
          : `playlist.setBridge.${source.value}Hint`
      )
    if (plan.issue) return t(`playlist.setBridge.${plan.issue}`)
    const count = plan.slots.length
    const summary = count
      ? t(addedCount.value ? 'playlist.setBridge.adding' : 'playlist.setBridge.moving', { count })
      : ''
    if (plan.unresolved)
      return [summary, t('playlist.setBridge.unresolved', { count: plan.unresolved })]
        .filter(Boolean)
        .join(' · ')
    return summary || t('playlist.setBridge.direct')
  })
  function replaceBridge(id: string) {
    const choices = bridgeSlots.value.get(id)
    if (!choices?.length || !bridgeOrder.value) return
    const next = choices[(choices.indexOf(id) + 1) % choices.length]
    bridgeOrder.value = replaceSetBridgeTrack(bridgeOrder.value, id, next, choices[0])
  }

  return {
    bridgeOpen,
    source,
    limit,
    preserve,
    bridge,
    bridgeOrder,
    bridgeSlots,
    addedCount,
    bridgeNotice,
    resetBridgeResult,
    resetBridge,
    openBridge,
    replaceBridge
  }
}
