<script setup lang="ts">
import showMenu from '../rightClickMenu'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
import type { IMenu } from 'src/types/globals'

const props = defineProps<{ name: string; locate?: boolean; ignore?: boolean; remove?: boolean }>()
const emit = defineEmits<{ edit: []; locate: []; ignore: []; remove: [] }>()
async function openMenu(event: MouseEvent) {
  const anchor = event.currentTarget as HTMLButtonElement
  const rect = anchor.getBoundingClientRect()
  const actions: (IMenu & { run: () => void })[] = [
    ...(props.locate
      ? [{ menuName: 'collectionHealth.locate' as const, run: () => emit('locate') }]
      : []),
    { menuName: 'collectionHealth.edit', run: () => emit('edit') },
    ...(props.ignore
      ? [{ menuName: 'collectionHealth.ignore' as const, run: () => emit('ignore') }]
      : []),
    ...(props.remove
      ? [{ menuName: 'collectionHealth.removeTrack' as const, run: () => emit('remove') }]
      : [])
  ]
  const selected = await showMenu({
    menuArr: [actions],
    clickEvent: new MouseEvent('click', { clientX: rect.left, clientY: rect.bottom })
  })
  if (!anchor.isConnected) return
  anchor.focus({ preventScroll: true })
  if (selected !== 'cancel') actions.find((action) => action.menuName === selected.menuName)?.run()
}
</script>
<template>
  <BubbleBoxTrigger tag="span" :title="t('collectionHealth.more', { name })"
    ><button
      type="button"
      class="more"
      aria-haspopup="menu"
      :aria-label="t('collectionHealth.more', { name })"
      @click.stop="openMenu"
    >
      •••
    </button></BubbleBoxTrigger
  >
</template>
<style scoped>
.more {
  display: inline-grid;
  place-items: center;
  min-width: 30px;
  height: 26px;
  appearance: none;
  font: inherit;
  font-size: 11px;
  letter-spacing: 1px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
.more:hover,
.more:focus-visible {
  background: var(--hover);
  color: var(--text);
}
</style>
