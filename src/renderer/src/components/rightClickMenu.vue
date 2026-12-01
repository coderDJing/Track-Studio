<script setup lang="ts">
import { watch, ref, shallowRef, onUnmounted, onMounted, PropType, nextTick, computed } from 'vue'
import type { ComponentPublicInstance } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { v4 as uuidV4 } from 'uuid'
import hotkeys from 'hotkeys-js'
import utils from '../utils/utils'
import { t } from '@renderer/utils/translate'
import { IMenu } from '../../../types/globals'
import { resolveContextMenuPoint } from '@renderer/utils/contextMenuPosition'
import { menuIconPath } from './contextMenuIcons'
import bubbleBox from './bubbleBox.vue'

const uuid = uuidV4()
const runtime = useRuntimeStore()
runtime.activeMenuUUID = uuid

const props = defineProps({
  menuArr: {
    type: Array as PropType<IMenu[][]>,
    required: true
  },
  clickEvent: {
    type: Object,
    required: true
  },
  confirmCallback: {
    type: Function,
    required: true
  },
  cancelCallback: {
    type: Function,
    required: true
  }
})

const menuRef = ref<HTMLDivElement | null>(null)
const isVisible = ref(true)
const isClosing = ref(false)
const closeResult = ref<IMenu | 'cancel'>('cancel')
const menuButtonRefs = ref<Record<string, HTMLElement | null>>({})

const requestClose = (result: IMenu | 'cancel') => {
  if (isClosing.value) return
  isClosing.value = true
  closeResult.value = result
  if (runtime.activeMenuUUID === uuid) {
    runtime.activeMenuUUID = ''
  }
  isVisible.value = false
}

watch(
  () => runtime.activeMenuUUID,
  (val) => {
    if (val !== uuid) {
      requestClose('cancel')
    }
  }
)

const handleAfterLeave = () => {
  if (closeResult.value === 'cancel') {
    props.cancelCallback()
    return
  }
  props.confirmCallback(closeResult.value)
}

let positionTop = ref(0)
let positionLeft = ref(0)
const maxMenuHeight = ref(0)
const submenuRef = ref<HTMLDivElement | null>(null)
const submenuTop = ref(-9999)
const submenuLeft = ref(-9999)
const submenuStacked = ref(false)
const explicitParent = shallowRef<IMenu | null>(null)
const hasRootIcons = computed(() =>
  props.menuArr.some((group) => group.some((item) => menuIconPath(item.menuName)))
)
const hasChildIcons = computed(() =>
  submenuParent.value?.children?.some((item) => menuIconPath(item.labelPrefixKey || item.menuName))
)
const menuText = (key: string) => t(key).replace(/(?:…|\.{3})+\s*$/, '')
const itemText = (item: IMenu) => {
  const name = menuText(item.labelKey || item.menuName)
  return item.labelPrefixKey ? `${menuText(item.labelPrefixKey)} · ${name}` : name
}
let leaveTimer: ReturnType<typeof setTimeout> | undefined

positionTop.value = -9999
positionLeft.value = -9999

