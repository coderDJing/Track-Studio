<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { i18n } from '@renderer/i18n'
import { t } from '@renderer/utils/translate'
import { devices } from '@shared/usbCompatibilityRules'
import { readPresets, recentUsbDeviceSelection } from '../usbCompatibility/useCompatibility'
import { formatSpace } from '../usbCleanup/usbCleanupRows'
import PioneerUsbSyncProgress from '../PioneerUsbSyncProgress.vue'
import { importIssues, libraryName, tr, type UsbImportSource } from './usbImportOptions'
import { useUsbImport } from './useUsbImport'
import UsbImportCues from './UsbImportCues.vue'

const props = defineProps<{ source: UsbImportSource }>()
const emit = defineEmits<{ close: [] }>()
useConfirmDialogPresence()
const shell = useTemplateRef<HTMLElement>('shell')
const { dialogVisible, closing, closeWithAnimation } = useDialogTransition()
const {
  drives,
  drive,
  rootPath,
  state,
  scopes,
  scope,
  target,
  custom,
  autoLoad,
  bank,
  bankSources,
  updateBank,
  updateAutoLoad,
  options,
  preview,
  progress,
  reading,
  saving,
  saved,
  busy,
  error,
  load,
  changeDrive,
  changeScope,
  changeTarget,
  invalidate,
  inspect,
  save
} = useUsbImport(props.source)
function close() {
  if (!closing.value && !saving.value) closeWithAnimation(() => emit('close'))
}
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, close)
const recent = recentUsbDeviceSelection()
const presets = readPresets()
const deviceKey = ref(recent.length ? 'recent' : '')
const selectedDevices = computed(() => {
  if (deviceKey.value === 'recent') return recent
  if (deviceKey.value.startsWith('preset:'))
    return presets[Number(deviceKey.value.slice(7))]?.devices ?? []
  return deviceKey.value ? [{ id: deviceKey.value, firmware: '' }] : []
})
const language = computed(() => (i18n.global.locale.value === 'zh-CN' ? 'zh' : 'en'))
const issues = computed(() => {
  if (!preview.value) return []
  const items = importIssues(preview.value, selectedDevices.value, language.value)
  if (preview.value.bytes > preview.value.freeBytes) items.unshift(tr('lowSpace'))
  return items
})
const deviceLabel = computed(() => (drive.value ? driveLabel(drive.value) : rootPath.value))
function driveLabel(item: { path: string; volumeName: string; name: string }) {
  const name = item.volumeName || item.name
  return !name || name === item.path ? item.path : name + ' · ' + item.path
}
const currentPlaylist = computed(
  () => options.value.find((p) => p.value === target.value)?.label ?? ''
)
const mode = computed(() => {
  if (state.value === 'single' && scope.value === 'both') return 'complete'
  if (state.value === 'separate' && scope.value !== 'both') return 'individual'
  return state.value
})
const notices = computed(() => preview.value?.warnings.filter((key) => key !== mode.value) ?? [])
const playlistHint = computed(() => {
  if (props.source.sourcePlaylistName === undefined || !preview.value) return ''
  if (!preview.value.playlistPath.length) return tr('tracksOnly')
  return preview.value.targets.some((item) => !item.created) ? tr('appendPlaylist') : ''
})
const firstPath = props.source.filePaths[0]
const firstName = firstPath.split(/[\\/]/).pop() ?? firstPath
const fromEvent = (event: Event) => (event.target as HTMLSelectElement).value
function previewOnEnter(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  event.preventDefault()
  void inspect()
}
</script>

