<script setup lang="ts">
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useMixtapeShortcutLabels } from '@renderer/composables/mixtape/useMixtapeShortcutLabels'
import hotkeys from 'hotkeys-js'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import type { OverlayScrollbarsComponentRef } from 'overlayscrollbars-vue'
import { t } from '@renderer/utils/translate'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import utils from '@renderer/utils/utils'
import {
  getTextareaCaretY,
  resolveScrollTopToShowRange
} from '@renderer/components/mixtapeChapterDialogCaret'
import {
  formatChapterText,
  resolveChapterDownloadMeta,
  type ChapterExportFormat
} from '@renderer/components/mixtapeChapterDialogFormat'
import { resolveChapterFormatByShortcut } from '@renderer/composables/mixtape/studioMasterKeyActions'

const scope = uuidV4()
const CHAPTER_SCROLL_HEIGHT = 280

const props = defineProps({
  text: {
    type: String,
    default: ''
  }
})

const emit = defineEmits<{
  (event: 'update:text', value: string): void
  (event: 'close'): void
}>()

const { dialogVisible, closeWithAnimation } = useDialogTransition()
const copied = ref(false)
const copyFailed = ref(false)
const textAreaRef = ref<HTMLTextAreaElement | null>(null)
const scrollRef = ref<OverlayScrollbarsComponentRef | null>(null)
let copiedTimer: ReturnType<typeof setTimeout> | null = null
const dialogInnerStyle = computed(
  () =>
    'width: min(560px, calc(100vw - 24px)); max-height: calc(100vh - 28px); display: flex; flex-direction: column'
)
const scrollbarOptions = {
  scrollbars: { autoHide: 'leave' as const, autoHideDelay: 50, clickScroll: true },
  overflow: { x: 'hidden' as const, y: 'scroll' as const }
}
const scrollbarEvents = {
  initialized: () => {
    void nextTick(() => {
      resizeChapterText()
    })
  }
}

const draftText = computed({
  get: () => props.text,
  set: (value: string) => emit('update:text', value)
})
const sourceText = ref(props.text)
const activeFormat = ref<ChapterExportFormat>('youtube')
const chapterFormats: ChapterExportFormat[] = [
  'youtube',
  'soundcloud',
  'numbered',
  'plain',
  'markdown',
  'cue'
]
const { formatChord } = useMixtapeShortcutLabels()
const selectFormat = (format: ChapterExportFormat) => {
  activeFormat.value = format
  emit('update:text', formatChapterText(sourceText.value, format))
}
const onFormatWheel = (event: WheelEvent) => {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const index = chapterFormats.indexOf(activeFormat.value)
  if (index < 0) return
  const next =
    chapterFormats[Math.max(0, Math.min(chapterFormats.length - 1, index + (delta > 0 ? 1 : -1)))]
  if (next && next !== activeFormat.value) selectFormat(next)
}
const stepActiveFormat = (direction: 1 | -1) => {
  const index = chapterFormats.indexOf(activeFormat.value)
  if (index < 0) return
  const next = chapterFormats[(index + direction + chapterFormats.length) % chapterFormats.length]
  if (next && next !== activeFormat.value) selectFormat(next)
}
const onFormatRowKeydown = (event: KeyboardEvent) => {
  const isLeft = event.key === 'ArrowLeft' || event.code === 'BracketLeft' || event.key === '['
  const isRight = event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']'
  if (!isLeft && !isRight && event.key !== 'Home' && event.key !== 'End') return
  const row = event.currentTarget as HTMLElement | null
  if (!row) return
  const buttons = [...row.querySelectorAll<HTMLButtonElement>('button[data-chapter-format]')]
  if (!buttons.length) return
  const idx = buttons.indexOf(document.activeElement as HTMLButtonElement)
  event.preventDefault()
  const nextIdx =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : ((idx < 0 ? 0 : idx) + (isRight ? 1 : -1) + buttons.length) % buttons.length
  const nextFormat = chapterFormats[nextIdx]
  if (nextFormat) selectFormat(nextFormat)
  buttons[nextIdx]?.focus({ preventScroll: true })
}
const onDialogKeydown = (event: KeyboardEvent) => {
  if (event.isComposing || event.repeat) return
  const mod = event.ctrlKey || event.metaKey
  if (mod && !event.altKey && event.key === 'Enter') {
    event.preventDefault()
    event.stopPropagation()
    void copyText()
    return
  }
  if (
    event.altKey &&
    !mod &&
    !event.shiftKey &&
    (event.code === 'BracketLeft' ||
      event.code === 'BracketRight' ||
      event.key === '[' ||
      event.key === ']')
  ) {
    event.preventDefault()
    event.stopPropagation()
    stepActiveFormat(event.code === 'BracketRight' || event.key === ']' ? 1 : -1)
    return
  }
  const inInput =
    event.target instanceof HTMLElement &&
    !!event.target.closest('textarea, input, select, [contenteditable="true"]')
  if (!event.altKey && !event.shiftKey && (mod || !inInput)) {
    if (
      !mod &&
      (event.code === 'BracketLeft' ||
        event.code === 'BracketRight' ||
        event.key === '[' ||
        event.key === ']')
    ) {
      event.preventDefault()
      event.stopPropagation()
      stepActiveFormat(event.code === 'BracketRight' || event.key === ']' ? 1 : -1)
      return
    }
    const format = resolveChapterFormatByShortcut(event.key)
    if (format) {
      event.preventDefault()
      event.stopPropagation()
      selectFormat(format)
    }
  }
}
const downloadMeta = computed(() => resolveChapterDownloadMeta(activeFormat.value))

