<script setup lang="ts">
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { computed, watch, ref, PropType, onMounted, onUnmounted, nextTick } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { v4 as uuidV4 } from 'uuid'
import hotkeys from 'hotkeys-js'
import utils from '@renderer/utils/utils'
import ContextMenuIcon from './ContextMenuIcon.vue'
import bubbleBoxTrigger from './bubbleBoxTrigger.vue'
import confirm from './confirmDialog'
import { keepTabInContainer } from '@renderer/composables/useDialogFocus'
import type { ContextMenuAction } from './contextMenuIcons'
import { t } from '@renderer/utils/translate'
import { ISongsAreaColumn } from '../../../types/globals'
import { resolveContextMenuPoint } from '@renderer/utils/contextMenuPosition'
import { SONG_ENERGY_ANALYSIS_SCORE_KEYS } from '@shared/songEnergy'
const uuid = uuidV4()
const runtime = useRuntimeStore()
const menuRef = ref<HTMLDivElement | null>(null)
let scopeActive = false
let opener: HTMLElement | null = null
let pendingRestoreFocus = false

const ENERGY_COLUMN_KEYS = new Set<string>(['energyScore', ...SONG_ENERGY_ANALYSIS_SCORE_KEYS])
const COMMON_COLUMN_KEYS = new Set([
  'index',
  'cover',
  'waveformPreview',
  'title',
  'neteaseDownloadStatus',
  'artist',
  'duration',
  'bpm',
  'key',
  'rating',
  'color'
])

const emits = defineEmits(['update:modelValue', 'colMenuHandleClick', 'reset-to-shared-settings'])
watch(
  () => runtime.activeMenuUUID,
  (val) => {
    if (val !== uuid) {
      emits('update:modelValue', false)
    }
  }
)
const props = defineProps({
  showResetToSharedSettings: Boolean,
  resetSettingsLabelKey: {
    type: String as PropType<ContextMenuAction>,
    default: 'tracks.resetIndependentListSettings'
  },
  columnData: {
    type: Array as PropType<ISongsAreaColumn[]>,
    required: true
  },
  modelValue: {
    type: Boolean,
    required: true
  },
  clickEvent: {
    type: Object as PropType<MouseEvent | null>,
    default: null
  }
})

const groupedColumns = computed(() => {
  const groups = [
    { id: 'common', label: 'columns.columnMenuCommon', keys: COMMON_COLUMN_KEYS },
    { id: 'energy', label: 'columns.columnMenuEnergy', keys: ENERGY_COLUMN_KEYS },
    { id: 'details', label: 'columns.columnMenuDetails', keys: null }
  ]
  return groups
    .map((group) => ({
      ...group,
      columns: props.columnData.filter((column) =>
        group.keys
          ? group.keys.has(column.key)
          : !COMMON_COLUMN_KEYS.has(column.key) && !ENERGY_COLUMN_KEYS.has(column.key)
      )
    }))
    .filter((group) => group.columns.length > 0)
})

const visibleColumnCount = computed(() => props.columnData.filter((column) => column.show).length)

const isLastVisible = (item: ISongsAreaColumn) => visibleColumnCount.value <= 1 && item.show

const getColumnButtonTooltip = (item: ISongsAreaColumn) => {
  if (isLastVisible(item)) {
    return item.filterActive
      ? `${t('columns.keepAtLeastOneColumn')} · ${t('columns.columnFilterActiveHint')}`
      : t('columns.keepAtLeastOneColumn')
  }
  if (item.filterActive) {
    return `${t(item.columnName)} · ${t(
      item.show ? 'columns.columnFilterActiveHint' : 'columns.columnFilterActiveHiddenHint'
    )}`
  }
  return ''
}

const activateMenuSession = () => {
  if (scopeActive) return
  const focused = document.activeElement
  opener = focused instanceof HTMLElement ? focused : null
  hotkeys('esc', uuid, (event) => {
    if (event.isComposing || event.keyCode === 229 || event.repeat) return
    closeMenu(true)
    return false
  })
  utils.setHotkeysScpoe(uuid)
  window.addEventListener('resize', updateMenuPosition)
  scopeActive = true
}

