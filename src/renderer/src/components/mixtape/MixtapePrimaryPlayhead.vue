<script setup lang="ts">
import type { ComputedRef, CSSProperties, Ref } from 'vue'

export interface MixtapePrimaryPlayheadBridge {
  playheadVisible: Ref<boolean> | ComputedRef<boolean>
  timelinePlayheadStyle: ComputedRef<Record<string, string> | null>
  playheadSize: ComputedRef<CSSProperties>
}

defineProps<{
  bridge: MixtapePrimaryPlayheadBridge
}>()
</script>

<template>
  <div
    v-if="bridge.playheadVisible.value && bridge.timelinePlayheadStyle.value"
    class="timeline-primary-playhead"
    :style="[bridge.timelinePlayheadStyle.value, bridge.playheadSize.value]"
  ></div>
</template>
