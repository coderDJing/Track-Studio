<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue'
import type { UsbMediaRepairPreview } from '@shared/pioneerUsbCleanup'
import { useFixedVirtualList } from '@renderer/components/customFileSelector/useFixedVirtualList'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { tr } from './usbCleanupRows'

const props = defineProps<{ plan: UsbMediaRepairPreview }>()
const rows = computed(() => [
  ...props.plan.renames.map((r) => ({
    label: tr('media.rename'),
    from: r.from,
    path: r.to,
    skip: false
  })),
  ...props.plan.artwork.map((r) => ({
    label: tr('media.' + r.source),
    from: '',
    path: r.path,
    skip: false
  })),
  ...props.plan.skipped.map((r) => ({
    label: tr('media.skip'),
    from: tr('media.reason.' + r.reason),
    path: r.path,
    skip: true
  }))
])
const viewport = useTemplateRef<HTMLElement>('viewport')
const { totalHeight, visibleEntries, offsetTop, attachViewport } = useFixedVirtualList(rows, {
  rowHeight: 54
})
watch(viewport, attachViewport, { flush: 'post' })
const display = (path: string) => {
  const at = path.lastIndexOf('/')
  const name = path
    .slice(at + 1)
    .replace(/^ +/, (spaces) => tr('media.space').repeat(spaces.length))
  return name + '  ·  ' + path.slice(0, at)
}
const showSpaces = computed(() =>
  props.plan.renames.some(({ from, to }) => /\/ [^/]*$/.test(from) || /\/ [^/]*$/.test(to))
)
</script>
<template>
  <section class="media-review">
    <div class="explanation">
      <strong>{{
        tr('media.summary', {
          renamed: plan.renames.length,
          created: plan.artwork.length,
          skipped: plan.skipped.length
        })
      }}</strong>
      <p>{{ tr(plan.token ? 'media.hint' : 'media.none') }}</p>
      <p v-if="showSpaces">{{ tr('media.spaces') }}</p>
    </div>
    <div ref="viewport" class="changes" tabindex="0" :aria-label="tr('media.title')">
      <div :style="{ height: totalHeight + 'px' }">
        <div :style="{ transform: 'translateY(' + offsetTop + 'px)' }">
          <div
            v-for="{ item, index } in visibleEntries"
            :key="index"
            class="change"
            :class="{ skipped: item.skip }"
          >
            <strong>{{ item.label }}</strong>
            <div class="paths">
              <BubbleBoxTrigger
                v-if="item.from"
                class="path prior"
                :title="item.from"
                :max-width="720"
                :only-when-overflow="item.skip"
                >{{ item.skip ? item.from : display(item.from) }}</BubbleBoxTrigger
              >
              <BubbleBoxTrigger
                class="path"
                :title="item.path"
                :max-width="720"
                :only-when-overflow="!item.from || item.skip"
                >{{
                  item.from && !item.skip ? '→ ' + display(item.path) : item.path
                }}</BubbleBoxTrigger
              >
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
<style scoped lang="scss">
.media-review {
  display: flex;
  flex-direction: column;
  color: var(--text);
}
.explanation {
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-elev);
  line-height: 1.55;
  strong {
    color: var(--text-bright);
  }
  p {
    margin: 3px 0 0;
  }
}
.changes {
  flex: 1;
  min-height: 0;
  overflow: auto;
  &:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -2px;
  }
}
.change {
  display: grid;
  grid-template-columns: minmax(100px, 18%) minmax(0, 1fr);
  align-items: center;
  padding: 0 16px;
  gap: 12px;
  box-sizing: border-box;
  height: 54px;
  border-bottom: 1px solid var(--border);
  &:hover {
    background: var(--hover);
  }
  &.skipped strong {
    color: var(--text-secondary);
  }
}
.paths {
  min-width: 0;
}
.path {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: pre;
  line-height: 20px;
  &.prior {
    color: var(--text-secondary);
  }
}
</style>
