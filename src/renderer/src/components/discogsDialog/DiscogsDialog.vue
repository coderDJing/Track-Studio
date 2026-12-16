<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { runDialogShortcut } from '@renderer/utils/runDialogShortcut'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { useDiscogsDialog, type DiscogsDialogProps } from './composables/useDiscogsDialog'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'

const props = withDefaults(defineProps<DiscogsDialogProps>(), {
  initialQuery: () => ({})
})

const shell = useTemplateRef<HTMLElement>('shell')
const tokenField = useTemplateRef<HTMLInputElement>('tokenField')
const { dialogVisible, closeWithAnimation } = useDialogTransition()
useConfirmDialogPresence()

const queryFields = [
  'catalogNumber',
  'barcode',
  'artist',
  'album',
  'title',
  'label',
  'year'
] as const

const {
  queryId,
  query,
  state,
  showTokenPanel,
  tokenInput,
  tokenError,
  savingToken,
  hasToken,
  hasQueryTextInput,
  shouldShowEmptyState,
  suggestionCoverDataUrl,
  fieldMeta,
  fieldSelections,
  canConfirm,
  matchKey,
  searchDiscogs,
  selectMatch,
  openTokenPanelManually,
  saveToken,
  cancelTokenSetup,
  openDiscogsRegister,
  hasDiscogsValue,
  getFieldText,
  describeMatchedFields,
  handleConfirm,
  handleCancel
} = useDiscogsDialog({
  ...props,
  confirmCallback: (payload) => {
    closeWithAnimation(() => props.confirmCallback(payload))
  },
  cancelCallback: () => {
    closeWithAnimation(() => props.cancelCallback())
  }
})

const { keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, () => {
  if (savingToken.value) return
  if (showTokenPanel.value) {
    cancelTokenSetup()
    return
  }
  handleCancel()
})

const confirmDisabledHint = computed(() => {
  if (state.suggestionLoading) return t('metadata.discogsSuggestionLoading')
  if (!canConfirm.value) return t('metadata.musicbrainzApplyDisabledHint')
  return ''
})

function handleDialogKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
    return
  const target = event.target as HTMLElement | null
  if (target?.closest('textarea, input, button, a, select, [role="button"], [role="checkbox"]'))
    return
  runDialogShortcut(event, () => void handleConfirm())
}

watch(
  showTokenPanel,
  (visible) => {
    if (visible) {
      tokenField.value?.focus({ preventScroll: true })
    } else if (document.activeElement === document.body) {
      shell.value?.focus({ preventScroll: true })
    }
  },
  { flush: 'post' }
)

watch(
  [() => state.searching, savingToken],
  ([searching, saving]) => {
    if (!searching && !saving && document.activeElement === document.body) {
      shell.value?.focus({ preventScroll: true })
    }
  },
  { flush: 'post' }
)

function openAttribution() {
  const url = state.suggestion?.attribution?.url || 'https://www.discogs.com'
  window.electron.ipcRenderer.send('openLocalBrowser', url)
}
</script>

