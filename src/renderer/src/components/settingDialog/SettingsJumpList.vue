<script setup lang="ts">
import { computed, inject, useTemplateRef } from 'vue'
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

const handleItemKeydown = (event: KeyboardEvent, index: number) => {
  if (event.isComposing || event.keyCode === 229) return
  const buttons = listEl.value
    ? Array.from(listEl.value.querySelectorAll<HTMLButtonElement>('.settings-jump-item'))
    : []
  if (!buttons.length) return
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    const next = Math.min(buttons.length - 1, index + 1)
    buttons[next]?.focus()
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    if (index <= 0) {
      emit('arrowUpTop')
      return
    }
    buttons[index - 1]?.focus()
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