const deactivateMenuSession = (restoreFocus = false) => {
  if (scopeActive) {
    hotkeys.unbind('esc', uuid)
    utils.delHotkeysScope(uuid)
    window.removeEventListener('resize', updateMenuPosition)
    scopeActive = false
  }
  if (restoreFocus) {
    const focused = document.activeElement
    if (
      (!focused || focused === document.body || menuRef.value?.contains(focused)) &&
      opener?.isConnected
    ) {
      opener.focus({ preventScroll: true })
    }
  }
  opener = null
}

watch(
  () => props.modelValue,
  (visible) => {
    if (visible) {
      pendingRestoreFocus = false
      runtime.activeMenuUUID = uuid
      positionLeft.value = -9999
      positionTop.value = -9999
      activateMenuSession()
      void updateMenuPosition().then(() => {
        if (props.modelValue) {
          menuRef.value?.focus({ preventScroll: true })
        }
      })
    } else {
      const shouldRestore = pendingRestoreFocus
      pendingRestoreFocus = false
      deactivateMenuSession(shouldRestore)
    }
  }
)
const menuButtonClick = (item: ISongsAreaColumn) => {
  if (isLastVisible(item)) {
    return
  }
  emits('colMenuHandleClick', item)
}

const closeMenu = (restoreFocus = false) => {
  if (!props.modelValue) return
  pendingRestoreFocus = restoreFocus
  if (runtime.activeMenuUUID === uuid) {
    runtime.activeMenuUUID = ''
  }
  emits('update:modelValue', false)
}

const resetToSharedSettings = async () => {
  const title = t(props.resetSettingsLabelKey)
  const hint = t(`${props.resetSettingsLabelKey}Hint`)
  closeMenu(true)
  await nextTick()
  const result = await confirm({
    title,
    content: [hint],
    confirmText: title,
    destructive: true,
    confirmOnEnter: false
  })
  if (result === 'confirm') {
    emits('reset-to-shared-settings')
  }
}

const handleMenuKeydown = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Escape') {
    if (event.repeat) return
    event.preventDefault()
    event.stopPropagation()
    closeMenu(true)
    return
  }
  if (event.key === 'Tab') {
    keepTabInContainer(menuRef.value, event)
    return
  }
  if (
    event.key !== 'ArrowDown' &&
    event.key !== 'ArrowUp' &&
    event.key !== 'ArrowLeft' &&
    event.key !== 'ArrowRight' &&
    event.key !== 'Home' &&
    event.key !== 'End'
  ) {
    return
  }
  const container = menuRef.value
  if (!container) return
  const focusControl = (el?: HTMLElement) => {
    if (!el) return
    el.focus({ preventScroll: true })
    el.scrollIntoView({ block: 'nearest' })
  }
  const controls = Array.from(
    container.querySelectorAll<HTMLElement>('input:not(:disabled), button:not(:disabled)')
  ).filter((control) => control.getClientRects().length > 0)
  if (!controls.length) return
  event.preventDefault()
  event.stopPropagation()
  if (event.key === 'Home') {
    focusControl(controls[0])
    return
  }
  if (event.key === 'End') {
    focusControl(controls[controls.length - 1])
    return
  }
  const active = document.activeElement
  const currentIndex = controls.findIndex((control) => control === active)
  if (currentIndex < 0) {
    focusControl(
      event.key === 'ArrowUp' || event.key === 'ArrowLeft'
        ? controls[controls.length - 1]
        : controls[0]
    )
    return
  }
  if (event.key === 'ArrowRight') {
    focusControl(controls[(currentIndex + 1) % controls.length])
    return
  }
  if (event.key === 'ArrowLeft') {
    focusControl(controls[(currentIndex - 1 + controls.length) % controls.length])
    return
  }
  const currentRect = controls[currentIndex].getBoundingClientRect()
  const currentCenterX = (currentRect.left + currentRect.right) / 2
  const direction = event.key === 'ArrowDown' ? 1 : -1
  let bestIndex = -1
  let bestRowDelta = Number.POSITIVE_INFINITY
  let bestColDelta = Number.POSITIVE_INFINITY
  for (let idx = 0; idx < controls.length; idx++) {
    if (idx === currentIndex) continue
    const rect = controls[idx].getBoundingClientRect()
    const rowDelta = (rect.top - currentRect.top) * direction
    if (rowDelta <= 4) continue
    const colDelta = Math.abs((rect.left + rect.right) / 2 - currentCenterX)
    if (
      rowDelta < bestRowDelta - 4 ||
      (Math.abs(rowDelta - bestRowDelta) <= 4 && colDelta < bestColDelta)
    ) {
      bestRowDelta = rowDelta
      bestColDelta = colDelta
      bestIndex = idx
    }
  }
  const nextIndex =
    bestIndex >= 0
      ? bestIndex
      : direction > 0
        ? (currentIndex + 1) % controls.length
        : (currentIndex - 1 + controls.length) % controls.length
  focusControl(controls[nextIndex])
}

