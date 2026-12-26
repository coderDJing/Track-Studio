<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue'
import type { UsbCleanupPlan } from '@shared/pioneerUsbCleanup'
import { useFixedVirtualList } from '@renderer/components/customFileSelector/useFixedVirtualList'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { formatSpace, tr, type summarize } from './usbCleanupRows'

const props = defineProps<{ plan: UsbCleanupPlan; summary: ReturnType<typeof summarize> }>()
const breakdown = computed(() =>
  props.summary.groups
    .filter((group) => group.selected)
    .map((group) => tr('category.' + group.kind) + ' × ' + group.selected)
    .join(' · ')
)
const paths = computed(() => props.plan.paths)
const viewport = useTemplateRef<HTMLElement>('viewport')
const { totalHeight, visibleEntries, offsetTop, attachViewport } = useFixedVirtualList(paths, {
  rowHeight: 26
})
watch(viewport, attachViewport, { flush: 'post' })
</script>
<template>
  <section class="review">
    <div class="review-copy">
      <strong>{{ tr('warning') }}</strong>
      <p>{{ breakdown }}</p>
      <p v-if="plan.historyEntries" class="history">
        {{ tr('historyWarning', { count: plan.historyEntries }) }}
      </p>
      <p>
        {{ tr('plan', { count: plan.files, size: formatSpace(plan.bytes) }) }}
        <span v-if="plan.localBytes">
          · {{ tr('local', { size: formatSpace(plan.localBytes) }) }}</span
        >
      </p>
    </div>
    <div ref="viewport" tabindex="0" class="paths" :aria-label="tr('paths')">
      <div :style="{ height: totalHeight + 'px' }">
        <div :style="{ transform: 'translateY(' + offsetTop + 'px)' }">
          <BubbleBoxTrigger
            v-for="{ item, index } in visibleEntries"
            :key="index"
            class="path"
            :title="item"
            :max-width="720"
            :only-when-overflow="true"
            >{{ item }}</BubbleBoxTrigger
          >
        </div>
      </div>
    </div>
  </section>
</template>
<style scoped lang="scss">
.review {
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 12px 16px;
}
.review-copy {
  overflow: auto;
  max-height: 52%;
  flex-shrink: 0;
  line-height: 1.5;
  p {
    margin: 6px 0;
  }
  strong,
  .history {
    color: var(--danger-text);
  }
  strong {
    font-size: 14px;
  }
}
.paths {
  flex: 1;
  min-height: 0;
  overflow: auto;
  border: 1px solid var(--border);
  background-color: var(--bg-elev);
  user-select: text;
  &:focus-visible {
    outline: 1px solid var(--accent);
  }
}
.path {
  height: 26px;
  line-height: 26px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  padding: 0 8px;
  &:hover {
    background: var(--hover);
  }
}
</style>
