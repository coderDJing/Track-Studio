<script setup lang="ts">
import { computed, onUnmounted, reactive, useTemplateRef } from 'vue'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { runDialogShortcut } from '@renderer/utils/runDialogShortcut'
import { t } from '@renderer/utils/translate'
import {
  DJ_FRKB_COMMENT_TAG_DEFINITIONS,
  DJ_USB_MAX_COMMENT_LENGTH,
  buildCommentTagBlockPreview,
  createDefaultDjFrkbCommentTagConfig,
  formatCommentTagChipSample,
  measureMergedFrkbCommentForSong,
  normalizeDjFrkbCommentTagConfig,
  sanitizeCommentTagAffix,
  type CommentTagSourceSong,
  type DjFrkbCommentTagConfigMap,
  type DjFrkbCommentTagDefinition,
  type DjFrkbCommentTagId
} from '@shared/djFrkbCommentTags'

export type DjFrkbWriteBackTargetLibrary = 'rekordbox' | 'engineDj' | 'mixed'

export type DjFrkbWriteBackSelection = {
  grid: boolean
  key: boolean
  energyComment: boolean
  commentTags: DjFrkbCommentTagConfigMap
}

export type DjFrkbWriteBackCounts = {
  grid: number
  key: number
}

const props = defineProps<{
  totalCount: number
  targetLibrary: DjFrkbWriteBackTargetLibrary
  counts: DjFrkbWriteBackCounts
  commentSongs: CommentTagSourceSong[]
  initialSelection: DjFrkbWriteBackSelection
  confirmCallback?: (
    selection: DjFrkbWriteBackSelection,
    meta: { persistEnergyComment: boolean; rawEnergyComment: boolean }
  ) => void
  cancelCallback?: () => void
}>()

useConfirmDialogPresence()
const shell = useTemplateRef<HTMLElement>('shell')
let dismissed = false

const commentTags = reactive<DjFrkbCommentTagConfigMap>(
  normalizeDjFrkbCommentTagConfig(props.initialSelection.commentTags)
)

const hasAnyCommentSourceData = computed(() =>
  props.commentSongs.some((song) =>
    Boolean(
      song.energyAnalysis ||
      typeof song.energyScore === 'number' ||
      song.songStructure?.sections?.length ||
      song.key ||
      song.beatGridMap
    )
  )
)

const commentMeasurements = computed(() =>
  props.commentSongs
    .map((song) => measureMergedFrkbCommentForSong(song, commentTags))
    .filter((item): item is NonNullable<typeof item> => item !== null)
)

const readyCommentSongCount = computed(
  () => commentMeasurements.value.filter((item) => !item.exceedsLimit).length
)

const overflowCommentSongCount = computed(
  () => commentMeasurements.value.filter((item) => item.exceedsLimit).length
)

const rawInitial = {
  grid: props.counts.grid > 0 && props.initialSelection.grid,
  key: props.counts.key > 0 && props.initialSelection.key,
  energyComment: readyCommentSongCount.value > 0 && props.initialSelection.energyComment
}
const hasAnyInitial = rawInitial.grid || rawInitial.key || rawInitial.energyComment
const selection = reactive({
  grid: hasAnyInitial ? rawInitial.grid : props.counts.grid > 0,
  key: hasAnyInitial ? rawInitial.key : props.counts.key > 0,
  energyComment: hasAnyInitial ? rawInitial.energyComment : readyCommentSongCount.value > 0
})

const { dialogVisible, closeWithAnimation } = useDialogTransition()

const dialogTitle = computed(() => {
  if (props.targetLibrary === 'engineDj') return t('tracks.writeFrkbToEngineUsb')
  if (props.targetLibrary === 'rekordbox') return t('tracks.writeFrkbToCdjUsb')
  return t('tracks.writeFrkbAnalysisToDevice')
})

const previewTagBlock = computed(() => buildCommentTagBlockPreview(commentTags))
const previewTagLength = computed(() => previewTagBlock.value.length)
const isPreviewScreenLong = computed(() => previewTagLength.value > 45)

const canConfirm = computed(
  () =>
    (selection.grid && props.counts.grid > 0) ||
    (selection.key && props.counts.key > 0) ||
    (selection.energyComment &&
      (readyCommentSongCount.value > 0 || overflowCommentSongCount.value > 0))
)
const allCommentOverflowOnly = computed(
  () =>
    !(selection.grid && props.counts.grid > 0) &&
    !(selection.key && props.counts.key > 0) &&
    selection.energyComment &&
    readyCommentSongCount.value === 0 &&
    overflowCommentSongCount.value > 0
)

const emptyOptionHint = computed(() => t('tracks.writeFrkbOptionEmptyHint'))