let positionTop = ref(-9999)
let positionLeft = ref(-9999)

const updateMenuPosition = async () => {
  if (!props.modelValue || !props.clickEvent) return

  await nextTick()
  if (!menuRef.value) return

  const { x, y } = resolveContextMenuPoint(
    {
      clickX: props.clickEvent.clientX,
      clickY: props.clickEvent.clientY,
      menuWidth: menuRef.value.offsetWidth,
      menuHeight: menuRef.value.offsetHeight
    },
    {
      padding: 8
    }
  )

  positionLeft.value = x
  positionTop.value = y
}

watch([() => props.clickEvent, () => props.showResetToSharedSettings], () => {
  if (props.modelValue) {
    void updateMenuPosition()
  }
})

const handleGlobalPointerDown = (event: PointerEvent) => {
  if (!props.modelValue) return
  const target = event.target as Node | null
  if (menuRef.value && target && menuRef.value.contains(target)) return
  closeMenu(false)
}

onMounted(() => {
  window.addEventListener('pointerdown', handleGlobalPointerDown, true)
})

onUnmounted(() => {
  deactivateMenuSession(false)
  window.removeEventListener('pointerdown', handleGlobalPointerDown, true)
})
</script>
<template>
  <Teleport to="body">
    <div
      v-if="props.modelValue"
      ref="menuRef"
      data-frkb-context-menu="true"
      class="menu unselectable"
      role="menu"
      tabindex="-1"
      :aria-label="t('columns.columnMenuTitle')"
      :style="{ top: positionTop + 'px', left: positionLeft + 'px' }"
      @keydown="handleMenuKeydown"
      @click.stop="() => {}"
    >
      <div class="menuHeader">
        <span class="menuTitle">{{ t('columns.columnMenuTitle') }}</span>
        <span class="menuCount">{{ visibleColumnCount }}/{{ props.columnData.length }}</span>
      </div>
      <OverlayScrollbarsComponent
        class="menuContent"
        :options="{
          scrollbars: { autoHide: 'leave', autoHideDelay: 50, clickScroll: true },
          overflow: { x: 'hidden', y: 'scroll' }
        }"
      >
        <slot name="settings" />
        <button
          v-if="props.showResetToSharedSettings"
          type="button"
          class="resetSharedSettings"
          :aria-labelledby="`${uuid}-reset-label`"
          :aria-describedby="`${uuid}-reset-hint`"
          @click="resetToSharedSettings"
        >
          <ContextMenuIcon :action="resetSettingsLabelKey" />
          <span class="resetSharedSettingsText">
            <span :id="`${uuid}-reset-label`">{{ t(resetSettingsLabelKey) }}</span>
            <span :id="`${uuid}-reset-hint`" class="resetSharedSettingsHint">
              {{ t(`${resetSettingsLabelKey}Hint`) }}
            </span>
          </span>
        </button>
        <section v-for="group of groupedColumns" :key="group.id" class="menuSection">
          <div class="menuSectionTitle">{{ t(group.label) }}</div>
          <div class="columnGrid">
            <div v-for="item of group.columns" :key="item.key" class="menuGroup">
              <bubbleBoxTrigger
                tag="button"
                wrapper-tag="div"
                wrapper-class="menuButtonWrapper"
                type="button"
                class="menuButton"
                role="menuitemcheckbox"
                :aria-checked="item.show"
                :aria-disabled="isLastVisible(item) ? 'true' : undefined"
                :class="{
                  'is-disabled': isLastVisible(item),
                  'is-filtered': Boolean(item.filterActive)
                }"
                :title="getColumnButtonTooltip(item)"
                :z-index="'calc(var(--z-context-menu) + 1)'"
                @click="menuButtonClick(item)"
                @contextmenu.stop.prevent="menuButtonClick(item)"
              >
                <svg
                  class="menuButtonIcon"
                  :class="{ checked: item.show }"
                  viewBox="0 0 20 20"
                  aria-hidden="true"
                >
                  <rect x="3" y="3" width="14" height="14" rx="3" />
                  <path v-if="item.show" d="m6 10 3 3 5-6" />
                </svg>
                <div class="menuButtonLabel">
                  <bubbleBoxTrigger
                    tag="span"
                    class="menuButtonLabelText"
                    :title="!isLastVisible(item) && !item.filterActive ? t(item.columnName) : ''"
                    :z-index="'calc(var(--z-context-menu) + 1)'"
                    only-when-overflow
                  >
                    {{ t(item.columnName) }}
                  </bubbleBoxTrigger>
                </div>
                <span
                  v-if="item.filterActive"
                  class="menuButtonFilterDot"
                  :class="{ 'is-hidden-column': !item.show }"
                  aria-hidden="true"
                />
              </bubbleBoxTrigger>
            </div>
          </div>
        </section>
      </OverlayScrollbarsComponent>
    </div>
  </Teleport>
