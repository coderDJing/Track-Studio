<script setup lang="ts">
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import { t } from '@renderer/utils/translate'
import type { SetBridgeOptions } from '@shared/setAutoOrderBridge'

defineProps<{ count: number; disabled: boolean }>()
const source = defineModel<SetBridgeOptions['source']>('source', { required: true })
const limit = defineModel<SetBridgeOptions['limit']>('limit', { required: true })
const preserve = defineModel<boolean>('preserve', { required: true })
const emit = defineEmits<{ search: []; back: [] }>()
const sources = ['set', 'curated'] as const
const limits = [1, 2, 3] as const
</script>

<template>
  <div class="bridge-controls" role="group" :aria-label="t('playlist.setBridge.title')">
    <strong>{{ t('playlist.setBridge.count', { count }) }}</strong>
    <div class="choices" role="group" :aria-label="t('playlist.setBridge.source')">
      <bubbleBoxTrigger
        v-for="item in sources"
        :key="item"
        tag="button"
        type="button"
        wrapper-tag="span"
        :disabled="disabled"
        :title="t(`playlist.setBridge.${item}Hint`)"
        :aria-pressed="source === item"
        @click="source = item"
      >
        {{ t(`playlist.setBridge.${item}`) }}
      </bubbleBoxTrigger>
    </div>
    <template v-if="count > 1">
      <div class="limit">
        {{ t('playlist.setBridge.limit') }}
        <div class="choices" role="group" :aria-label="t('playlist.setBridge.limit')">
          <button
            v-for="n in limits"
            :key="n"
            type="button"
            :disabled="disabled"
            :aria-pressed="limit === n"
            @click="limit = n"
          >
            {{ n }}
          </button>
        </div>
      </div>
      <bubbleBoxTrigger :title="t('playlist.setBridge.preserveHint')" tag="div">
        <singleCheckbox v-model="preserve" size="compact" :disabled="disabled">
          {{ t('playlist.setBridge.preserve') }}
        </singleCheckbox>
      </bubbleBoxTrigger>
    </template>
    <button
      type="button"
      class="button button--compact search"
      :disabled="disabled"
      @click="emit('search')"
    >
      {{ t('playlist.setBridge.search') }}
    </button>
    <button type="button" class="button button--compact" :disabled="disabled" @click="emit('back')">
      {{ t('playlist.setBridge.back') }}
    </button>
  </div>
</template>

<style scoped lang="scss">
.bridge-controls,
.limit,
.choices {
  display: flex;
  align-items: center;
  white-space: nowrap;
  gap: 8px;
  font-size: 12px;
}

.bridge-controls {
  flex-wrap: wrap;
  gap: 6px 12px;
}

.search {
  margin-inline-start: auto;
}

.choices {
  gap: 2px;
  padding: 2px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 6px;

  :deep(button) {
    min-width: 24px;
    padding: 0 7px;
    line-height: 22px;
    font-size: inherit;
    border: 1px solid transparent;
    border-radius: 4px;
    color: var(--text-weak);
    background: transparent;
    cursor: pointer;
  }

  :deep(button:enabled:hover) {
    background: var(--hover);
    color: var(--text);
  }

  :deep(button[aria-pressed='true']) {
    color: var(--text);
    font-weight: 600;
    border-color: color-mix(in srgb, var(--accent) 54%, var(--border));
    background: color-mix(in srgb, var(--accent) 14%, var(--bg-elev));
  }
}

.bridge-controls :deep(button:focus-visible) {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
</style>
