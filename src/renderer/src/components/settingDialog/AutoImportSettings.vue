<script setup lang="ts">
import { computed, inject, onBeforeUnmount } from 'vue'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import SingleCheckbox from '@renderer/components/singleCheckbox.vue'
import SingleRadioGroup from '@renderer/components/singleRadioGroup.vue'
import { t } from '@renderer/utils/translate'
import { settingDialogContextKey } from './context'
import SettingsGroup from './SettingsGroup.vue'
import BooleanSettingRow from './BooleanSettingRow.vue'
import { useAutoImportDraft } from './useAutoImportDraft'

const ctx = inject(settingDialogContextKey)
if (!ctx) throw new Error('settingDialogContext is missing')
const {
  state,
  loaded,
  form,
  dirty,
  task,
  refreshing,
  busy,
  playlist,
  error,
  saveHint,
  refreshHint,
  update,
  choose,
  save,
  reset,
  rescan,
  openReview,
  beforeLeave
} = useAutoImportDraft(() => ctx.runtime.libraryTree)
onBeforeUnmount(ctx.registerBeforeLeaveGuard(beforeLeave))

const options = ['recursive', 'deduplicate', 'analyze'] as const
const destinations = computed(() => [
  {
    kind: 'folder' as const,
    label: t('settings.autoImport.folder'),
    value: form.value.folder,
    button: t('library.selectFolder')
  },
  {
    kind: 'playlist' as const,
    label: t('settings.autoImport.playlist'),
    value: playlist.value ? t('library.filter') + ' / ' + playlist.value : '',
    button: t('library.selectPlaylist')
  }
])
const pending = computed(() => state.value.pending.length)
const status = computed(() =>
  loaded.value ? t('settings.autoImport.status.' + state.value.status) : t('common.loading')
)
function selectMode(mode: string) {
  if (mode === 'prompt' || mode === 'automatic') update({ mode })
}
</script>