// Preserve the identity used by submenu lookup and keyboard traversal for raw and reactive menus.
const hoverItem = shallowRef<IMenu | null>(null)
const submenuParent = computed(() => {
  const hovered = hoverItem.value
  return props.menuArr
    .flat()
    .find(
      (item) =>
        !item.disabled &&
        item.children?.length &&
        hovered &&
        (item === hovered || item.children.includes(hovered))
    )
})
const getMenuItemRefKey = (item: IMenu) => item.menuName
const setMenuItemRef = (item: IMenu, element: Element | ComponentPublicInstance | null) => {
  const key = getMenuItemRefKey(item)
  if (element instanceof HTMLElement) {
    menuButtonRefs.value[key] = element
    return
  }
  menuButtonRefs.value[key] = null
}
const resolveDisabledReason = (item: IMenu) => {
  if (item.disabledReasonKey) return t(item.disabledReasonKey)
  return item.disabledReason || ''
}
const resolveTrailingText = (item: IMenu) => {
  if (item.disabled) return menuText(item.disabledStatusKey || 'common.loading')
  return item.children?.length ? '›' : item.shortcutKey
}
const isMenuItemOver = (item: IMenu) => {
  if (hoverItem.value === null) return false
  return (
    hoverItem.value.menuName === item.menuName ||
    !!item.children?.some((child) => child.menuName === hoverItem.value?.menuName)
  )
}
const isMenuItemEnabled = (item: IMenu) => !item.disabled
const menuButtonClick = (item: IMenu) => {
  if (item.disabled) return
  if (item.children?.length) {
    explicitParent.value = item
    hoverItem.value = item
    void updateSubmenuPosition()
    return
  }
  requestClose(item)
}
const cancelMenuLeave = () => {
  clearTimeout(leaveTimer)
}
const mouseover = (item: IMenu) => {
  cancelMenuLeave()
  hoverItem.value = item
}
const mouseleave = (event: MouseEvent) => {
  const target = event.relatedTarget
  if (
    target instanceof Node &&
    (menuRef.value?.contains(target) || submenuRef.value?.contains(target))
  )
    return
  cancelMenuLeave()
  leaveTimer = setTimeout(() => {
    hoverItem.value = null
  }, 120)
}
const updateSubmenuPosition = async () => {
  await nextTick()
  const parent = submenuParent.value
  const submenu = submenuRef.value
  const anchor = parent && menuButtonRefs.value[getMenuItemRefKey(parent)]
  if (!anchor || !submenu || !menuRef.value) return
  const rect = anchor.getBoundingClientRect()
  const menuRect = menuRef.value.getBoundingClientRect()
  const openLeft = menuRect.right + submenu.offsetWidth > window.innerWidth - 8
  submenuStacked.value = openLeft && menuRect.left - submenu.offsetWidth < 8
  await nextTick()
  if (submenuParent.value !== parent) return
  const point = resolveContextMenuPoint({
    clickX: submenuStacked.value
      ? menuRect.left
      : openLeft
        ? menuRect.left - submenu.offsetWidth
        : menuRect.right,
    clickY: submenuStacked.value ? menuRect.top : rect.top - 5,
    menuWidth: submenu.offsetWidth,
    menuHeight: submenu.offsetHeight
  })
  submenuTop.value = point.y
  submenuLeft.value = point.x
}
watch(submenuParent, (parent) => {
  submenuStacked.value = false
  if (explicitParent.value !== parent) explicitParent.value = null
  submenuTop.value = -9999
  submenuLeft.value = -9999
  void updateSubmenuPosition()
})
const updateMenuPosition = async () => {
  const bounds = resolveContextMenuPoint({
    clickX: 0,
    clickY: 0,
    menuWidth: 0,
    menuHeight: 0
  })
  maxMenuHeight.value = bounds.maxHeight
  await nextTick()
  if (!menuRef.value) return
  const point = resolveContextMenuPoint({
    clickX: props.clickEvent.clientX,
    clickY: props.clickEvent.clientY,
    menuWidth: menuRef.value.offsetWidth,
    menuHeight: menuRef.value.offsetHeight
  })
  positionTop.value = point.y
  positionLeft.value = point.x
  void updateSubmenuPosition()
}
const revealKeyboardItem = async () => {
  const item = hoverItem.value
  if (!item) return
  const parent = submenuParent.value
  if (parent) menuButtonRefs.value[getMenuItemRefKey(parent)]?.scrollIntoView({ block: 'nearest' })
  if (parent && item !== parent) explicitParent.value = parent
  await updateSubmenuPosition()
  menuButtonRefs.value[getMenuItemRefKey(item)]?.scrollIntoView({ block: 'nearest' })
}
const returnToMain = () => {
  explicitParent.value = null
  hoverItem.value = null
}
const handleGlobalPointerDown = (event: MouseEvent) => {
  if (!isVisible.value) return
  const target = event.target as Node | null
  if (target && (menuRef.value?.contains(target) || submenuRef.value?.contains(target))) return
  requestClose('cancel')
}
onMounted(() => {
  void updateMenuPosition()
  window.addEventListener('resize', updateMenuPosition)

  const getNavigableItems = () =>
    props.menuArr
      .flat(1)
      .flatMap((item) => [item, ...(item.children || [])])
      .filter(isMenuItemEnabled)

  hotkeys('w,up', uuid, () => {
    let menuArr = getNavigableItems()
    if (menuArr.length === 0) return false
    const currentIndex = hoverItem.value === null ? -1 : menuArr.indexOf(hoverItem.value)
    if (currentIndex <= 0) {
      hoverItem.value = menuArr[menuArr.length - 1]
    } else {
      hoverItem.value = menuArr[currentIndex - 1]
    }
    void revealKeyboardItem()
    return false
  })
  hotkeys('s,down', uuid, () => {
    let menuArr = getNavigableItems()
    if (menuArr.length === 0) return false
    const currentIndex = hoverItem.value === null ? -1 : menuArr.indexOf(hoverItem.value)
    if (currentIndex < 0 || currentIndex >= menuArr.length - 1) {
      hoverItem.value = menuArr[0]
    } else {
      hoverItem.value = menuArr[currentIndex + 1]
    }
    void revealKeyboardItem()
    return false
  })
  hotkeys('E,Enter', uuid, () => {
    if (hoverItem.value === null) {
      const flattened = getNavigableItems()
      if (flattened.length === 0) return false
      hoverItem.value = flattened[0]
    }
    if (hoverItem.value) menuButtonClick(hoverItem.value)
    return false
  })
  hotkeys('esc', uuid, () => {
    if (submenuParent.value) returnToMain()
    else requestClose('cancel')
    return false
  })
  utils.setHotkeysScpoe(uuid)
  window.addEventListener('pointerdown', handleGlobalPointerDown, true)
})

