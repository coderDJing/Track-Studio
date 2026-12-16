<script setup lang="ts">
defineOptions({ inheritAttrs: false })
import logoAsset from '@renderer/assets/logo.png?asset'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { ref, computed, onUnmounted, watch } from 'vue'
import menuComponent from './menu.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import SearchFocusShortcutHints from '@renderer/components/SearchFocusShortcutHints.vue'
import confirm from '@renderer/components/confirmDialog'
import { openNewSongsImport } from '@renderer/utils/newSongsImport'
import { t } from '@renderer/utils/translate'
import hotkeys from 'hotkeys-js'
import pkg from '../../../../package.json'
import {
  WINDOW_SCREENSHOT_SHORTCUT,
  isWindowScreenshotFeatureAvailable
} from '@shared/windowScreenshotFeature'
import { PRODUCT_DISPLAY_NAME } from '@shared/productBrand'

const logo = logoAsset
type MenuItem = {
  name: string
  shortcutKey?: string
  i18nParams?: Record<string, unknown>
  action?: string
  checked?: boolean
}

type MenuConfig = {
  name: string
  subMenu: MenuItem[][]
  directAction?: string
  disabled?: boolean
}

const props = withDefaults(
  defineProps<{
    controlPrefix?: string
    maxEventChannel?: string
    titleText?: string
    menuOverride?: MenuConfig[]
    enableMenuHotkeys?: boolean
    hideLogo?: boolean
  }>(),
  {
    controlPrefix: '',
    maxEventChannel: 'mainWin-max',
    titleText: '',
    menuOverride: undefined,
    enableMenuHotkeys: true,
    hideLogo: false
  }
)

const emit = defineEmits(['openDialog'])
const resolveChannel = (action: 'maximize' | 'minimize' | 'close') => {
  if (props.controlPrefix) return `${props.controlPrefix}-toggle-${action}`
  return `toggle-${action}`
}
const titleMeta = computed(() => {
  const custom = String(props.titleText || '').trim()
  const title = custom || `${PRODUCT_DISPLAY_NAME} - ${t('app.name')}`
  const matched = title.match(/^(.*?)(?:\s*)\[dev:([^\]]+)\]\s*$/i)
  if (!matched) {
    return {
      full: title,
      base: title,
      devLabel: '',
      instance: ''
    }
  }
  return {
    full: title,
    base: String(matched[1] || '').trim(),
    devLabel: 'dev:',
    instance: String(matched[2] || '').trim()
  }
})
const showLogo = computed(() => runtime.platform !== 'Mac' && !props.hideLogo)

const toggleMaximize = () => {
  window.electron.ipcRenderer.send(resolveChannel('maximize'))
}

const toggleMinimize = () => {
  window.electron.ipcRenderer.send(resolveChannel('minimize'))
}

let isExitProgressingConfirmOpen = false
const toggleClose = async () => {
  if (!props.controlPrefix) {
    emit('openDialog', 'menu.exit')
    return
  }
  if (runtime.isProgressing) {
    if (isExitProgressingConfirmOpen) return
    isExitProgressingConfirmOpen = true
    try {
      const result = await confirm({
        title: t('common.exit'),
        content: [t('import.exitWhileTask'), t('import.exitWhileTaskDetail')],
        confirmText: t('import.exitAndAbandonTask'),
        cancelText: t('common.cancel'),
        destructive: true,
        innerHeight: 240
      })
      if (result !== 'confirm') return
    } finally {
      isExitProgressingConfirmOpen = false
    }
  }
  window.electron.ipcRenderer.send(resolveChannel('close'))
}
const runtime = useRuntimeStore()

const handleWindowMaxEvent = (_event: unknown, bool: boolean) => {
  runtime.isWindowMaximized = bool
}
window.electron.ipcRenderer.on(props.maxEventChannel, handleWindowMaxEvent)

type Menu = {
  name: string
  show: boolean
  subMenu: MenuItem[][]
  directAction?: string
  disabled?: boolean
}

const isDevMode = computed(() => process.env.NODE_ENV === 'development')
const isWindowScreenshotFeatureVisible = computed(() =>
  isWindowScreenshotFeatureAvailable({
    platform: runtime.setting?.platform || '',
    isDev: isDevMode.value,
    version: String(pkg.version || '')
  })
)
const isWindowScreenshotShortcutEnabled = computed(
  () => runtime.setting.enableWindowScreenshotShortcut !== false
)
const analysisRuntimeBusy = computed(() => {
  const status = runtime.analysisRuntime.state.status
  return status === 'downloading' || status === 'extracting'
})