<template>
  <div
    class="dialog discogs-dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="`${queryId}-title`"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
      @keydown="handleDialogKeydown"
    >
      <div :id="`${queryId}-title`" class="dialog-title dialog-header">
        {{ t('metadata.discogsDialogTitle') }}
      </div>
      <div class="body">
        <OverlayScrollbarsComponent
          :options="{
            scrollbars: { autoHide: 'leave' as const, autoHideDelay: 50, clickScroll: true },
            overflow: { x: 'hidden', y: 'scroll' } as const
          }"
          element="div"
          style="height: 100%; width: 100%"
          defer
        >
          <div class="content">
            <div class="section">
              <div class="section-title">{{ t('metadata.discogsQueryTitle') }}</div>
              <p class="hint-text">{{ t('metadata.discogsHint') }}</p>
              <p v-if="props.initialQuery?.prefilledFromFilename" class="hint-text">
                {{ t('metadata.filenameSearchHint') }}
              </p>
              <div class="discogs-query-grid">
                <template v-for="field in queryFields" :key="field">
                  <label :for="`${queryId}-${field}`">{{ t(`metadata.${field}`) }}</label>
                  <input
                    :id="`${queryId}-${field}`"
                    v-model="query[field]"
                    :disabled="state.searching"
                    @keydown.enter.stop="runDialogShortcut($event, searchDiscogs)"
                  />
                </template>
              </div>
              <p v-if="!hasToken" class="hint-text">{{ t('metadata.discogsIntroNoToken') }}</p>
              <div class="discogs-panel-actions">
                <bubbleBoxTrigger
                  tag="button"
                  wrapper-tag="span"
                  type="button"
                  class="button"
                  :disabled="state.searching || !hasQueryTextInput"
                  :title="!hasQueryTextInput ? t('metadata.discogsNeedKeyword') : ''"
                  @keydown.enter.stop="runDialogShortcut($event, searchDiscogs)"
                  @click="searchDiscogs"
                >
                  {{
                    state.searching ? t('metadata.discogsSearching') : t('metadata.discogsSearch')
                  }}
                </bubbleBoxTrigger>
              </div>
              <div v-if="showTokenPanel" class="acoustid-panel">
                <div class="panel-title">{{ t('metadata.discogsSetupTitle') }}</div>
                <p>{{ t('metadata.discogsSetupDesc1') }}</p>
                <p>{{ t('metadata.discogsSetupDesc2') }}</p>
                <div class="acoustid-input-row">
                  <input
                    ref="tokenField"
                    v-model="tokenInput"
                    :aria-label="t('metadata.discogsTokenPlaceholder')"
                    :aria-describedby="tokenError ? `${queryId}-token-error` : undefined"
                    :placeholder="t('metadata.discogsTokenPlaceholder')"
                    :disabled="savingToken"
                    autocomplete="off"
                    spellcheck="false"
                    @input="tokenError = ''"
                    @keydown.enter.stop="runDialogShortcut($event, saveToken)"
                  />
                  <button
                    type="button"
                    class="button secondary"
                    :disabled="savingToken"
                    @keydown.enter.stop="runDialogShortcut($event, openDiscogsRegister)"
                    @click="openDiscogsRegister"
                  >
                    {{ t('metadata.discogsOpenRegister') }}
                  </button>
                </div>
                <div
                  v-if="tokenError"
                  :id="`${queryId}-token-error`"
                  class="error-text"
                  role="alert"
                >
                  {{ tokenError }}
                </div>
                <div class="acoustid-panel-actions">
                  <button
                    type="button"
                    class="button"
                    :disabled="savingToken || !tokenInput.trim()"
                    @keydown.enter.stop="runDialogShortcut($event, saveToken)"
                    @click="saveToken"
                  >
                    {{ savingToken ? t('metadata.saving') : t('metadata.discogsSaveToken') }}
                  </button>
                  <button
                    type="button"
                    class="button secondary"
                    :disabled="savingToken"
                    @keydown.enter.stop="runDialogShortcut($event, cancelTokenSetup)"
                    @click="cancelTokenSetup"
                  >
                    {{ t('metadata.discogsCancelTokenSetup') }}
                  </button>
                </div>
              </div>
              <div v-else-if="!hasToken" class="hint-text acoustid-inline-hint">
                {{ t('metadata.discogsMissingHint') }}
                <button
                  type="button"
                  class="link-like"
                  @keydown.enter.stop="runDialogShortcut($event, openTokenPanelManually)"
                  @click="openTokenPanelManually"
                >
                  {{ t('metadata.discogsConfigureToken') }}
                </button>
              </div>
              <div v-else class="hint-text acoustid-inline-hint">
                {{ t('metadata.discogsSetupDesc3') }}
              </div>
              <div v-if="state.searchError" class="error-text" role="alert">
                {{ state.searchError }}
              </div>
            </div>

            <div class="section">
              <div class="section-title">{{ t('metadata.discogsResultsTitle') }}</div>
              <div v-if="shouldShowEmptyState" class="hint-text">
                {{ t('metadata.discogsNoResult') }}
              </div>
              <div v-else class="discogs-results">
                <button
                  v-for="match in state.results"
                  :key="matchKey(match)"
                  type="button"
                  class="discogs-result"
                  :aria-pressed="state.selectedMatchKey === matchKey(match)"
                  @keydown.enter.stop="runDialogShortcut($event, () => selectMatch(match))"
                  @click="selectMatch(match)"
                >
                  <div class="result-title-row">
                    <span
                      >{{ match.artist || '--' }} — {{ match.title || match.album || '--' }}</span
                    >
                    <span class="tag tag-good">Discogs</span>
                  </div>
                  <div class="result-meta">
                    <span v-if="match.catalogNumber">{{ match.catalogNumber }}</span>
                    <span v-if="match.label">{{ match.label }}</span>
                    <span v-if="match.year">{{ match.year }}</span>
                    <span v-if="match.country">{{ match.country }}</span>
                    <span v-if="match.format">{{ match.format }}</span>
                  </div>
                  <div v-if="describeMatchedFields(match)" class="result-meta small">
                    {{ describeMatchedFields(match) }}
                  </div>
                </button>
              </div>
            </div>

            <div class="section">
              <div class="section-title">{{ t('metadata.discogsSuggestionTitle') }}</div>
              <div v-if="state.suggestionLoading" class="hint-text">
                {{ t('metadata.discogsSuggestionLoading') }}
              </div>
              <div v-else-if="state.suggestionError" class="error-text" role="alert">
                {{ state.suggestionError }}
              </div>
              <div v-else-if="state.suggestion" class="discogs-suggestion-body">
                <div class="discogs-suggestion-meta">
                  <div>
                    {{ t('metadata.discogsChosenRelease') }}:
                    {{ state.suggestion.releaseTitle || '--' }}
                  </div>
                  <div v-if="state.suggestion.catalogNumber">
                    {{ t('metadata.catalogNumber') }}: {{ state.suggestion.catalogNumber }}
                  </div>
                  <div v-if="state.suggestion.label">
                    {{ t('metadata.label') }}: {{ state.suggestion.label }}
                  </div>
                </div>
                <div class="discogs-suggestion-content">
                  <div class="discogs-cover-preview">
                    <img
                      v-if="suggestionCoverDataUrl"
                      :src="suggestionCoverDataUrl"
                      :alt="t('metadata.cover')"
                      draggable="false"
                    />
                    <div v-else class="cover-placeholder">{{ t('metadata.noCover') }}</div>
                  </div>
                  <div class="discogs-field-grid">
                    <div v-for="field in fieldMeta" :key="field.key" class="discogs-field-row">
                      <singleCheckbox
                        v-model="fieldSelections[field.key]"
                        :disabled="!hasDiscogsValue(field.key)"
                      >
                        <div class="field-slot">
                          <span class="field-name">{{ field.label }}</span>
                          <span class="field-value">{{ getFieldText(field.key) }}</span>
                        </div>
                      </singleCheckbox>
                    </div>
                  </div>
                </div>
                <div class="attribution">
                  <button
                    type="button"
                    class="linkish"
                    @keydown.enter.stop="runDialogShortcut($event, openAttribution)"
                    @click="openAttribution"
                  >
                    {{ state.suggestion.attribution?.text || t('metadata.discogsAttribution') }}
                  </button>
                </div>
              </div>
              <div v-else class="hint-text">{{ t('metadata.discogsSuggestionEmpty') }}</div>
            </div>
          </div>
        </OverlayScrollbarsComponent>
      </div>
      <DialogActionFooter
        :action-label="t('metadata.discogsApplySelection')"
        hide-shortcuts
        :action-disabled="!canConfirm"
        :action-disabled-hint="confirmDisabledHint"
        :cancel-disabled="savingToken"
        @confirm="handleConfirm"
        @cancel="handleCancel"
      />
    </div>
  </div>
