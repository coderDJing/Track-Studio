<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { t } from '@renderer/utils/translate'
import type { SetCueRow } from '@shared/setCueSelection'

const props = defineProps<{ rows: SetCueRow[]; total: number }>()
const emit = defineEmits<{ finish: [selection: Set<number> | null] }>()
const shell = useTemplateRef<HTMLElement>('shell')
const batch = computed(() => props.total > 1)
const all = () => new Set(props.rows.map((row) => row.index))
const selected = ref(all())
const allChecked = computed(() => selected.value.size === props.rows.length)
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const finish = (choice: Set<number> | null) => closeWithAnimation(() => emit('finish', choice))
const cancel = () => finish(null)
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, cancel)
useConfirmDialogPresence()
</script>

<template>
  <div class="dialog cue-dialog" :class="{ 'dialog-visible': dialogVisible }">
    <section
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner cue-picker"
      :class="{ batch }"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="titleId" class="dialog-title dialog-header">{{ t('library.setCueTitle') }}</div>
      <div class="body">
        <p v-if="batch">{{ t('library.setCueBatch', { total, marked: rows.length }) }}</p>
        <p v-else>{{ t('library.setCueSingle') }}</p>
        <label v-if="batch" class="select-all">
          <input
            type="checkbox"
            :checked="allChecked"
            :indeterminate="!allChecked && selected.size > 0"
            @change="selected = allChecked ? new Set() : all()"
          />
          {{ t('library.setCueAll') }}
          <span class="count">{{ selected.size }} / {{ rows.length }}</span>
        </label>
        <div class="tracks">
          <label v-for="row in rows" :key="row.index" class="track">
            <input v-if="batch" v-model="selected" type="checkbox" :value="row.index" />
            <span v-if="batch" class="number">{{ row.index + 1 }}</span>
            <span class="identity">
              <strong>{{ row.title }}</strong>
              <span v-if="row.artist">{{ row.artist }}</span>
            </span>
            <span class="markers">
              <span
                >Hot Cue <b>{{ row.hot }}</b></span
              >
              <span
                >Memory Cue <b>{{ row.memory }}</b></span
              >
              <span v-if="row.loops" class="loops">{{
                t('library.setCueLoops', { count: row.loops })
              }}</span>
            </span>
          </label>
        </div>
        <p class="hint">{{ t(batch ? 'library.setCueHint' : 'library.setCueIndependent') }}</p>
      </div>
      <div class="dialog-footer">
        <button type="button" class="button cancel" @click="cancel">
          {{ t('common.cancel') }}
        </button>
        <button type="button" class="button" @click="finish(new Set())">
          {{ t(batch ? 'library.setCueBlankAll' : 'library.setCueBlank') }}
        </button>
        <button type="button" class="button button--primary" @click="finish(new Set(selected))">
          {{ batch ? t('library.setCueAdd', { total }) : t('library.setCueInherit') }}
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped lang="scss">
.cue-dialog {
  z-index: calc(var(--z-dialog) + 10);
}
.cue-picker {
  width: 434px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-size: 13px;
  &.batch {
    width: 586px;
  }
}
.body {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 0 16px;
  overflow: auto;
}
p {
  margin: 13px 0;
  line-height: 1.5;
}
.hint,
.identity > span,
.markers,
.number {
  color: var(--text-weak);
  font-size: 12px;
}
.tracks {
  max-height: 46vh;
  min-height: 48px;
  overflow-y: auto;
  border-block: 1px solid var(--border);
}
.select-all,
.track {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 7px 6px;
  font-variant-numeric: tabular-nums;
}
.select-all {
  background: var(--bg-elev);
  cursor: pointer;
}
.count {
  margin-left: auto;
  color: var(--accent-text);
}
input {
  margin: 0;
  flex-shrink: 0;
  accent-color: var(--accent);
  cursor: pointer;
}
input:focus-visible {
  outline: 1px solid var(--accent-text);
  outline-offset: 2px;
}
.track {
  min-height: 34px;
}
.batch .track {
  cursor: pointer;
  &:hover {
    background: var(--hover);
  }
  & + .track {
    border-top: 1px solid var(--border);
  }
}
.number {
  min-width: 2ch;
  text-align: right;
}
.identity {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 3px;
  overflow-wrap: anywhere;
}
strong {
  font-weight: 500;
  color: var(--text-bright);
}
.markers {
  display: grid;
  grid-template-columns: auto auto;
  column-gap: 12px;
  row-gap: 3px;
  text-align: right;
  b {
    color: var(--text);
  }
}
.loops {
  grid-column: 1 / -1;
}
.cancel {
  margin-right: auto;
}
@media (max-width: 420px) {
  .markers {
    grid-template-columns: auto;
  }
}
</style>