const buildMenuArr = (configs: MenuConfig[]): Menu[] => {
  return configs.map((item) => ({
    name: item.name,
    show: false,
    subMenu: item.subMenu || [],
    directAction: item.directAction,
    disabled: Boolean(item.disabled)
  }))
}

const defaultMenuConfigs = computed<MenuConfig[]>(() => {
  const librarySetupActive = runtime.librarySetupActive
  const helpSubMenu: MenuItem[][] = [
    [{ name: 'menu.visitGithub', shortcutKey: 'F1' }, { name: 'menu.visitWebsite' }],
    [
      { name: 'menu.checkUpdate' },
      ...(!librarySetupActive && !runtime.analysisRuntime.available && !analysisRuntimeBusy.value
        ? [{ name: 'menu.downloadAnalysisRuntime', action: 'download-analysis-runtime' }]
        : []),
      { name: 'menu.openLog', action: 'open-log' },
      { name: 'menu.showLogInFolder', action: 'show-log-in-folder' },
      { name: 'menu.whatsNew' },
      { name: 'menu.thirdPartyNotices' },
      { name: 'menu.about' }
    ],
    ...(isWindowScreenshotFeatureVisible.value
      ? [
          [
            {
              name: 'menu.enableWindowScreenshotShortcut',
              action: 'toggle-window-screenshot-shortcut',
              shortcutKey: WINDOW_SCREENSHOT_SHORTCUT,
              checked: isWindowScreenshotShortcutEnabled.value
            }
          ]
        ]
      : []),
    ...(!librarySetupActive && isDevMode.value
      ? [
          [
            { name: 'menu.startSongListTrace', action: 'dev-songlist-trace-start' },
            { name: 'menu.stopSongListTrace', action: 'dev-songlist-trace-stop' }
          ]
        ]
      : [])
  ]
  return [
    {
      name: 'menu.file',
      disabled: librarySetupActive,
      subMenu: [
        [
          {
            name: 'library.importNewTracks',
            shortcutKey: 'Alt+Q',
            i18nParams: { libraryTypeKey: 'library.filter' },
            action: 'import-new-filter'
          },
          {
            name: 'library.importNewTracks',
            shortcutKey: 'Alt+E',
            i18nParams: { libraryTypeKey: 'library.curated' },
            action: 'import-new-curated'
          }
        ],
        [{ name: 'menu.globalSongSearch', shortcutKey: 'Ctrl,Ctrl' }],
        [{ name: 'menu.formatConversionTool' }],
        [{ name: 'fingerprints.manualAdd', action: 'manual-add-fingerprint' }],
        [{ name: 'menu.exit', action: 'exit' }]
      ]
    },
    {
      name: 'menu.migration',
      disabled: librarySetupActive,
      subMenu: [
        [{ name: 'fingerprints.exportDatabase' }, { name: 'fingerprints.importDatabase' }],
        [
          { name: 'migration.mergeLibrary', action: 'library-merge' },
          { name: 'migration.mergeCuratedLibrary', action: 'curated-library-merge' }
        ],
        [{ name: 'migration.moveLibrary', action: 'library-relocate' }]
      ]
    },
    {
      name: 'menu.cloudSync',
      disabled: librarySetupActive,
      subMenu: [
        [
          { name: 'cloudSync.syncFingerprints' },
          { name: 'cloudSync.syncCuratedLibrary' },
          { name: 'cloudSync.syncSetLibrary' }
        ],
        [{ name: 'cloudSync.settings' }]
      ]
    },
    {
      name: 'menu.help',
      subMenu: helpSubMenu
    }
  ]
})

const resolvedMenuConfigs = computed<MenuConfig[]>(() => {
  if (Array.isArray(props.menuOverride) && props.menuOverride.length > 0) {
    return props.menuOverride
  }
  return defaultMenuConfigs.value
})

const menuArr = ref<Menu[]>(buildMenuArr(resolvedMenuConfigs.value))