</template>

<style scoped lang="scss">
.discogs-dialog .inner {
  width: 720px;
  height: 560px;
  display: flex;
  flex-direction: column;
  background-color: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
}

.dialog-title {
  font-weight: bold;
  font-size: 14px;
}

.body {
  flex: 1;
  min-height: 0;
}

.content {
  padding: 16px 20px 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  font-size: 14px;
}

.tabs {
  display: flex;
  gap: 8px;
  border-bottom: 1px solid var(--border);
  padding-bottom: 6px;
}

.tab,
.link-like {
  appearance: none;
  background: transparent;
  border: 0;
  padding: 0;
  font: inherit;
}

.tab {
  padding: 6px 12px;
  cursor: pointer;
  font-size: 12px;
  color: var(--text-secondary, #888);
  border-bottom: 2px solid transparent;
}

.tab[aria-pressed='true'] {
  color: var(--accent);
  border-color: var(--accent);
}

.section-title {
  font-weight: bold;
  margin-bottom: 8px;
}

.discogs-query-grid {
  display: grid;
  grid-template-columns: 120px 1fr;
  gap: 8px 12px;
  align-items: center;
}

.discogs-query-grid input {
  width: 100%;
  box-sizing: border-box;
  min-height: 26px;
  padding: 4px 8px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background-color: var(--bg-elev);
  color: var(--text);
  font-size: 14px;
  outline: none;
}

.discogs-query-grid input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 25%, transparent);
}