onUnmounted(() => {
  cancelMenuLeave()
  window.removeEventListener('resize', updateMenuPosition)
  utils.delHotkeysScope(uuid)
  window.removeEventListener('pointerdown', handleGlobalPointerDown, true)
})
</script>
<template>
  <Transition name="context-menu" appear @after-leave="handleAfterLeave">
    <div
      v-if="isVisible"
      ref="menuRef"
      data-frkb-context-menu="true"
      class="menu unselectable"
      :class="{
        withIcons: hasRootIcons,
        stackedBehind: submenuStacked && explicitParent && submenuParent
      }"
      :style="{
        top: positionTop + 'px',
        left: positionLeft + 'px',
        maxHeight: maxMenuHeight + 'px'
      }"
      @click.stop="() => {}"
      @mouseenter="cancelMenuLeave"
      @mouseleave.stop="mouseleave"
      @wheel.passive="hoverItem = null"
    >
      <div v-for="item of props.menuArr" :key="item[0]?.menuName" class="menuGroup">
        <div
          v-for="button of item"
          :key="button.menuName"
          :ref="(el) => setMenuItemRef(button, el)"
          class="menuButton"
          :class="{
            menuButtonOver: isMenuItemOver(button),
            menuButtonDisabled: button.disabled
          }"
          :data-permanent="button.menuName.startsWith('recycleBin.permanentlyDelete') || undefined"
          :aria-disabled="button.disabled ? 'true' : 'false'"
          @click="menuButtonClick(button)"
          @mouseover.stop="mouseover(button)"
          @contextmenu.stop.prevent="menuButtonClick(button)"
        >
          <svg v-if="hasRootIcons" class="menuIcon" viewBox="0 0 20 20" aria-hidden="true">
            <path :d="menuIconPath(button.menuName)" />
          </svg>
          <span class="label">{{ itemText(button) }}</span>
          <span :class="{ menuButtonStatus: button.disabled }">{{
            resolveTrailingText(button)
          }}</span>
          <bubbleBox
            v-if="button.disabled && resolveDisabledReason(button)"
            :dom="menuButtonRefs[getMenuItemRefKey(button)] || undefined"
            :title="resolveDisabledReason(button)"
            :show-delay="250"
            :z-index="'calc(var(--z-context-menu) + 1)'"
          />
        </div>
      </div>
    </div>
  </Transition>
  <Teleport to="body">
    <div
      v-if="isVisible && submenuParent"
      ref="submenuRef"
      data-frkb-context-menu="true"
      class="submenu unselectable"
      :class="{ withIcons: hasChildIcons, measuring: submenuStacked && !explicitParent }"
      :style="{ top: submenuTop + 'px', left: submenuLeft + 'px', maxHeight: maxMenuHeight + 'px' }"
      @mouseenter="cancelMenuLeave"
      @mouseleave="mouseleave"
      @click.stop
      @contextmenu.stop.prevent
    >
      <button v-if="submenuStacked" class="back" type="button" @click.stop="returnToMain">
        ‹ &nbsp;{{ t('common.menuBack') }}
      </button>
      <div
        v-for="child of submenuParent.children"
        :key="child.menuName"
        :ref="(el) => setMenuItemRef(child, el)"
        class="submenuButton"
        :class="{
          menuButtonOver: hoverItem?.menuName === child.menuName,
          submenuButtonDisabled: child.disabled
        }"
        :data-permanent="child.menuName.startsWith('recycleBin.permanentlyDelete') || undefined"
        :aria-disabled="child.disabled ? 'true' : 'false'"
        @click.stop="menuButtonClick(child)"
        @mouseover.stop="mouseover(child)"
        @contextmenu.stop.prevent="menuButtonClick(child)"
      >
        <svg v-if="hasChildIcons" class="menuIcon" viewBox="0 0 20 20" aria-hidden="true">
          <path :d="menuIconPath(child.labelPrefixKey || child.menuName)" />
        </svg>
        <span class="label">{{ itemText(child) }}</span>
        <span :class="{ menuButtonStatus: child.disabled }">{{ resolveTrailingText(child) }}</span>
        <bubbleBox
          v-if="child.disabled && resolveDisabledReason(child)"
          :dom="menuButtonRefs[getMenuItemRefKey(child)] || undefined"
          :title="resolveDisabledReason(child)"
          :show-delay="250"
          :z-index="'calc(var(--z-context-menu) + 1)'"
        />
      </div>
    </div>
  </Teleport>