watch(
  resolvedMenuConfigs,
  (nextConfigs) => {
    const openMenuName = menuArr.value.find((item) => item.show)?.name || ''
    menuArr.value = buildMenuArr(nextConfigs).map((item) => ({
      ...item,
      show: item.name === openMenuName
    }))
  },
  { deep: true }
)

const openMenuByName = (menuName: string) => {
  menuArr.value.forEach((item) => {
    if (item.name === menuName && !item.disabled) {
      item.show = true
    }
  })
}
const handleAltFile = () => openMenuByName('menu.file')
const handleAltMigration = () => openMenuByName('menu.migration')
const handleAltCloudSync = () => openMenuByName('menu.cloudSync')
const handleAltHelp = () => openMenuByName('menu.help')
const handleAltImportFilter = () => {
  if (runtime.librarySetupActive) return
  void openNewSongsImport('FilterLibrary')
}
const handleAltImportCurated = () => {
  if (runtime.librarySetupActive) return
  void openNewSongsImport('CuratedLibrary')
}

if (props.enableMenuHotkeys) {
  hotkeys('alt+f', 'windowGlobal', handleAltFile)
  hotkeys('alt+g', 'windowGlobal', handleAltMigration)
  hotkeys('alt+c', 'windowGlobal', handleAltCloudSync)
  hotkeys('alt+h', 'windowGlobal', handleAltHelp)
  hotkeys('alt+q', 'windowGlobal', handleAltImportFilter)
  hotkeys('alt+e', 'windowGlobal', handleAltImportCurated)
}

onUnmounted(() => {
  window.electron.ipcRenderer.removeListener(props.maxEventChannel, handleWindowMaxEvent)
  if (props.enableMenuHotkeys) {
    hotkeys.unbind('alt+f', 'windowGlobal', handleAltFile)
    hotkeys.unbind('alt+g', 'windowGlobal', handleAltMigration)
    hotkeys.unbind('alt+c', 'windowGlobal', handleAltCloudSync)
    hotkeys.unbind('alt+h', 'windowGlobal', handleAltHelp)
    hotkeys.unbind('alt+q', 'windowGlobal', handleAltImportFilter)
    hotkeys.unbind('alt+e', 'windowGlobal', handleAltImportCurated)
  }
})
const menuTriggerRefs = ref<Record<string, HTMLElement | null>>({})
const setMenuTriggerRef = (name: string, el: unknown) => {
  menuTriggerRefs.value[name] = el instanceof HTMLElement ? el : null
}

const menuClick = (item: Menu) => {
  if (item.disabled) return
  if (item.directAction) {
    menuArr.value.forEach((menuItem) => {
      menuItem.show = false
    })
    emit('openDialog', item.directAction)
    return
  }
  const nextShow = !item.show
  menuArr.value.forEach((menuItem) => {
    menuItem.show = false
  })
  item.show = nextShow
}
const menuButtonClick = async (item: MenuItem) => {
  if (
    item.name === 'library.importNewTracks' ||
    item.name === 'fingerprints.manualAdd' ||
    item.name === 'fingerprints.exportDatabase' ||
    item.name === 'fingerprints.importDatabase'
  ) {
    if (runtime.isProgressing) {
      await confirm({
        title: t('dialog.hint'),
        content: [t('import.waitForTask')],
        confirmShow: false
      })
      return
    }
    if (item.action === 'import-new-filter') {
      await openNewSongsImport('FilterLibrary')
      return
    } else if (item.action === 'import-new-curated') {
      await openNewSongsImport('CuratedLibrary')
      return
    }
  }
  if (item.action === 'toggle-window-screenshot-shortcut') {
    const previousEnabled = runtime.setting.enableWindowScreenshotShortcut !== false
    runtime.setting.enableWindowScreenshotShortcut = !previousEnabled
    try {
      await window.electron.ipcRenderer.invoke(
        'setSetting',
        JSON.parse(JSON.stringify(runtime.setting))
      )
    } catch (error) {
      runtime.setting.enableWindowScreenshotShortcut = previousEnabled
      console.error('[window-screenshot] update setting failed', error)
    }
    return
  }
  if (item.action === 'open-log') {
    window.electron.ipcRenderer.send('openLog')
    return
  }
  if (item.action === 'show-log-in-folder') {
    window.electron.ipcRenderer.send('showLogInFolder')
    return
  }
  if (item.action === 'library-merge') {
    await window.electron.ipcRenderer.invoke('library-merge:run-from-menu', { scope: 'full' })
    return
  }
  if (item.action === 'curated-library-merge') {
    await window.electron.ipcRenderer.invoke('library-merge:run-from-menu', { scope: 'curated' })
    return
  }
  if (item.action === 'library-relocate') {
    await window.electron.ipcRenderer.invoke('library-relocate:run-from-menu')
    return
  }
  if (item.action === 'download-analysis-runtime') {
    emit('openDialog', 'menu.downloadAnalysisRuntime')
    return
  }
  if (item.action === 'dev-songlist-trace-start') {
    emit('openDialog', 'menu.startSongListTrace')
    return
  }
  if (item.action === 'dev-songlist-trace-stop') {
    emit('openDialog', 'menu.stopSongListTrace')
    return
  }
  emit('openDialog', item.name)
}

