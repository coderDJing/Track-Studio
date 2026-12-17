<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, provide, ref, useTemplateRef } from 'vue'
import hotkeys from 'hotkeys-js'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import pkg from '../../../../package.json'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { ensureSettingDialogRuntimeDefaults } from './settingDialogRuntimeDefaults'
import {
  settingDialogContextKey,
  type SettingDialogContext,
  type SettingPersist,
  type SettingDialogRuntimeStore
} from './settingDialog/context'
import {
  SETTINGS_BY_ID,
  isSettingAvailable,
  resolveVisibleSettingId,
  type SettingId,
  type SettingsPageId
} from './settingDialog/settingsCatalog'
import { searchSettings } from './settingDialog/useSettingsSearch'
import { useRecentSettings } from './settingDialog/useRecentSettings'
import SettingsSidebar from './settingDialog/SettingsSidebar.vue'
import SettingsSearchResults from './settingDialog/SettingsSearchResults.vue'
import CommonSettingsPage from './settingDialog/CommonSettingsPage.vue'
import GeneralSettingsPage from './settingDialog/GeneralSettingsPage.vue'
import PlayerSettingsPage from './settingDialog/PlayerSettingsPage.vue'
import ShortcutsSettingsPage from './settingDialog/ShortcutsSettingsPage.vue'
import LibrarySettingsPage from './settingDialog/LibrarySettingsPage.vue'
import AnalysisSettingsPage from './settingDialog/AnalysisSettingsPage.vue'
import IntegrationsSettingsPage from './settingDialog/IntegrationsSettingsPage.vue'
import AdvancedSettingsPage from './settingDialog/AdvancedSettingsPage.vue'

const props = defineProps<{
  initialPage?: SettingsPageId
  initialSettingId?: SettingId
}>()

const emits = defineEmits(['cancel'])
const runtime = useRuntimeStore() as SettingDialogRuntimeStore
useConfirmDialogPresence()
const shell = useTemplateRef<HTMLElement>('shell')
const { titleId: uuid, keepTabInDialog } = useScopedDialogFocus(
  shell,
  () => {
    if (searchQuery.value) {
      searchQuery.value = ''
      sidebarRef.value?.focusSearch()
      return
    }
    cancel()
  },
  { focusShell: false }
)

const { dialogVisible, closeWithAnimation } = useDialogTransition()

const activePage = ref<SettingsPageId>(props.initialPage || 'common')
const searchQuery = ref('')
const highlightedSettingId = ref<SettingId | ''>('')
const { recentSettingIds, rememberRecentSetting } = useRecentSettings()
const closeButton = ref<HTMLButtonElement | null>(null)
const resultsRef = ref<InstanceType<typeof SettingsSearchResults> | null>(null)
const sidebarRef = ref<InstanceType<typeof SettingsSidebar> | null>(null)
const contentTop = ref<HTMLElement | null>(null)
const contentScrollRef = ref<InstanceType<typeof OverlayScrollbarsComponent> | null>(null)

let highlightTimer: number | null = null
let pendingScrollId: SettingId | null = null

const isWindowsPlatform = computed(() => runtime.setting.platform === 'win32')
const isDevOrPrerelease = computed(() => {
  if (process.env.NODE_ENV === 'development') return true
  return String(pkg.version || '').includes('-')
})

const searchActive = computed(() => searchQuery.value.trim().length > 0)
const searchResultIds = computed(() =>
  searchSettings(searchQuery.value, {
    setting: runtime.setting,
    isDevOrPrerelease: isDevOrPrerelease.value
  })
)

const isSettingVisible = (settingId: SettingId): boolean => {
  const meta = SETTINGS_BY_ID[settingId]
  if (!meta) return false
  return isSettingAvailable(meta, runtime.setting, {
    isDevOrPrerelease: isDevOrPrerelease.value,
    platform: runtime.setting.platform
  })
}

ensureSettingDialogRuntimeDefaults(runtime)

let pendingSave = Promise.resolve()
const setSetting: SettingPersist = (settingId, changes) => {
  // 等 v-model 把控件的新值写回 runtime 后再落盘，避免 checkbox/radio 的 change
  // 早于 update:modelValue 触发时把旧值写进配置。
  const save = pendingSave.then(async () => {
    await nextTick()
    const result = await window.electron.ipcRenderer.invoke(
      'setSetting',
      JSON.parse(JSON.stringify({ ...runtime.setting, ...changes }))
    )
    if (result?.blocked) {
      if (changes || !settingId) throw new Error(result.reason)
      return
    }
    if (changes) Object.assign(runtime.setting, changes)
    if (settingId) rememberRecentSetting(settingId)
  })
  pendingSave = save.catch(() => {})
  return save
}

type PendingLeaveIntent =
  { kind: 'close' } | { kind: 'page'; page: SettingsPageId } | { kind: 'setting'; id: SettingId }

