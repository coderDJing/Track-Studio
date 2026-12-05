<script setup lang="ts">
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { computed, watch, ref, PropType, onMounted, onUnmounted, nextTick } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { v4 as uuidV4 } from 'uuid'
import ContextMenuIcon from './ContextMenuIcon.vue'
import type { ContextMenuAction } from './contextMenuIcons'
import { t } from '@renderer/utils/translate'
import { ISongsAreaColumn } from '../../../types/globals'
import { resolveContextMenuPoint } from '@renderer/utils/contextMenuPosition'
import { SONG_ENERGY_ANALYSIS_SCORE_KEYS } from '@shared/songEnergy'
const uuid = uuidV4()
const runtime = useRuntimeStore()
const menuRef = ref<HTMLDivElement | null>(null)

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
  'key'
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

watch(
  () => props.modelValue,
  (visible) => {
    if (visible) {
      runtime.activeMenuUUID = uuid
      positionLeft.value = -9999
      positionTop.value = -9999
      void updateMenuPosition()
    }
  }
)
const menuButtonClick = (item: ISongsAreaColumn) => {
  if (props.columnData.filter((col) => col.show).length == 1 && item.show) {
    return
  }
  emits('colMenuHandleClick', item)
}

const closeMenu = () => {
  if (!props.modelValue) return
  if (runtime.activeMenuUUID === uuid) {
    runtime.activeMenuUUID = ''
  }
  emits('update:modelValue', false)
}

const resetToSharedSettings = () => {
  emits('reset-to-shared-settings')
  closeMenu()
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
  closeMenu()
}

onMounted(() => {
  window.addEventListener('pointerdown', handleGlobalPointerDown, true)
})

onUnmounted(() => {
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
      :style="{ top: positionTop + 'px', left: positionLeft + 'px' }"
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
              <div
                class="menuButton"
                @click="menuButtonClick(item)"
                @contextmenu="menuButtonClick(item)"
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
                  <span>{{ t(item.columnName) }}</span>
                </div>
              </div>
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

      .menuButton {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        padding: 6px 8px;
        border-radius: 5px;
        white-space: nowrap;
        color: var(--text);

        &:hover {
          background-color: var(--accent);
          color: #ffffff;

          .menuButtonIcon {
            color: inherit;
          }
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
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .menuButtonLabel span {
        display: block;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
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