<template>
  <div
    class="dialog"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <section
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner usb-import"
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      :inert="closing"
      :aria-labelledby="titleId"
      @keydown.esc="handleEscape"
      @keydown.tab.capture="keepTabInDialog"
    >
      <div :id="titleId" class="dialog-title dialog-header">{{ tr('menu') }}</div>
      <main>
        <div class="summary">
          <strong>{{ tr('trackCount', { count: source.filePaths.length }) }}</strong>
          <BubbleBoxTrigger
            v-if="source.sourcePlaylistName"
            class="filename"
            :title="source.sourcePlaylistName"
          >
            {{ source.sourcePlaylistName }}
          </BubbleBoxTrigger>
          <BubbleBoxTrigger v-else class="filename" :title="firstPath">
            {{ source.filePaths.length > 1 ? tr('first', { name: firstName }) : firstName }}
          </BubbleBoxTrigger>
        </div>
        <template v-if="saving">
          <div>{{ deviceLabel }}</div>
          <PioneerUsbSyncProgress :progress="progress" saving />
        </template>
        <template v-else>
          <template v-if="saved">
            <strong class="success" role="status">{{ tr('success') }}</strong>
            <div>{{ deviceLabel }} · {{ preview?.playlistPath.join(' / ') || tr('all') }}</div>
          </template>
          <template v-else>
            <div v-if="drive || drives.length" class="field">
              <span>{{ tr('device') }}</span>
              <div v-if="source.rootPath">{{ deviceLabel }}</div>
              <BubbleBoxTrigger v-else :title="deviceLabel">
                <select
                  :value="rootPath"
                  :aria-label="tr('device')"
                  :disabled="busy"
                  @change="changeDrive(fromEvent($event))"
                >
                  <option value="" disabled>{{ tr('selectDevice') }}</option>
                  <option v-for="d in drives" :key="d.path" :value="d.path">
                    {{ driveLabel(d) }}
                  </option>
                </select>
              </BubbleBoxTrigger>
            </div>
            <p v-else-if="!reading && !error" role="status">{{ tr('noDevice') }}</p>
            <template v-if="drive && scopes.length">
              <div class="field">
                <span>{{ tr('scope') }}</span>
                <div v-if="scopes.length === 1">{{ tr('both') }}</div>
                <div v-else class="segmented" role="group" :aria-label="tr('scope')">
                  <button
                    v-for="s in scopes"
                    :key="s"
                    :aria-pressed="scope === s"
                    :disabled="busy"
                    @click="changeScope(s)"
                  >
                    {{
                      s === 'both' ? tr(state === 'single' ? 'complete' : 'both') : libraryName(s)
                    }}
                  </button>
                </div>
              </div>
              <p class="hint">{{ tr('notice.' + mode) }}</p>
              <div class="field">
                <span>{{ tr('playlist') }}</span>
                <BubbleBoxTrigger :title="currentPlaylist">
                  <select
                    :value="target"
                    :aria-label="tr('playlist')"
                    :disabled="busy"
                    @change="changeTarget(fromEvent($event))"
                  >
                    <option
                      v-if="!currentPlaylist && target !== 'custom' && target !== 'all'"
                      :value="target"
                      disabled
                    >
                      {{ tr('choose') }}
                    </option>
                    <option value="all">{{ tr('all') }}</option>
                    <option value="custom">{{ tr('custom') }}</option>
                    <option v-for="p in options" :key="p.value" :value="p.value">
                      {{ p.label }}
                    </option>
                  </select>
                </BubbleBoxTrigger>
              </div>
              <div v-if="target === 'custom'" class="field">
                <span>{{ tr('path') }}</span>
                <BubbleBoxTrigger :title="custom || tr('pathHint')">
                  <input
                    v-model="custom"
                    type="text"
                    :aria-label="tr('path')"
                    :placeholder="tr('pathHint')"
                    :disabled="busy"
                    @input="invalidate"
                    @keydown.enter="previewOnEnter"
                  />
                </BubbleBoxTrigger>
              </div>
              <div class="field">
                <span>{{ tr('players') }}</span>
                <BubbleBoxTrigger :title="selectedDevices.map((d) => d.id).join(' · ')">
                  <select v-model="deviceKey" :aria-label="tr('players')">
                    <option value="">{{ tr('skip') }}</option>
                    <option v-if="recent.length" value="recent">
                      {{ tr('recent') }} · {{ recent.map((d) => d.id).join(' / ') }}
                    </option>
                    <optgroup v-if="presets.length" :label="t('usbCompatibility.presets')">
                      <option
                        v-for="(p, index) in presets"
                        :key="p.name"
                        :value="'preset:' + index"
                      >
                        {{ p.name }}
                      </option>
                    </optgroup>
                    <option v-for="d in devices" :key="d.id" :value="d.id">{{ d.name }}</option>
                  </select>
                </BubbleBoxTrigger>
              </div>
              <UsbImportCues
                :sources="bankSources"
                :auto-load="autoLoad"
                :bank="bank"
                :busy="busy"
                @update-bank="updateBank"
                @update-auto-load="updateAutoLoad"
              />
            </template>
            <p v-if="reading" role="status" class="hint">{{ tr('reading') }}</p>
          </template>
          <div v-if="preview" class="report" aria-live="polite">
            <div class="summary">
              <strong>{{ preview.playlistPath.join(' / ') || tr('all') }}</strong>
              <span class="hint">{{
                tr('audio', { added: preview.newAudio, reused: preview.reusedAudio })
              }}</span>
            </div>
            <div v-for="row in preview.targets" :key="row.libraryType" class="counts">
              <span>{{ libraryName(row.libraryType) }}</span>
              <strong>{{ row.before }} → {{ row.after }}</strong>
              <span class="hint">
                <span v-if="row.created" class="created">{{ tr('newPlaylist') }} · </span>
                {{ tr('counts', { added: row.added, updated: row.updated }) }}
              </span>
            </div>
            <div v-if="bank" class="hint">
              {{ tr('bankSummary', { name: bank.name.trim(), count: bank.slots.length }) }}
            </div>
            <div v-if="!autoLoad && preview.newAudio" class="hint">{{ tr('autoLoadOff') }}</div>
            <div v-if="!saved" class="hint">
              {{
                tr('space', {
                  size: formatSpace(preview.bytes),
                  free: formatSpace(preview.freeBytes)
                })
              }}
            </div>
          </div>
          <template v-if="preview && !saved">
            <p v-if="playlistHint" class="hint">{{ playlistHint }}</p>
            <p v-for="key in notices" :key="key" class="hint">{{ tr('notice.' + key) }}</p>
            <div v-if="issues.length" class="warnings" role="status">
              <p v-for="(message, index) in issues" :key="index">
                {{ message }}
              </p>
            </div>
            <p v-else-if="selectedDevices.length" class="hint">{{ tr('checked') }}</p>
            <p>{{ t('pioneerUsb.keepConnected') }}</p>
          </template>
          <p v-if="error" role="alert" class="error selectable">{{ error }}</p>
        </template>
      </main>
      <div class="dialog-footer">
        <template v-if="!busy">
          <button
            v-if="!source.rootPath || !drive || !scopes.length || error"
            class="button refresh"
            @click="load"
          >
            {{ tr('refresh') }}
          </button>
          <button v-if="preview" class="button button--primary" @click="save">
            {{ issues.length ? tr('writeWithWarnings') : tr('write') }}
          </button>
          <button
            v-else-if="drive && target && scopes.length"
            class="button button--primary"
            @click="inspect"
          >
            {{ tr('preview') }}
          </button>
        </template>
        <button v-if="!saving" class="button" :class="{ 'button--primary': saved }" @click="close">
          {{ t(saved ? 'common.close' : 'common.cancel') }}
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped lang="scss">
.usb-import {
  display: flex;
  flex-direction: column;
  width: min(570px, calc(100vw - 32px));
  max-height: calc(100vh - 40px);
  color: var(--text);
  font-size: 13px;
}
main {
  display: grid;
  gap: 10px;
  overflow: auto;
  overflow-wrap: anywhere;
  padding: 14px 16px;
  line-height: 1.45;
}
p {
  margin: 0;
}
.summary,
.segmented {
  display: flex;
  align-items: center;
  gap: 10px;
}
.summary {
  justify-content: space-between;
  flex-wrap: wrap;
}
.refresh {
  margin-right: auto;
}
.filename {
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: right;
}
.hint,
.filename,
.field > span {
  color: var(--text-weak);
  font-size: 12px;
}
.field {
  display: grid;
  align-items: center;
  grid-template-columns: 104px minmax(0, 1fr);
  gap: 8px;
}
select,
input,
.segmented button {
  min-width: 0;
  border: 1px solid var(--border-strong);
  color: var(--text);
  background: var(--bg-elev);
  padding: 4px 6px;
  font: inherit;
  font-size: 12px;
  border-radius: 3px;
}
select,
input {
  box-sizing: border-box;
  width: 100%;
  height: 28px;
}
.segmented {
  gap: 6px;
  flex-wrap: wrap;
}
.segmented button {
  flex: 1 0 auto;
  cursor: pointer;
}
.segmented button[aria-pressed='true'] {
  border-color: var(--accent);
  color: var(--accent-text);
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-elev));
}
:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}
.segmented button:enabled:hover {
  border-color: var(--accent);
}
.report {
  display: grid;
  gap: 7px;
  border-block: 1px solid var(--border-strong);
  padding: 10px 0;
  font-variant-numeric: tabular-nums;
}
.counts {
  display: grid;
  grid-template-columns: 110px 1fr auto;
  gap: 8px;
}
.success,
.created {
  color: var(--accent-text);
}
.warnings {
  border-left: 2px solid var(--warning-text);
  padding: 4px 8px;
  background: color-mix(in srgb, var(--warning-text) 9%, var(--bg-elev));
  color: color-mix(in srgb, var(--warning-text) 45%, var(--text));
}
.error {
  color: var(--danger-text);
  white-space: pre-line;
}
</style>