.discogs-duration {
  font-size: 13px;
  color: var(--text-secondary, #888);
}

.discogs-panel-actions {
  margin-top: 10px;
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.content button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.discogs-panel-actions .button.secondary {
  background-color: transparent;
  border: 1px solid var(--border);
  color: var(--text);
}

.fingerprint-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.fingerprint-meta-row {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 13px;
  color: var(--text-secondary, #888);
}

.discogs-fingerprint-status {
  margin-top: 6px;
  font-size: 12px;
  color: var(--text-secondary, #888);
}

.hint-text {
  font-size: 12px;
  color: var(--text-secondary, #888);
  margin-top: 6px;
  line-height: 1.4;
}

.acoustid-inline-hint .link-like {
  margin-left: 6px;
}

.link-like {
  color: var(--accent);
  cursor: pointer;
}

.acoustid-panel {
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 10px;
  margin-top: 12px;
  background-color: var(--bg);
}

.acoustid-panel .panel-title {
  font-weight: bold;
  margin-bottom: 6px;
}

.acoustid-panel p {
  margin: 4px 0;
  font-size: 12px;
  color: var(--text-secondary, #888);
}

.acoustid-input-row {
  display: flex;
  gap: 8px;
  align-items: center;
  margin: 10px 0;
}

.acoustid-input-row input {
  flex: 1;
  height: 26px;
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 0 8px;
  background-color: var(--bg);
  color: var(--text);
  outline: none;
}

.acoustid-input-row input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 25%, transparent);
}

.acoustid-panel-actions {
  margin-top: 8px;
  display: flex;
  gap: 10px;
}

.acoustid-panel .button.secondary {
  background-color: transparent;
  border: 1px solid var(--border);
  color: var(--text);
}

.discogs-results {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.discogs-result {
  appearance: none;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  overflow-wrap: anywhere;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 8px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.discogs-result:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.discogs-result[aria-pressed='true'] {
  border-color: var(--accent);
  background-color: color-mix(in srgb, var(--accent) 10%, transparent);
}

.result-title-row {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-weight: bold;
}

.result-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  font-size: 12px;
  color: var(--text-secondary, #888);
}

.result-meta.small {
  font-size: 11px;
}

.result-meta-lines {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 2px;
}

.result-meta-line {
  display: flex;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary, #888);
}

.result-meta-label {
  min-width: 52px;
  color: var(--text-secondary, #777);
}

.result-meta-value {
  flex: 1;
  color: var(--text);
}

.result-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
}

.tag {
  padding: 2px 6px;
  border-radius: 4px;
  border: 1px solid var(--border);
  font-size: 11px;
  line-height: 1.3;
  background-color: var(--bg);
}

.tag-good {
  border-color: var(--accent);
  color: var(--accent);
}

.tag-source-acoustid {
  border-color: var(--accent);
  color: var(--accent);
}

.tag-warn {
  border-color: var(--warning-text);
  color: var(--warning-text);
}

.discogs-suggestion-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  border-top: 1px solid var(--border);
  padding-top: 12px;
}

.discogs-suggestion-meta {
  overflow-wrap: anywhere;
  font-size: 12px;
  color: var(--text-secondary, #888);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.discogs-suggestion-content {
  display: flex;
  flex-wrap: wrap;
  gap: 20px;
  align-items: flex-start;
}

.discogs-cover-preview {
  width: 160px;
  height: 160px;
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: var(--bg);
  flex-shrink: 0;
}

.discogs-cover-preview img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.cover-placeholder {
  font-size: 12px;
  color: var(--text-secondary, #888);
}

.discogs-field-grid {
  flex: 1 1 310px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.discogs-field-row {
  padding: 4px 0;
  border-bottom: 1px solid var(--border);
}

.discogs-field-row:last-child {
  border-bottom: none;
}

.discogs-field-grid :deep(.checkBoxContainer) {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
}

.discogs-field-grid :deep(.text) {
  flex: 1;
}

.discogs-field-grid :deep(.field-slot) {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
}

.discogs-field-grid :deep(.field-name) {
  flex: 0 0 min(120px, 36%);
  font-size: 13px;
}

.discogs-field-grid :deep(.field-value) {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 12px;
  color: var(--text-secondary, #888);
}

.discogs-empty,
.discogs-loading {
  font-size: 13px;
  color: var(--text-secondary, #888);
}

.error-text {
  color: var(--danger-text);
  font-size: 12px;
  margin-top: 6px;
  user-select: text;
}

.linkish {
  background: none;
  border: none;
  padding: 0;
  color: var(--accent, #4ea1ff);
  cursor: pointer;
  text-decoration: underline;
  font: inherit;
}
.attribution {
  grid-column: 1 / -1;
  margin-top: 8px;
  font-size: 12px;
}
</style>