const applyAffixSanitize = (
  id: DjFrkbCommentTagId,
  part: 'prefix' | 'suffix',
  input: HTMLInputElement | null
) => {
  if (!input) return
  const cleaned = sanitizeCommentTagAffix(input.value)
  commentTags[id][part] = cleaned
  if (input.value !== cleaned) input.value = cleaned
}

const handleAffixInput = (id: DjFrkbCommentTagId, part: 'prefix' | 'suffix', event: Event) => {
  if (event instanceof InputEvent && event.isComposing) return
  applyAffixSanitize(id, part, event.target as HTMLInputElement | null)
}

const handleAffixBlur = (
  def: DjFrkbCommentTagDefinition,
  part: 'prefix' | 'suffix',
  event: Event
) => {
  applyAffixSanitize(def.id, part, event.target as HTMLInputElement | null)
  const item = commentTags[def.id]
  if (def.requiresAffix && !item.prefix && !item.suffix) {
    item.prefix = def.defaultPrefix
  }
}

const resetDefaultAbbreviations = () => {
  const defaults = createDefaultDjFrkbCommentTagConfig()
  for (const def of DJ_FRKB_COMMENT_TAG_DEFINITIONS) {
    commentTags[def.id].prefix = defaults[def.id].prefix
    commentTags[def.id].suffix = defaults[def.id].suffix
  }
}

const hasCustomAbbreviation = computed(() =>
  DJ_FRKB_COMMENT_TAG_DEFINITIONS.some(
    (def) =>
      commentTags[def.id].prefix !== def.defaultPrefix ||
      commentTags[def.id].suffix !== def.defaultSuffix
  )
)

const confirm = () => {
  if (dismissed || !canConfirm.value || allCommentOverflowOnly.value) return
  dismissed = true
  const result: DjFrkbWriteBackSelection = {
    grid: selection.grid && props.counts.grid > 0,
    key: selection.key && props.counts.key > 0,
    energyComment: selection.energyComment && readyCommentSongCount.value > 0,
    commentTags: normalizeDjFrkbCommentTagConfig(commentTags)
  }
  closeWithAnimation(() =>
    props.confirmCallback?.(result, {
      persistEnergyComment: readyCommentSongCount.value > 0,
      rawEnergyComment: selection.energyComment
    })
  )
}

const cancel = () => {
  if (dismissed) return
  dismissed = true
  closeWithAnimation(() => props.cancelCallback?.())
}

const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, cancel)

const handleShellKeydown = (event: KeyboardEvent) => {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const target = event.target as HTMLElement | null
  if (
    target?.closest?.(
      'textarea, select, [contenteditable="true"], input:not([type="checkbox"]):not([type="radio"])'
    )
  )
    return
  const key = event.key.toLowerCase()
  if (key === 'e' || event.key === 'Enter') {
    if (key === 'enter' && target?.closest?.('button, input, [role="combobox"]')) return
    runDialogShortcut(event, () => confirm())
  }
}

