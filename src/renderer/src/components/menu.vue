<script setup lang="ts">
import { watch, ref, PropType, onMounted, onUnmounted, nextTick } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { v4 as uuidV4 } from 'uuid'
import { t } from '@renderer/utils/translate'
import hotkeys from 'hotkeys-js'
import utils from '../utils/utils'
import { OVERLAY_GAP } from '@renderer/utils/overlayLayout'
const uuid = uuidV4()
const runtime = useRuntimeStore()

type MenuButton = {
  name: string
  shortcutKey?: string
  i18nParams?: Record<string, unknown>
  action?: string
  checked?: boolean
}

const emits = defineEmits(['menuButtonClick', 'update:modelValue', 'switchMenu'])
watch(
  () => runtime.activeMenuUUID,
  (val) => {
    if (val !== uuid) {
      emits('update:modelValue', false)
    }
  }
)
const props = defineProps({
  menuArr: {
    // 支持 i18n 参数与动作标识
    type: Array as PropType<MenuButton[][]>,
    required: true
  },
  modelValue: {
    type: Boolean,
    required: true
  },
  menuName: {
    type: String
  },
  triggerEl: {
    type: Object as PropType<HTMLElement | null>,
    default: null
  }
})
const menuRef = ref<HTMLDivElement | null>(null)
const menuOffsetLeft = ref<number | null>(null)
const menuMaxHeight = ref<number | null>(null)

const updateMenuLayout = async () => {
  if (!props.modelValue) return
  await nextTick()
  const el = menuRef.value
  if (!el) return
  const triggerRect = props.triggerEl?.getBoundingClientRect()
  const parentRect = el.offsetParent?.getBoundingClientRect()
  const topAnchor = triggerRect ? triggerRect.bottom : el.getBoundingClientRect().top
  menuMaxHeight.value = Math.max(120, Math.floor(window.innerHeight - topAnchor - OVERLAY_GAP))
  if (triggerRect && parentRect) {
    const desiredViewportLeft = Math.max(
      OVERLAY_GAP,
      Math.min(triggerRect.left, window.innerWidth - el.offsetWidth - OVERLAY_GAP)
    )
    menuOffsetLeft.value = Math.round(desiredViewportLeft - parentRect.left)
  } else {
    menuOffsetLeft.value = null
  }
}

let hotkeyScopeActive = false
const releaseHotkeyScope = () => {
  if (!hotkeyScopeActive) return
  hotkeyScopeActive = false
  utils.delHotkeysScope(uuid)
}

const focusSelectedMenuItem = () => {
  void nextTick(() => {
    const activeEl = menuRef.value?.querySelector<HTMLElement>('.menuButtonHover')
    activeEl?.scrollIntoView({ block: 'nearest' })
    activeEl?.focus({ preventScroll: true })
  })
}

watch(
  () => props.modelValue,
  () => {
    if (props.modelValue == true) {
      selectedMenuButton.value = ''
      utils.setHotkeysScpoe(uuid)
      hotkeyScopeActive = true
      runtime.activeMenuUUID = uuid
      void updateMenuLayout()
      hotkeys('w,up', uuid, () => {
        const menuArr = props.menuArr.flat(1)
        if (menuArr.length === 0) return false
        if (selectedMenuButton.value === '') {
          selectedMenuButton.value = getButtonKey(menuArr[menuArr.length - 1])
          focusSelectedMenuItem()
          return false
        }
        const index = menuArr.findIndex((item) => getButtonKey(item) === selectedMenuButton.value)
        if (index <= 0) {
          selectedMenuButton.value = getButtonKey(menuArr[menuArr.length - 1])
        } else {
          selectedMenuButton.value = getButtonKey(menuArr[index - 1])
        }
        focusSelectedMenuItem()
        return false
      })
      hotkeys('s,down', uuid, () => {
        const menuArr = props.menuArr.flat(1)
        if (menuArr.length === 0) return false
        if (selectedMenuButton.value === '') {
          selectedMenuButton.value = getButtonKey(menuArr[0])
          focusSelectedMenuItem()
          return false
        }
        const index = menuArr.findIndex((item) => getButtonKey(item) === selectedMenuButton.value)
        if (index < 0 || index >= menuArr.length - 1) {
          selectedMenuButton.value = getButtonKey(menuArr[0])
        } else {
          selectedMenuButton.value = getButtonKey(menuArr[index + 1])
        }
        focusSelectedMenuItem()
        return false
      })
      hotkeys('e,enter,space', uuid, (event) => {
        if (event.isComposing || event.keyCode === 229 || event.repeat) return false
        event.preventDefault()
        if (selectedMenuButton.value === '') {
          return false
        }
        const menuArr = props.menuArr.flat(1)
        for (const button of menuArr) {
          if (getButtonKey(button) === selectedMenuButton.value) {
            menuButtonClick(button)
            break
          }
        }
        return false
      })
      hotkeys('q,esc', uuid, (event) => {
        if (event.isComposing || event.keyCode === 229 || event.repeat) return false
        event.preventDefault()
        closeMenu(true)
        return false
      })
      hotkeys('tab,shift+tab', uuid, (event) => {
        event.preventDefault()
        closeMenu(true)
        return false
      })
      hotkeys('d,right', uuid, () => {
        emits('switchMenu', 'next', props.menuName)
        return false
      })
      hotkeys('a,left', uuid, () => {
        emits('switchMenu', 'prev', props.menuName)
        return false
      })
    } else {
      selectedMenuButton.value = ''
      releaseHotkeyScope()
    }
  }
)