const beforeLeaveGuards = new Set<() => Promise<boolean> | boolean>()
let disposed = false
let inFlightFlush: Promise<boolean> | null = null
let flushForceOnError = false
let pendingIntent: PendingLeaveIntent | null = null

const registerBeforeLeaveGuard = (guard: () => Promise<boolean> | boolean) => {
  beforeLeaveGuards.add(guard)
  return () => {
    beforeLeaveGuards.delete(guard)
  }
}

const flushActiveSettingPage = async (options?: { forceOnError?: boolean }) => {
  if (options?.forceOnError) flushForceOnError = true
  if (inFlightFlush) return inFlightFlush
  inFlightFlush = (async () => {
    try {
      for (const guard of Array.from(beforeLeaveGuards)) {
        const ok = await guard()
        if (!ok) return false
      }
      return true
    } catch (error) {
      console.error('Failed to flush active setting page before leaving', error)
      return flushForceOnError
    } finally {
      inFlightFlush = null
      flushForceOnError = false
    }
  })()
  return inFlightFlush
}

const applyPendingIntent = (intent: PendingLeaveIntent) => {
  if (intent.kind === 'close') {
    closeWithAnimation(() => {
      emits('cancel')
    })
    return
  }
  if (intent.kind === 'page') {
    activePage.value = intent.page
    searchQuery.value = ''
    scrollToContentTop()
    return
  }
  const meta = SETTINGS_BY_ID[intent.id]
  if (!meta) return
  activePage.value = meta.page
  searchQuery.value = ''
  scheduleScrollToSetting(intent.id)
}

const requestLeaveIntent = (intent: PendingLeaveIntent) => {
  pendingIntent = intent
  const forceOnError = intent.kind === 'close'
  if (inFlightFlush) {
    if (forceOnError) flushForceOnError = true
    return
  }
  void flushActiveSettingPage({ forceOnError }).then((canLeave) => {
    const latest = pendingIntent
    pendingIntent = null
    if (disposed || !canLeave || !latest) return
    applyPendingIntent(latest)
  })
}

const cancel = () => {
  requestLeaveIntent({ kind: 'close' })
}

const closeImmediately = () => {
  pendingIntent = null
  emits('cancel')
}

const handleSearchEscape = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  event.stopPropagation()
  if (event.repeat) return
  if (searchQuery.value) {
    searchQuery.value = ''
    sidebarRef.value?.focusSearch()
    return
  }
  cancel()
}

function handleEditorShortcut(event: KeyboardEvent) {
  if (event.isComposing || hotkeys.getScope() !== uuid) return
  if (event.key === 'Escape') {
    handleSearchEscape(event)
    return
  }
  if (!(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement))
    return
  if (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === 'f'
  ) {
    event.preventDefault()
    event.stopPropagation()
    sidebarRef.value?.focusSearch()
  }
}

const settingsViewport = () => {
  const viewport = contentScrollRef.value?.osInstance()?.elements().viewport
  return viewport instanceof HTMLElement ? viewport : null
}

const scrollToContentTop = () => {
  pendingScrollId = null
  void nextTick(() => {
    window.requestAnimationFrame(() => {
      const viewport = settingsViewport()
      if (viewport) {
        viewport.scrollTop = 0
        return
      }
      contentTop.value?.scrollIntoView({ block: 'start' })
    })
  })
}

const openPage = (page: SettingsPageId) => {
  if (page === activePage.value && !searchQuery.value) {
    if (inFlightFlush) pendingIntent = null
    return
  }
  requestLeaveIntent({ kind: 'page', page })
}

// 设置页滚动条是延迟初始化的。直接 scrollIntoView 会滚在它接管之前，随后被重置回顶部。
const scrollSettingAnchorIntoView = (settingId: SettingId) => {
  const viewport = settingsViewport()
  const element = viewport?.querySelector(`[data-setting-id="${settingId}"]`)
  if (!viewport || !(element instanceof HTMLElement) || viewport.clientHeight <= 0) return false
  const hostRect = viewport.getBoundingClientRect()
  if (!viewport.offsetHeight || !hostRect.height) return false
  const controls = element.querySelectorAll<HTMLElement>(
    'input:not([type="hidden"]), textarea, select, button, [tabindex]'
  )
  const available = Array.from(controls).filter(
    (control) =>
      control.tabIndex >= 0 &&
      !control.matches(':disabled, [aria-disabled="true"]') &&
      control.getClientRects().length > 0
  )
  const field =
    available.find((control) => control.matches('input.settings-text-input, textarea')) ||
    available[0]
  const anchor = field || element
  const scale = hostRect.height / viewport.offsetHeight
  const anchorRect = anchor.getBoundingClientRect()
  const anchorCenter = (anchorRect.top + anchorRect.bottom) / 2
  const visibleCenter = hostRect.top + (viewport.clientHeight * scale) / 2
  viewport.scrollTop += (anchorCenter - visibleCenter) / scale
  if (!field) element.tabIndex = -1
  anchor.focus({ preventScroll: true })
  if (field instanceof HTMLInputElement && field.type === 'number') field.select()
  return true
}