onUnmounted(() => {
  dismissed = true
})
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner dj-frkb-writeback-dialog"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
      @keydown="handleShellKeydown"
    >
      <div :id="titleId" class="dialog-title dialog-header">
        <span>{{ dialogTitle }}</span>
        <span class="writeback-count"
          >· {{ t('tracks.analysisTrackCount', { count: totalCount }) }}</span
        >
      </div>

      <div class="writeback-content">
        <div class="writeback-intro">{{ t('tracks.writeFrkbDialogIntro') }}</div>

        <div class="writeback-options">
          <div class="writeback-option" :class="{ 'is-disabled': counts.grid === 0 }">
            <div class="writeback-option-head">
              <bubbleBoxTrigger
                class="option-checkbox"
                :title="counts.grid === 0 ? emptyOptionHint : ''"
              >
                <singleCheckbox
                  id="dj-writeback-option-grid"
                  v-model="selection.grid"
                  :disabled="counts.grid === 0"
                >
                  {{ t('tracks.reanalysisOptionBeatGrid') }}
                </singleCheckbox>
              </bubbleBoxTrigger>
              <span class="writeback-item-count">{{
                t('tracks.writeFrkbFieldTrackCount', { count: counts.grid })
              }}</span>
            </div>
            <div class="writeback-option-desc">{{ t('tracks.writeFrkbOptionGridDesc') }}</div>
          </div>

          <div class="writeback-option" :class="{ 'is-disabled': counts.key === 0 }">
            <div class="writeback-option-head">
              <bubbleBoxTrigger
                class="option-checkbox"
                :title="counts.key === 0 ? emptyOptionHint : ''"
              >
                <singleCheckbox
                  id="dj-writeback-option-key"
                  v-model="selection.key"
                  :disabled="counts.key === 0"
                >
                  {{ t('tracks.reanalysisOptionKey') }}
                </singleCheckbox>
              </bubbleBoxTrigger>
              <span class="writeback-item-count">{{
                t('tracks.writeFrkbFieldTrackCount', { count: counts.key })
              }}</span>
            </div>
            <div class="writeback-option-desc">{{ t('tracks.writeFrkbOptionKeyDesc') }}</div>
          </div>

          <div
            class="writeback-option writeback-option--comment"
            :class="{ 'is-disabled': !hasAnyCommentSourceData }"
          >
            <div class="writeback-option-head">
              <bubbleBoxTrigger
                class="option-checkbox"
                :title="!hasAnyCommentSourceData ? emptyOptionHint : ''"
              >
                <singleCheckbox
                  id="dj-writeback-option-energy-comment"
                  v-model="selection.energyComment"
                  :disabled="!hasAnyCommentSourceData"
                >
                  {{ t('tracks.writeFrkbOptionComment') }}
                </singleCheckbox>
              </bubbleBoxTrigger>
              <span class="writeback-item-count">{{
                t('tracks.writeFrkbFieldTrackCount', { count: readyCommentSongCount })
              }}</span>
            </div>
            <div class="writeback-option-desc">
              {{ t('tracks.writeFrkbOptionCommentDesc') }}
            </div>

            <div v-if="selection.energyComment && hasAnyCommentSourceData" class="comment-tag-box">
              <div class="comment-preview-bar">
                <span class="comment-preview-label">{{ t('tracks.commentTagPreviewLabel') }}</span>
                <code class="comment-preview-code">
                  {{
                    previewTagBlock
                      ? `${previewTagBlock} ${t('tracks.commentTagOriginalPlaceholder')}`
                      : t('tracks.commentTagSelectHint')
                  }}
                </code>
                <bubbleBoxTrigger
                  v-if="previewTagLength > 0"
                  :title="t('tracks.commentTagLengthHint', { max: DJ_USB_MAX_COMMENT_LENGTH })"
                >
                  <span class="comment-length-badge" :class="{ 'is-long': isPreviewScreenLong }">
                    {{
                      t('tracks.commentTagLengthBadge', {
                        len: previewTagLength,
                        max: DJ_USB_MAX_COMMENT_LENGTH
                      })
                    }}
                  </span>
                </bubbleBoxTrigger>
                <button
                  v-if="hasCustomAbbreviation"
                  type="button"
                  class="comment-reset-btn"
                  @click="resetDefaultAbbreviations"
                >
                  {{ t('tracks.commentTagResetAbbr') }}
                </button>
              </div>
              <div v-if="overflowCommentSongCount > 0" class="comment-overflow-warning">
                {{
                  t('tracks.commentTagOverflowWarning', {
                    count: overflowCommentSongCount,
                    max: DJ_USB_MAX_COMMENT_LENGTH
                  })
                }}
              </div>

              <div class="comment-tag-header">
                <span>{{ t('tracks.commentTagColField') }}</span>
                <span>{{ t('tracks.commentTagColAbbr') }}</span>
                <span>{{ t('tracks.commentTagColSample') }}</span>
              </div>

              <div class="comment-tag-grid">
                <div
                  v-for="def in DJ_FRKB_COMMENT_TAG_DEFINITIONS"
                  :key="def.id"
                  class="comment-tag-row"
                  :class="{ 'is-unchecked': !commentTags[def.id].enabled }"
                >
                  <singleCheckbox
                    :id="`dj-comment-tag-${def.id}`"
                    v-model="commentTags[def.id].enabled"
                  >
                    {{ t(def.labelKey) }}
                  </singleCheckbox>

                  <div class="comment-affix-inputs">
                    <input
                      type="text"
                      class="comment-affix-input"
                      :value="commentTags[def.id].prefix"
                      :placeholder="def.defaultPrefix || t('tracks.commentTagNoPrefix')"
                      :aria-label="`${t(def.labelKey)} ${t('tracks.commentTagPrefixAria')}`"
                      @input="handleAffixInput(def.id, 'prefix', $event)"
                      @compositionend="handleAffixInput(def.id, 'prefix', $event)"
                      @blur="handleAffixBlur(def, 'prefix', $event)"
                    />
                    <template v-if="def.hasSuffix">
                      <span class="comment-affix-sep">#</span>
                      <input
                        type="text"
                        class="comment-affix-input comment-affix-input--suffix"
                        :value="commentTags[def.id].suffix"
                        :placeholder="def.defaultSuffix || t('tracks.commentTagNoPrefix')"
                        :aria-label="`${t(def.labelKey)} ${t('tracks.commentTagSuffixAria')}`"
                        @input="handleAffixInput(def.id, 'suffix', $event)"
                        @compositionend="handleAffixInput(def.id, 'suffix', $event)"
                        @blur="handleAffixBlur(def, 'suffix', $event)"
                      />
                    </template>
                  </div>

                  <code class="comment-chip-sample">{{
                    formatCommentTagChipSample(def, commentTags[def.id])
                  }}</code>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <DialogActionFooter
        :action-label="t('common.confirm')"
        :action-disabled="!canConfirm || allCommentOverflowOnly"
        :action-disabled-hint="
          allCommentOverflowOnly
            ? t('tracks.commentTagAllOverflowHint', { max: DJ_USB_MAX_COMMENT_LENGTH })
            : !canConfirm
              ? selection.energyComment &&
                readyCommentSongCount === 0 &&
                overflowCommentSongCount === 0
                ? previewTagLength === 0
                  ? t('tracks.commentTagSelectHint')
                  : t('tracks.writeFrkbOptionEmptyHint')
                : t('tracks.reanalysisSelectAtLeastOne')
              : ''
        "
        @confirm="confirm"
        @cancel="cancel"
      />
    </div>
  </div>