const closeMenu = (restoreTriggerFocus = false) => {
  if (!props.modelValue) return
  if (runtime.activeMenuUUID === uuid) runtime.activeMenuUUID = ''
  emits('update:modelValue', false)
  if (restoreTriggerFocus) {
    props.triggerEl?.focus({ preventScroll: true })
  }
}

const handleGlobalPointerDown = (event: MouseEvent) => {
  if (!props.modelValue) return
  const target = event.target as Node | null
  if (
    !menuRef.value ||
    (target && (menuRef.value.contains(target) || props.triggerEl?.contains(target)))
  )
    return
  closeMenu()
}

onMounted(() => {
  window.addEventListener('pointerdown', handleGlobalPointerDown, true)
  window.addEventListener('resize', updateMenuLayout, { passive: true })
})

onUnmounted(() => {
  window.removeEventListener('pointerdown', handleGlobalPointerDown, true)
  window.removeEventListener('resize', updateMenuLayout)
  releaseHotkeyScope()
})

const menuButtonClick = (item: {
  name: string
  shortcutKey?: string
  action?: string
  checked?: boolean
}) => {
  runtime.activeMenuUUID = ''
  emits('menuButtonClick', item)
}
const selectedMenuButton = ref('')
const groupHasCheckmark = (
  group: Array<{ checked?: boolean; name: string; shortcutKey?: string; action?: string }>
) => group.some((button) => typeof button.checked === 'boolean')

// 生成菜单项唯一键，避免同名项同时高亮
function getButtonKey(button: {
  name: string
  shortcutKey?: string
  action?: string
  checked?: boolean
}) {
  return `${button.name}|${button.shortcutKey || ''}|${button.action || ''}`
}
</script>
<template>
  <div
    v-if="props.modelValue"
    ref="menuRef"
    class="menu"
    role="menu"
    :style="{
      left: menuOffsetLeft !== null ? `${menuOffsetLeft}px` : undefined,
      maxHeight: menuMaxHeight !== null ? `${menuMaxHeight}px` : undefined
    }"
    @click.stop="() => {}"
  >
    <div
      v-for="(item, groupIndex) of props.menuArr"
      :key="groupIndex"
      class="menuGroup"
      @mouseleave="
        () => {
          selectedMenuButton = ''
        }
      "
    >
      <button
        v-for="button of item"
        :key="getButtonKey(button)"
        type="button"
        tabindex="-1"
        :role="typeof button.checked === 'boolean' ? 'menuitemcheckbox' : 'menuitem'"
        :aria-checked="typeof button.checked === 'boolean' ? button.checked : undefined"
        class="menuButton"
        :class="{ menuButtonHover: selectedMenuButton === getButtonKey(button) }"
        @click="menuButtonClick(button)"
        @focus="selectedMenuButton = getButtonKey(button)"
        @mouseenter="
          () => {
            selectedMenuButton = getButtonKey(button)
          }
        "
        @contextmenu.prevent
      >
        <span class="menuButtonLabel">
          {{
            t(
              button.name,
              typeof button.i18nParams?.libraryTypeKey === 'string'
                ? { libraryType: t(button.i18nParams.libraryTypeKey) }
                : button.i18nParams
            )
          }}
        </span>
        <span class="menuButtonTail">
          <span class="menuButtonShortcut">{{ button.shortcutKey }}</span>
          <span v-if="groupHasCheckmark(item)" class="menuButtonCheck">
            {{ button.checked ? '✓' : '' }}
          </span>
        </span>
      </button>
    </div>
  </div>
</template>
<style lang="scss" scoped>
.menu {
  position: absolute;
  z-index: var(--z-title-menu);
  background-color: var(--bg-elev);
  border: 1px solid var(--border-strong, var(--border));
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.36);
  font-size: 13px;
  width: 310px;
  max-width: calc(100vw - 16px);
  overflow-y: auto;
  border-radius: 6px;

  .menuGroup {
    border-bottom: 1px solid var(--border);
    padding: 4px;

    .menuButton {
      width: 100%;
      box-sizing: border-box;
      border: 0;
      background: transparent;
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 5px 16px;
      border-radius: 4px;

      &:focus-visible {
        outline: 1px solid var(--accent);
        outline-offset: -1px;
      }
    }

    .menuButtonLabel {
      display: inline-block;
      min-width: 0;
      flex: 1 1 auto;
    }

    .menuButtonTail {
      display: inline-flex;
      align-items: center;
      justify-content: flex-end;
      gap: 8px;
      margin-left: 12px;
      flex: 0 0 auto;
      min-width: 24px;
    }

    .menuButtonShortcut {
      color: inherit;
    }

    .menuButtonCheck {
      display: inline-flex;
      justify-content: center;
      align-items: center;
      width: 14px;
      font-size: 13px;
      line-height: 1;
      flex-shrink: 0;
      color: var(--accent);
    }

    .menuButtonHover .menuButtonCheck {
      color: inherit;
    }

    .menuButtonHover {
      background-color: var(--accent);
      color: #ffffff;
    }
  }

  .menuGroup:last-child {
    border-bottom: 0px;
  }
}
</style>
