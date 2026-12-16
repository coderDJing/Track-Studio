import { computed, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import hotkeys from 'hotkeys-js'
import type {
  ShortcutChangeResult,
  ShortcutRegistrationFailure
} from '@shared/playerGlobalShortcuts'
import confirmDialog from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import { runDialogShortcut } from '@renderer/utils/runDialogShortcut'
import utils from '@renderer/utils/utils'
import { useConfirmDialogPresence } from './useConfirmDialogPresence'
import { useDialogTransition } from './useDialogTransition'

type ShortcutDialogOptions = {
  scope: string
  submit: () => Promise<ShortcutChangeResult>
  onConfirm: () => void
  onCancel: () => void
  capture: (event: KeyboardEvent) => void
  beforeTab?: (event: KeyboardEvent) => void
  canConfirm?: () => boolean
  modifierMode?: boolean
}

export function useShortcutDialogControls(options: ShortcutDialogOptions) {
  useConfirmDialogPresence()
  const dialog = useTemplateRef<HTMLElement>('shortcutDialog')
  const opener = typeof document !== 'undefined' ? document.activeElement : null
  const saving = ref(false)
  const closing = ref(false)
  const errorDialogOpen = ref(false)
  const locked = computed(() => saving.value || closing.value)
  const { dialogVisible, closeWithAnimation } = useDialogTransition()
  const focusDialog = () => dialog.value?.focus({ preventScroll: true })

  function handleWindowKeyDown(event: KeyboardEvent) {
    if (errorDialogOpen.value || hotkeys.getScope() !== options.scope) return
    if (dialog.value && event.target instanceof Node && dialog.value.contains(event.target)) return
    handleKeyDown(event)
  }

  onMounted(() => {
    utils.setHotkeysScpoe(options.scope)
    window.addEventListener('keydown', handleWindowKeyDown, true)
    focusDialog()
  })
  onUnmounted(() => {
    window.removeEventListener('keydown', handleWindowKeyDown, true)
    utils.delHotkeysScope(options.scope)
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
  })

  function close(confirmed: boolean) {
    closing.value = true
    closeWithAnimation(confirmed ? options.onConfirm : options.onCancel)
  }

  async function showError(result: ShortcutRegistrationFailure) {
    const content =
      result.reason === 'invalid' && options.modifierMode
        ? [t('shortcuts.seekPercentModifierInvalid')]
        : [
            t(
              result.reason === 'save'
                ? 'shortcuts.shortcutSaveFailed'
                : 'shortcuts.shortcutSetFailed'
            )
          ]
    if (result.accelerator) {
      content.push(t('shortcuts.shortcutConflictKey', { accelerator: result.accelerator }))
    }
    if (result.reason === 'invalid' || result.reason === 'conflict') {
      if (!options.modifierMode || result.reason !== 'invalid') {
        content.push(t('shortcuts.tryOtherCombinations'))
      }
    }
    errorDialogOpen.value = true
    try {
      await confirmDialog({ title: t('common.error'), content, confirmShow: false })
    } finally {
      errorDialogOpen.value = false
    }
  }

  async function confirm() {
    if (locked.value || options.canConfirm?.() === false) return
    saving.value = true
    focusDialog()
    try {
      const result = await options
        .submit()
        .catch(() => ({ success: false as const, reason: 'save' as const }))
      if (result.success) close(true)
      else await showError(result)
    } finally {
      saving.value = false
      if (!closing.value) focusDialog()
    }
  }

  function cancel() {
    if (!locked.value) close(false)
  }

  function cycleButtons(event: KeyboardEvent) {
    event.preventDefault()
    event.stopPropagation()
    if (locked.value) return
    options.beforeTab?.(event)
    const buttons = Array.from(
      dialog.value?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? []
    )
    if (!buttons.length) return
    const current = buttons.findIndex((button) => button === document.activeElement)
    const step = event.shiftKey ? -1 : 1
    const next =
      current < 0
        ? event.shiftKey
          ? buttons.length - 1
          : 0
        : (current + step + buttons.length) % buttons.length
    buttons[next].focus()
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
    const hasPrimaryModifier = event.ctrlKey || event.altKey || event.metaKey
    if (event.key === 'Tab' && !hasPrimaryModifier) cycleButtons(event)
    else if (event.key === 'Escape' && !hasPrimaryModifier && !event.shiftKey)
      runDialogShortcut(event, cancel)
    else if (event.key === 'Enter' && !hasPrimaryModifier && !event.shiftKey)
      runDialogShortcut(event, () => void confirm())
    else if (!locked.value && !event.repeat && !event.getModifierState('AltGraph')) {
      options.capture(event)
      if (event.defaultPrevented) event.stopPropagation()
    }
  }

  return {
    dialog,
    dialogVisible,
    errorDialogOpen,
    locked,
    saving,
    confirm,
    cancel,
    focusDialog,
    handleKeyDown
  }
}