</template>

<style scoped lang="scss">
.dj-frkb-writeback-dialog {
  width: 540px;
  max-width: calc(100vw - 32px);
  max-height: 88vh;
  display: flex;
  flex-direction: column;
}

.writeback-count {
  margin-left: 5px;
  color: var(--text-secondary);
  font-weight: 400;
}

.writeback-content {
  min-height: 0;
  min-width: 0;
  overflow-x: hidden;
  overflow-y: auto;
  padding: 8px 16px 12px;
  font-size: 13px;
}

.writeback-intro {
  margin-bottom: 6px;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.45;
}

.writeback-options {
  display: grid;
  min-width: 0;
  gap: 2px;
}

.writeback-option {
  display: grid;
  min-width: 0;
  gap: 2px;
  padding: 6px 0 8px;
  border-bottom: 1px solid var(--border);

  &.is-disabled {
    opacity: 0.6;
  }
}

.writeback-option--comment {
  border-bottom: 0;
}

.writeback-option-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.option-checkbox,
.writeback-options :deep(.checkBoxContainer) {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
}

.writeback-item-count {
  flex: 0 0 auto;
  padding: 1px 6px;
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text-secondary);
  font-size: 11px;
  line-height: 1.4;
}

.writeback-option-desc {
  padding-left: 26px;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.4;
}

.comment-tag-box {
  margin: 6px 0 0 26px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg-elev);
  display: grid;
  min-width: 0;
  gap: 5px;
}

.comment-preview-bar {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 6px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--border);
  font-size: 11px;
}

.comment-preview-label {
  flex: 0 0 auto;
  color: var(--text-secondary);
}

.comment-preview-code {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 2px 6px;
  border-radius: 3px;
  background: var(--bg);
  border: 1px solid var(--border);
  color: var(--text);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
}

.comment-reset-btn {
  flex: 0 0 auto;
  padding: 2px 6px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;

  &:hover {
    background: var(--hover);
    color: var(--text);
  }
}

.comment-length-badge {
  flex: 0 0 auto;
  padding: 2px 6px;
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text-secondary);
  font-family: var(--font-mono);
  font-size: 11px;

  &.is-long {
    color: var(--warning-text);
  }
}

.comment-overflow-warning {
  padding: 4px 7px;
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--warning-text);
  font-size: 11px;
  line-height: 1.4;
}

.comment-tag-header {
  display: grid;
  grid-template-columns: minmax(124px, 1.25fr) minmax(108px, 1fr) minmax(84px, auto);
  align-items: center;
  min-width: 0;
  gap: 8px;
  padding: 0 2px;
  color: var(--text-secondary);
  font-size: 11px;
}

.comment-tag-grid {
  display: grid;
  min-width: 0;
  gap: 2px;
}

.comment-tag-row {
  display: grid;
  grid-template-columns: minmax(124px, 1.25fr) minmax(108px, 1fr) minmax(84px, auto);
  align-items: center;
  min-width: 0;
  gap: 8px;
  padding: 2px;
  border-radius: 3px;

  &.is-unchecked {
    opacity: 0.65;
  }
}

.comment-affix-inputs {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.comment-affix-sep {
  color: var(--text-secondary);
  font-size: 11px;
}

.comment-affix-input {
  width: 52px;
  height: 22px;
  padding: 0 5px;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text);
  font-size: 11px;
  outline: none;

  &:focus {
    border-color: var(--accent);
  }
}

.comment-affix-input--suffix {
  width: 44px;
}

.comment-chip-sample {
  justify-self: start;
  padding: 1px 5px;
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  line-height: 1.35;
}
</style>