</template>
<style lang="scss" scoped>
.context-menu-enter-active,
.context-menu-leave-active {
  transition:
    opacity 120ms ease,
    transform 120ms ease;
}

.context-menu-enter-from,
.context-menu-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.98);
}

.menu,
.submenu {
  position: fixed;
  box-sizing: border-box;
  width: max-content;
  min-width: min(202px, calc(100vw - 16px));
  max-width: min(360px, calc(100vw - 16px));
  overflow: hidden auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar) transparent;
  padding: 4px;
  color: var(--text);
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 7px;
  box-shadow: 0 5px 16px color-mix(in srgb, var(--text) 14%, transparent);
  font-size: 13px;
  z-index: var(--z-context-menu);
}
.stackedBehind,
.measuring {
  visibility: hidden;
}
.menuGroup + .menuGroup {
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px solid var(--border);
}
.menuButton,
.submenuButton {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 9px;
  box-sizing: border-box;
  min-height: 29px;
  padding: 4px 9px;
  border-radius: 4px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.withIcons .menuButton,
.withIcons .submenuButton {
  grid-template-columns: 17px minmax(0, 1fr) auto;
}
.menuIcon {
  width: 17px;
  height: 17px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.55;
  stroke-linecap: round;
  stroke-linejoin: round;
  color: var(--text-weak);
  pointer-events: none;
}
.label {
  white-space: normal;
  min-width: 0;
}
.menuButton > span:last-of-type,
.submenuButton > span:last-of-type {
  color: var(--text-weak);
  font-size: 12px;
}
.menuButtonOver,
.menuButton:hover,
.submenuButton:hover,
.back:hover {
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-elev));
}
.menuButtonOver .menuIcon {
  color: var(--text);
}
[data-permanent],
[data-permanent] .menuIcon {
  color: var(--danger-text);
}
.menuButtonDisabled,
.submenuButtonDisabled {
  color: var(--text-weak);
  opacity: 0.7;
}
.menuButtonDisabled:hover,
.submenuButtonDisabled:hover {
  background: transparent;
}
.back {
  width: 100%;
  border: 0;
  border-bottom: 1px solid var(--border);
  text-align: left;
  padding: 7px 9px;
  background: transparent;
  color: var(--text);
  font: inherit;
}
</style>