const copyLabel = computed(() => (copied.value ? t('mixtape.chaptersCopied') : t('common.copy')))
const chapterLineCount = computed(
  () =>
    sourceText.value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean).length
)
const downloadChaptersTxt = () => {
  const content = draftText.value
  if (!content.trim()) return
  const { filename, mime } = downloadMeta.value
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

const getScrollViewport = (): HTMLElement | undefined => {
  const instance = scrollRef.value?.osInstance?.()
  return instance?.elements?.().viewport as HTMLElement | undefined
}

const resizeChapterText = () => {
  const el = textAreaRef.value
  if (!el) return
  const viewport = getScrollViewport()
  const prevScrollTop = viewport?.scrollTop ?? 0
  const minHeight = Math.max(viewport?.clientHeight || CHAPTER_SCROLL_HEIGHT - 2, 1)
  el.style.height = '0px'
  el.style.height = `${Math.max(el.scrollHeight, minHeight)}px`
  if (viewport) viewport.scrollTop = prevScrollTop
}

const scrollCaretIntoView = () => {
  const el = textAreaRef.value
  const viewport = getScrollViewport()
  if (!el || !viewport) return
  const caret = getTextareaCaretY(el)
  viewport.scrollTop = resolveScrollTopToShowRange(
    viewport.scrollTop,
    viewport.clientHeight,
    caret.top,
    caret.bottom
  )
}

const syncChapterTextLayout = () => {
  resizeChapterText()
  if (textAreaRef.value && textAreaRef.value === document.activeElement) {
    scrollCaretIntoView()
  }
}

const clearCopiedTimer = () => {
  if (!copiedTimer) return
  clearTimeout(copiedTimer)
  copiedTimer = null
}

const writeClipboardText = async (value: string) => {
  try {
    await navigator.clipboard.writeText(value)
  } catch {
    const textarea = document.createElement('textarea')
    textarea.value = value
    textarea.setAttribute('readonly', '')
    textarea.style.position = 'fixed'
    textarea.style.left = '-9999px'
    document.body.appendChild(textarea)
    textarea.select()
    document.execCommand('copy')
    textarea.remove()
  }
}

const copyText = async () => {
  copyFailed.value = false
  try {
    await writeClipboardText(draftText.value)
    copied.value = true
    clearCopiedTimer()
    copiedTimer = setTimeout(() => {
      copied.value = false
      copiedTimer = null
    }, 1600)
  } catch {
    copied.value = false
    copyFailed.value = true
  }
}

const close = () => {
  closeWithAnimation(() => {
    emit('close')
  })
}

watch(
  () => draftText.value,
  () => {
    void nextTick(syncChapterTextLayout)
  }
)

onMounted(() => {
  void nextTick(() => {
    resizeChapterText()
  })
  hotkeys('Esc', scope, () => {
    close()
    return false
  })
  hotkeys('ctrl+s,command+s', scope, () => {
    downloadChaptersTxt()
    return false
  })
  hotkeys('enter', scope, () => {
    void copyText()
    return false
  })
  utils.setHotkeysScpoe(scope)
})

onUnmounted(() => {
  clearCopiedTimer()
  utils.delHotkeysScope(scope)
})
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @keydown="onDialogKeydown"
  >
    <div
      v-dialog-drag="'.dialog-title'"
      class="inner"
      role="dialog"
      aria-modal="true"
      :style="dialogInnerStyle"
    >
      <div class="dialog-title dialog-header">
        <span>{{ t('mixtape.chaptersDialogTitle') }}</span>
      </div>
      <div class="dialog-content">
        <div class="hint-row">
          <div class="hint">{{ t('mixtape.chaptersHint') }}</div>
          <div class="chapter-meta">
            <span v-if="chapterLineCount > 0" class="chapter-count">
              {{ t('mixtape.chaptersLineCount', { count: chapterLineCount }) }}
            </span>
            <BubbleBoxTrigger
              tag="button"
              type="button"
              wrapper-tag="span"
              class="chapter-download-btn"
              data-chapters-download
              :title="t('mixtape.chaptersDownloadTxt') + ' · ' + downloadMeta.filename"
              :shortcut="formatChord('Mod+S')"
              :disabled="!draftText.trim()"
              @click="downloadChaptersTxt"
            >
              {{ t('mixtape.chaptersDownloadTxt') }}
            </BubbleBoxTrigger>
          </div>
        </div>
        <div
          class="chapter-format-row"
          role="group"
          :aria-label="t('mixtape.chaptersFormatLabel')"
          @wheel.prevent="onFormatWheel"
          @keydown="onFormatRowKeydown"
        >
          <button
            v-for="format in chapterFormats"
            :key="format"
            type="button"
            class="chapter-format-btn"
            :class="{ 'is-active': activeFormat === format }"
            :aria-pressed="activeFormat === format"
            :data-chapter-format="format"
            @click="selectFormat(format)"
            @dblclick="selectFormat(format)"
          >
            {{ t('mixtape.chaptersFormat_' + format) }}
          </button>
        </div>
        <OverlayScrollbarsComponent
          ref="scrollRef"
          class="chapter-scroll"
          element="div"
          :options="scrollbarOptions"
          :events="scrollbarEvents"
          defer
        >
          <textarea
            ref="textAreaRef"
            v-model="draftText"
            class="chapter-text selectable"
            spellcheck="false"
            @keyup="scrollCaretIntoView"
          />
        </OverlayScrollbarsComponent>
        <div v-if="copyFailed" class="copy-error">{{ t('mixtape.chaptersCopyFailed') }}</div>
      </div>
      <DialogActionFooter
        :action-label="copyLabel"
        :action-shortcut="formatChord('Mod+Enter')"
        :cancel-label="t('common.close')"
        @confirm="copyText"
        @cancel="close"
      />
    </div>
  </div>
</template>

<style lang="scss" scoped>
.dialog-content {
  padding: 16px 18px 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex: 1 1 auto;
}

.hint-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.hint {
  font-size: 13px;
  line-height: 1.4;
  color: var(--text-secondary);
}

.chapter-meta {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.chapter-count {
  font-size: 11px;
  color: var(--text-weak);
  font-variant-numeric: tabular-nums;
}

:deep(.chapter-download-btn) {
  height: 24px;
  padding: 0 9px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-elev);
  color: var(--text);
  font-size: 11.5px;
  cursor: pointer;

  &:hover:enabled {
    background: var(--hover);
    border-color: var(--accent);
  }

  &:disabled {
    opacity: 0.45;
    cursor: default;
  }
}

.chapter-format-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.chapter-format-btn {
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-elev);
  color: var(--text-secondary);
  font-size: 11px;
  cursor: pointer;

  &:hover {
    background: var(--hover);
    color: var(--text);
  }

  &.is-active {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 16%, var(--bg-elev));
    color: var(--text);
    font-weight: 600;
  }
}

.chapter-scroll {
  height: 280px;
  min-height: 280px;
  overflow: hidden;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 5px;
  background-color: var(--bg-elev);

  &:focus-within {
    border-color: var(--accent);
  }
}

.chapter-text {
  display: block;
  width: 100%;
  min-height: 100%;
  box-sizing: border-box;
  resize: none;
  overflow: hidden;
  padding: 10px 12px;
  border: none;
  background: transparent;
  color: var(--text);
  font-size: 14px;
  line-height: 1.5;
  font-family: inherit;
  white-space: pre-wrap;
  outline: none;
  user-select: text;
  -webkit-user-select: text;
}

.copy-error {
  font-size: 13px;
  color: var(--danger, #d35a5a);
}
</style>