const scheduleScrollToSetting = (settingId: SettingId) => {
  pendingScrollId = settingId
  const attempt = (remaining: number) => {
    if (pendingScrollId !== settingId) return
    if (scrollSettingAnchorIntoView(settingId)) {
      highlightSetting(settingId)
      pendingScrollId = null
      return
    }
    if (remaining <= 0) return
    window.requestAnimationFrame(() => attempt(remaining - 1))
  }
  void nextTick(() => {
    window.requestAnimationFrame(() => attempt(40))
  })
}

const retryPendingSettingScroll = () => {
  if (!pendingScrollId) return
  scheduleScrollToSetting(pendingScrollId)
}

const highlightSetting = (settingId: SettingId) => {
  highlightedSettingId.value = settingId
  if (highlightTimer !== null) {
    window.clearTimeout(highlightTimer)
  }
  highlightTimer = window.setTimeout(() => {
    highlightedSettingId.value = ''
    highlightTimer = null
  }, 1500)
}

const navigateToSetting = (settingId: SettingId) => {
  const targetId = resolveVisibleSettingId(settingId, runtime.setting, {
    isDevOrPrerelease: isDevOrPrerelease.value,
    platform: runtime.setting.platform
  })
  const meta = SETTINGS_BY_ID[targetId]
  if (!meta) return

  if (meta.page !== activePage.value || inFlightFlush) {
    requestLeaveIntent({ kind: 'setting', id: targetId })
    return
  }
  applyPendingIntent({ kind: 'setting', id: targetId })
}

const pageComponents = {
  common: CommonSettingsPage,
  general: GeneralSettingsPage,
  player: PlayerSettingsPage,
  shortcuts: ShortcutsSettingsPage,
  library: LibrarySettingsPage,
  analysis: AnalysisSettingsPage,
  integrations: IntegrationsSettingsPage,
  advanced: AdvancedSettingsPage
} as const

const activePageComponent = computed(() => pageComponents[activePage.value])

onMounted(() => {
  hotkeys('Esc', uuid, handleSearchEscape)
  hotkeys('ctrl+f,meta+f', uuid, (event) => {
    event.preventDefault()
    sidebarRef.value?.focusSearch()
  })

  sidebarRef.value?.focusSearch()
  if (props.initialSettingId) navigateToSetting(props.initialSettingId)
})

onUnmounted(() => {
  disposed = true
  pendingIntent = null
  pendingScrollId = null
  if (highlightTimer !== null) {
    window.clearTimeout(highlightTimer)
  }
})

const settingDialogContext: SettingDialogContext = {
  dialogVisible,
  runtime,
  cancel,
  closeImmediately,
  setSetting,
  activePage,
  searchQuery,
  openPage,
  navigateToSetting,
  registerBeforeLeaveGuard,
  highlightedSettingId,
  recentSettingIds,
  isSettingVisible,
  isWindowsPlatform,
  isDevOrPrerelease
}

provide(settingDialogContextKey, settingDialogContext)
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
      class="inner settings-shell"
      tabindex="-1"
      @keydown="handleEditorShortcut"
      @keydown.tab.capture="keepTabInDialog"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="uuid"
    >
      <div class="dialog-title dialog-header">
        <span :id="uuid">{{ t('settings.shell.title') }}</span>
      </div>

      <div class="settings-layout">
        <SettingsSidebar
          ref="sidebarRef"
          v-model:search-query="searchQuery"
          :active-page="activePage"
          :search-active="searchActive"
          @open-page="openPage"
          @search-result="resultsRef?.selectFirst($event)"
          @previous-control="closeButton?.focus()"
        />

        <OverlayScrollbarsComponent
          ref="contentScrollRef"
          :options="{
            scrollbars: {
              autoHide: 'leave' as const,
              autoHideDelay: 50,
              clickScroll: true
            } as const,
            overflow: {
              x: 'hidden',
              y: 'scroll'
            } as const
          }"
          element="div"
          class="settings-content"
          defer
          @os-initialized="retryPendingSettingScroll"
        >
          <div ref="contentTop" class="settings-content__top"></div>
          <SettingsSearchResults
            ref="resultsRef"
            v-if="searchActive"
            :query="searchQuery"
            :result-ids="searchResultIds"
            @focus-search="sidebarRef?.focusSearch()"
          />
          <component :is="activePageComponent" :key="activePage" v-show="!searchActive" />
        </OverlayScrollbarsComponent>
      </div>

      <div class="dialog-footer settings-footer">
        <button
          ref="closeButton"
          type="button"
          class="button"
          @keydown.tab.exact.prevent="sidebarRef?.focusSearch()"
          @click="cancel"
        >
          {{ t('common.close') }} <kbd aria-hidden="true">Esc</kbd>
        </button>
      </div>
    </div>
  </div>
</template>

<style lang="scss" src="./settingDialog.scss"></style>