const switchMenu = (direction: 'next' | 'prev', menuName: string) => {
  const total = menuArr.value.length
  let index = menuArr.value.findIndex((item) => item.name === menuName)
  if (index < 0 || total === 0) return
  for (let i = 0; i < total; i++) {
    if (direction === 'next') {
      index = index === total - 1 ? 0 : index + 1
    } else {
      index = index === 0 ? total - 1 : index - 1
    }
    if (!menuArr.value[index].disabled) {
      menuArr.value[index].show = true
      return
    }
  }
}
const titleMenuButtonMouseEnter = (item: Menu) => {
  if (item.disabled) return
  if (item.directAction) return
  if (menuArr.value.findIndex((item) => item.show === true) === -1) {
    return
  }
  item.show = true
}
</script>
<template>
  <SearchFocusShortcutHints />
  <div class="title unselectable">
    <span class="title__main">{{ titleMeta.base }}</span>
    <span v-if="titleMeta.instance" class="title__dev-badge">
      <span class="title__dev-label">{{ titleMeta.devLabel }}</span>
      <span class="title__dev-instance">{{ titleMeta.instance }}</span>
    </span>
  </div>
  <div class="titleComponent unselectable" v-bind="$attrs">
    <div
      v-if="showLogo"
      style="
        z-index: 1;
        padding-left: 10px;
        display: flex;
        justify-content: center;
        align-items: center;
      "
    >
      <img :src="logo" style="width: 20px" :draggable="false" class="theme-icon" />
    </div>
    <template v-if="runtime.platform !== 'Mac'">
      <div v-for="item in menuArr" :key="item.name" style="z-index: 1; padding-left: 5px">
        <button
          :ref="(el) => setMenuTriggerRef(item.name, el)"
          type="button"
          role="menuitem"
          class="functionButton"
          :class="{
            functionButtonHover: item.show,
            functionButtonDisabled: item.disabled
          }"
          :disabled="item.disabled"
          :aria-expanded="!item.directAction && item.subMenu.length > 0 ? item.show : undefined"
          :aria-haspopup="!item.directAction && item.subMenu.length > 0 ? 'menu' : undefined"
          @click.stop="menuClick(item)"
          @mouseenter="titleMenuButtonMouseEnter(item)"
        >
          {{ t(item.name) }}
        </button>
        <menuComponent
          v-if="!item.directAction && item.subMenu.length > 0"
          v-model="item.show"
          :menu-arr="item.subMenu"
          :menu-name="item.name"
          :trigger-el="menuTriggerRefs[item.name] || null"
          @menu-button-click="menuButtonClick"
          @switch-menu="switchMenu"
        ></menuComponent>
      </div>
    </template>
    <div class="canDrag title-drag">
      <div v-if="$slots.meta" class="title-meta">
        <slot name="meta" />
      </div>
      <div v-if="$slots.rightExtra" class="title-right-extra canNotDrag">
        <slot name="rightExtra" />
      </div>
    </div>
    <div v-if="runtime.platform !== 'Mac'" class="window-controls-space"></div>
    <Teleport to="body">
      <div v-if="runtime.platform !== 'Mac'" class="window-controls">
        <bubbleBoxTrigger
          tag="button"
          type="button"
          class="rightIcon"
          :title="t('common.windowMinimize')"
          :aria-label="t('common.windowMinimize')"
          @click="toggleMinimize()"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <line
              x1="4"
              y1="8"
              x2="12"
              y2="8"
              stroke="currentColor"
              stroke-width="1.2"
              stroke-linecap="round"
            />
          </svg>
        </bubbleBoxTrigger>
        <bubbleBoxTrigger
          tag="button"
          type="button"
          class="rightIcon"
          :title="t(runtime.isWindowMaximized ? 'common.windowRestore' : 'common.windowMaximize')"
          :aria-label="
            t(runtime.isWindowMaximized ? 'common.windowRestore' : 'common.windowMaximize')
          "
          @click="toggleMaximize()"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.2"
            aria-hidden="true"
          >
            <template v-if="runtime.isWindowMaximized">
              <rect x="5.5" y="5.5" width="7" height="7" rx="1" />
              <path d="M8.5 5.5V4.5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-1" />
            </template>
            <rect v-else x="3.5" y="3.5" width="9" height="9" rx="1.5" />
          </svg>
        </bubbleBoxTrigger>
        <bubbleBoxTrigger
          tag="button"
          type="button"
          class="rightIcon closeIcon"
          :title="t('common.close')"
          :aria-label="t('common.close')"
          @click="toggleClose()"
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 15 15"
            xmlns="http://www.w3.org/2000/svg"
            fill="currentColor"
            aria-hidden="true"
          >
            <path
              fill-rule="evenodd"
              clip-rule="evenodd"
              d="M7.116 8l-4.558 4.558.884.884L8 8.884l4.558 4.558.884-.884L8.884 8l4.558-4.558-.884-.884L8 7.116 3.442 2.558l-.884.884L7.116 8z"
            />
          </svg>
        </bubbleBoxTrigger>
      </div>
    </Teleport>
  </div>