</template>
<style lang="scss" scoped>
.menu {
  display: flex;
  flex-direction: column;
  position: fixed;
  background-color: var(--bg-elev);
  border: 1px solid var(--border);
  font-size: 14px;
  min-width: min(520px, calc(100vw - 12px));
  width: min(620px, calc(100vw - 12px));
  max-width: calc(100vw - 12px);
  max-height: min(72vh, 620px);
  overflow: hidden;
  border-radius: 5px;
  z-index: var(--z-context-menu);

  .menuHeader {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 9px 13px 7px;
    border-bottom: 1px solid var(--border);
    color: var(--text-secondary);

    .menuTitle {
      color: var(--text);
      font-weight: 600;
    }

    .menuCount {
      font-size: 12px;
      opacity: 0.75;
    }
  }

  .menuContent {
    min-height: 0;
    padding: 6px;
  }

  .resetSharedSettings {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    width: 100%;
    padding: 7px 8px;
    margin-bottom: 6px;
    border: 0;
    border-bottom: 1px solid var(--border);
    background: transparent;
    color: var(--text);
    font: inherit;
    line-height: 1.4;
    text-align: left;
    cursor: pointer;

    &:hover {
      background: color-mix(in srgb, var(--accent) 14%, var(--bg-elev));
    }

    &:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: -2px;
    }
  }

  .resetSharedSettingsText {
    display: grid;
    gap: 2px;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .resetSharedSettingsHint {
    color: var(--text-secondary);
    font-size: 12px;
  }

  .menuSection {
    & + .menuSection {
      margin-top: 6px;
      padding-top: 6px;
      border-top: 1px solid var(--border);
    }

    .menuSectionTitle {
      padding: 3px 8px 5px;
      color: var(--text-secondary);
      font-size: 12px;
      font-weight: 600;
    }

    .columnGrid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 2px 4px;
    }

    .menuGroup {
      min-width: 0;

      .menuButtonWrapper {
        display: block;
        width: 100%;
        min-width: 0;
      }

      .menuButton {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        min-width: 0;
        padding: 6px 8px;
        border: 0;
        border-radius: 5px;
        background: transparent;
        font: inherit;
        text-align: left;
        white-space: nowrap;
        color: var(--text);
        cursor: pointer;

        &:hover:not(.is-disabled) {
          background-color: var(--accent);
          color: #ffffff;

          .menuButtonIcon {
            color: inherit;
          }

          .menuButtonFilterDot {
            background-color: #ffffff;
          }
        }

        &:focus-visible {
          outline: 2px solid var(--accent);
          outline-offset: -2px;
        }

        &.is-disabled {
          opacity: 0.55;
          cursor: not-allowed;
        }
      }

      .menuButtonIcon {
        width: 19px;
        height: 19px;
        flex: 0 0 19px;
        fill: none;
        stroke: currentColor;
        stroke-width: 1.5;
        stroke-linecap: round;
        stroke-linejoin: round;
        color: var(--text-weak);
        &.checked {
          color: var(--accent);
        }
      }

      .menuButtonLabel {
        flex: 1 1 auto;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .menuButtonLabelText {
        display: block;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .menuButtonFilterDot {
        flex: 0 0 auto;
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background-color: var(--accent);

        &.is-hidden-column {
          box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 28%, transparent);
        }
      }
    }
  }

  @media (max-width: 620px) {
    min-width: min(420px, calc(100vw - 12px));

    .menuSection .columnGrid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (max-width: 420px) {
    min-width: min(300px, calc(100vw - 12px));

    .menuSection .columnGrid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
}
</style>
