<script setup lang="ts">
import { computed, getCurrentInstance, inject, useTemplateRef } from 'vue'
import { t } from '@renderer/utils/translate'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { SETTINGS_BY_ID, SETTINGS_PAGE_BY_ID, type SettingId } from './settingsCatalog'
import { settingDialogContextKey, type SettingDialogContext } from './context'

const props = defineProps<{
  settingIds: SettingId[]
  columns?: 1 | 2
}>()

const emit = defineEmits<{
  arrowUpTop: []
}>()

const ctx = inject<SettingDialogContext>(settingDialogContextKey)
if (!ctx) throw new Error('settingDialogContext is missing')

const instance = getCurrentInstance()
const listEl = useTemplateRef<HTMLElement>('listEl')

const items = computed(() =>
  props.settingIds
    .map((id) => {
      const meta = SETTINGS_BY_ID[id]
      if (!meta) return null
      const page = SETTINGS_PAGE_BY_ID[meta.page]
      return {
        id,
        label: t(meta.labelKey),
        pageLabel: t(meta.groupLabelKey || page.labelKey)
      }
    })
    .filter((item): item is { id: SettingId; label: string; pageLabel: string } => item !== null)
)

const resolveColumnCount = (buttons: HTMLButtonElement[]) => {
  if (props.columns !== 2 || buttons.length < 2) return 1
  const firstTop = buttons[0].offsetTop
  let count = 1
  for (let i = 1; i < buttons.length && count < 2; i += 1) {
    if (buttons[i].offsetTop === firstTop && buttons[i].offsetLeft > buttons[0].offsetLeft) {
      count += 1
    } else {
      break
    }
  }
  return count
}

const handleItemKeydown = (event: KeyboardEvent, index: number) => {
  if (
    event.isComposing ||
    event.keyCode === 229 ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  ) {
    return
  }
  const buttons = listEl.value
    ? Array.from(listEl.value.querySelectorAll<HTMLButtonElement>('.settings-jump-item'))
    : []
  if (!buttons.length) return
  const cols = resolveColumnCount(buttons)
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    const next = Math.min(buttons.length - 1, index + cols)
    buttons[next]?.focus()
    return
  }
  if (event.key === 'ArrowUp') {
    if (index < cols) {
      if (typeof instance?.vnode.props?.onArrowUpTop === 'function') {
        event.preventDefault()
        emit('arrowUpTop')
      }
      return
    }
    event.preventDefault()
    buttons[index - cols]?.focus()
    return
  }
  if (cols > 1 && event.key === 'ArrowRight') {
    event.preventDefault()
    buttons[Math.min(buttons.length - 1, index + 1)]?.focus()
    return
  }
  if (cols > 1 && event.key === 'ArrowLeft') {
    event.preventDefault()
    buttons[Math.max(0, index - 1)]?.focus()
    return
  }
  if (event.key === 'Home') {
    event.preventDefault()
    buttons[0]?.focus()
    return
  }
  if (event.key === 'End') {
    event.preventDefault()
    buttons[buttons.length - 1]?.focus()
  }
}
</script>

<template>
  <div
    ref="listEl"
    class="settings-jump-list"
    :class="{ 'settings-jump-list--two-columns': columns === 2 }"
  >
    <button
      v-for="(item, index) in items"
      :key="item.id"
      type="button"
      class="settings-jump-item"
      @click="ctx.navigateToSetting(item.id)"
      @keydown="handleItemKeydown($event, index)"
    >
      <bubbleBoxTrigger
        tag="span"
        class="settings-jump-item__label"
        :title="item.label"
        :only-when-overflow="true"
      >
        {{ item.label }}
      </bubbleBoxTrigger>
      <span class="settings-jump-item__meta">{{ item.pageLabel }}</span>
      <span class="settings-jump-item__arrow" aria-hidden="true">›</span>
    </button>
  </div>
</template>