</template>
<style lang="scss" scoped>
.functionButton {
  height: 22px;
  line-height: 22px;
  padding: 0 5px;
  border: 0;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: 12px;
  border-radius: 5px;
  cursor: pointer;

  &:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -1px;
  }
}

.functionButton:hover {
  background-color: var(--hover);
}

.functionButtonHover {
  background-color: var(--hover);
}

.functionButtonDisabled {
  opacity: 0.5;
  cursor: not-allowed;
  pointer-events: none;
}

.title {
  position: absolute;
  width: 100%;
  height: 34px;
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 10px;
  background-color: var(--bg-chrome);
  z-index: 0;
  font-size: 12px;
  font-weight: 400;
  color: var(--text-weak);
  border-bottom: 1px solid var(--border);

  .title__main {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .title__dev-badge {
    display: inline-flex;
    align-items: baseline;
    gap: 7px;
    line-height: 1;
    flex-shrink: 0;
  }

  .title__dev-label {
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.04em;
    color: inherit;
  }

  .title__dev-instance {
    font-size: 15px;
    font-weight: 800;
    letter-spacing: 0.02em;
    color: inherit;
  }
}

.titleComponent {
  position: relative;
  z-index: var(--z-title-bar);
  width: 100vw;
  height: 35px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 13px;
  box-sizing: border-box;

  .title-drag {
    flex-grow: 1;
    height: 35px;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    padding: 0 12px 0 8px;
    min-width: 0;
  }

  .title-meta {
    font-size: 12px;
    color: var(--text-weak);
    max-width: 60%;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    pointer-events: none;
  }

  .title-right-extra {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-shrink: 0;
    margin-left: 10px;
  }
}

.window-controls-space {
  width: 141px;
  flex-shrink: 0;
}

.window-controls {
  position: fixed;
  top: 0;
  right: 0;
  z-index: 95;
  display: flex;
  background: var(--bg-chrome);
  border-bottom: 1px solid var(--border);

  .rightIcon {
    position: relative;
    border: 0;
    padding: 0;
    background: transparent;
    color: var(--text-weak);
    width: 47px;
    display: flex;
    justify-content: center;
    align-items: center;
    height: 34px;
    cursor: pointer;
    transition:
      background-color 0.15s ease,
      color 0.15s ease;
  }

  .rightIcon:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -2px;
  }

  .rightIcon::after {
    content: '';
    position: absolute;
    inset: 0;
    background: rgba(0, 0, 0, 0.45);
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.24s ease;
  }

  .rightIcon:hover {
    background-color: var(--hover);
  }

  .closeIcon {
    color: var(--text-weak);
  }

  .closeIcon:hover {
    color: #ffffff;
    background-color: #c42b1c;
  }
}
</style>