<template>
  <SettingsGroup title-key="settings.autoImport.title" desc-key="settings.autoImport.description">
    <BooleanSettingRow id="autoImport" class="auto-import" control-id="setting-auto-import">
      <div class="monitor-line">
        <BubbleBoxTrigger tag="div" :title="busy ? t('settings.autoImport.busy') : ''">
          <SingleCheckbox
            id="setting-auto-import"
            :disabled="busy"
            :model-value="form.enabled"
            @update:model-value="update({ enabled: $event })"
          />
        </BubbleBoxTrigger>
        <span class="status" role="status" :class="state.status">{{ status }}</span>
        <span v-if="dirty" class="dirty">{{ t('settings.autoImport.unsaved') }}</span>
      </div>
      <template v-if="form.enabled || dirty || pending || state.status === 'failed'" #details>
        <div class="monitor-details">
          <template v-if="form.enabled">
            <div v-for="row in destinations" :key="row.kind" class="destination">
              <span>{{ row.label }}</span>
              <BubbleBoxTrigger
                tag="span"
                class="path"
                :class="{ placeholder: !row.value }"
                :title="row.value"
                only-when-overflow
              >
                {{ row.value || t('settings.autoImport.empty') }}
              </BubbleBoxTrigger>
              <BubbleBoxTrigger
                tag="button"
                wrapper-tag="span"
                type="button"
                class="settings-inline-button"
                :disabled="busy"
                :title="busy ? t('settings.autoImport.busy') : ''"
                :aria-busy="task === row.kind"
                @click="choose(row.kind)"
                >{{ row.button }}</BubbleBoxTrigger
              >
            </div>
            <div v-if="error" class="settings-error-text" role="alert">{{ t(error) }}</div>
            <div v-else-if="form.playlistId && !playlist" class="settings-error-text" role="alert">
              {{ t('settings.autoImport.needPlaylist') }}
            </div>
            <BubbleBoxTrigger tag="div" :title="busy ? t('settings.autoImport.busy') : ''">
              <SingleRadioGroup
                class="modes"
                :aria-label="t('settings.autoImport.mode')"
                :model-value="form.mode"
                :option-font-size="13"
                :options="[
                  { label: t('settings.autoImport.prompt'), value: 'prompt' },
                  { label: t('settings.autoImport.automatic'), value: 'automatic' }
                ]"
                :disabled="busy"
                @update:model-value="selectMode"
              />
              <div class="options">
                <SingleCheckbox
                  v-for="key in options"
                  :key="key"
                  :model-value="form[key]"
                  :disabled="busy"
                  @update:model-value="update({ [key]: $event })"
                  >{{ t('settings.autoImport.' + key) }}</SingleCheckbox
                >
              </div>
            </BubbleBoxTrigger>
            <p class="first-run">{{ t('settings.autoImport.firstScan') }}</p>
          </template>
          <div class="monitor-actions">
            <template v-if="dirty">
              <BubbleBoxTrigger
                tag="button"
                type="button"
                wrapper-tag="span"
                class="settings-inline-button save"
                :aria-busy="task === 'save'"
                :disabled="!!saveHint"
                :title="saveHint"
                @click="save"
                >{{ t('common.save') }}</BubbleBoxTrigger
              >
              <BubbleBoxTrigger
                tag="button"
                type="button"
                wrapper-tag="span"
                class="settings-inline-button"
                :disabled="busy"
                :title="busy ? t('settings.autoImport.busy') : ''"
                @click="reset"
                >{{ t('settings.autoImport.discard') }}</BubbleBoxTrigger
              >
            </template>
            <BubbleBoxTrigger
              v-if="state.config.enabled || state.status === 'failed'"
              tag="button"
              type="button"
              wrapper-tag="span"
              class="settings-inline-button"
              :aria-busy="refreshing"
              :disabled="!!refreshHint"
              :title="refreshHint"
              @click="rescan"
              >{{ t('settings.autoImport.rescan') }}</BubbleBoxTrigger
            >
            <BubbleBoxTrigger
              v-if="pending"
              tag="button"
              wrapper-tag="span"
              type="button"
              class="settings-inline-button"
              :disabled="!!refreshHint"
              :title="refreshHint"
              @click="openReview()"
            >
              {{ t('settings.autoImport.pending', { count: pending }) }}
            </BubbleBoxTrigger>
          </div>
        </div>
      </template>
    </BooleanSettingRow>
  </SettingsGroup>
</template>

<style scoped>
.auto-import :deep(.settings-row__details) {
  grid-column: 1 / -1;
}
.monitor-line,
.options,
.monitor-actions,
.modes {
  display: flex;
  flex-flow: row wrap;
  align-items: center;
  gap: 6px 14px;
}
.monitor-line,
.first-run {
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-weak);
}
.status.watching {
  color: color-mix(in srgb, var(--success-text) 80%, var(--text-bright));
}
.status.offline,
.status.failed,
.status.missing-playlist {
  color: color-mix(in srgb, var(--danger-text) 85%, var(--text-bright));
}
.dirty,
.save {
  color: var(--accent-text);
}
.monitor-details {
  display: grid;
  gap: 8px;
  grid-template-columns: minmax(0, 1fr);
  font-size: 13px;
  color: var(--text);
}
.destination {
  display: grid;
  grid-template-columns: 7.5em minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
}
.path {
  background: var(--bg);
  border: 1px solid var(--border);
  padding: 0 8px;
  line-height: 24px;
  border-radius: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: text;
}
.placeholder {
  color: var(--text-weak);
}
.options {
  margin-top: 8px;
}
.options :deep(.checkBoxContainer) {
  gap: 6px;
}
.first-run {
  margin: 0;
}
.monitor-details .save {
  border-color: var(--accent);
}
.monitor-actions {
  gap: 8px;
}
.monitor-details button:disabled {
  pointer-events: none;
}
@container (max-width: 460px) {
  .destination {
    grid-template-columns: minmax(0, 1fr) auto;
    row-gap: 4px;
  }
  .destination > span:first-child {
    grid-column: 1 / -1;
  }
}
</style>
