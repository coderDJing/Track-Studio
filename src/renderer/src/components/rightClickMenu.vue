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
import ContextMenuIcon from './ContextMenuIcon.vue'
import bubbleBox from './bubbleBox.vue'

const uuid = uuidV4()
const runtime = useRuntimeStore()
runtime.activeMenuUUID = uuid

const props = defineProps({
  fitContent: Boolean,
  menuArr: {
    type: Array as PropType<IMenu[][]>,
    required: true
  },
  clickEvent: {
    type: Object,
    required: true
  },
  isValid: Function as PropType<() => boolean>,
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
let opener: HTMLElement | null = null
const isVisible = ref(true)
const isClosing = ref(false)
const closeResult = ref<IMenu | 'cancel'>('cancel')
const menuButtonRefs = ref<Record<string, HTMLElement | null>>({})

const requestClose = (result: IMenu | 'cancel', restoreFocus = true) => {
  if (isClosing.value) return
  isClosing.value = true
  closeResult.value = result
  if (runtime.activeMenuUUID === uuid) {
    runtime.activeMenuUUID = ''
  }
  const focused = menuRef.value?.ownerDocument.activeElement
  if (
    restoreFocus &&
    focused &&
    (menuRef.value?.contains(focused) || submenuRef.value?.contains(focused))
  ) {
    if (opener?.isConnected) opener.focus({ preventScroll: true })
  }
  isVisible.value = false
}

if (props.isValid) {
  watch(
    props.isValid,
    (valid) => {
      if (valid) return
      requestClose('cancel')
    },
    { immediate: true }
  )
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
const menuText = (key: string) => t(key).replace(/(?:…|\.{3})+\s*$/, '')
const itemText = (item: IMenu) => {
  if (item.cueTemplate) return item.cueTemplate.name
  const label = menuText(item.labelKey || item.menuName)
  const name = item.count === undefined ? label : `${label} (${item.count})`
  return item.labelPrefixKey ? `${menuText(item.labelPrefixKey)} · ${name}` : name
}
let leaveTimer: ReturnType<typeof setTimeout> | undefined
let submenuIntentTimer: ReturnType<typeof setTimeout> | undefined
let prevPointer: { x: number; y: number } | null = null
let currPointer: { x: number; y: number } | null = null

const isPointInTriangle = (
  p: { x: number; y: number },
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number }
) => {
  const sign = (
    p1: { x: number; y: number },
    p2: { x: number; y: number },
    p3: { x: number; y: number }
  ) => (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y)
  const d1 = sign(p, a, b)
  const d2 = sign(p, b, c)
  const d3 = sign(p, c, a)
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0
  return !(hasNeg && hasPos)
}

const isMovingTowardSubmenu = () => {
  if (
    !submenuParent.value ||
    submenuStacked.value ||
    !submenuRef.value ||
    !prevPointer ||
    !currPointer
  )
    return false
  const rect = submenuRef.value.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return false
  const menuRect = menuRef.value?.getBoundingClientRect()
  const openLeft = menuRect ? rect.right <= menuRect.left + 2 : rect.left < prevPointer.x
  const edgeX = openLeft ? rect.right : rect.left
  if (openLeft ? currPointer.x > prevPointer.x : currPointer.x < prevPointer.x) return false
  const topCorner = { x: edgeX, y: rect.top - 12 }
  const bottomCorner = { x: edgeX, y: rect.bottom + 12 }
  return isPointInTriangle(currPointer, prevPointer, topCorner, bottomCorner)
}

const recordMainPointer = (event: MouseEvent) => {
  if (typeof event.clientX !== 'number' || typeof event.clientY !== 'number') return
  prevPointer = currPointer
  currPointer = { x: event.clientX, y: event.clientY }
}

const cancelSubmenuIntent = () => {
  clearTimeout(submenuIntentTimer)
  submenuIntentTimer = undefined
}

positionTop.value = -9999
positionLeft.value = -9999

// Preserve the identity used by submenu lookup and keyboard traversal for raw and reactive menus.
const hoverItem = shallowRef<IMenu | null>(null)
const collapsedParent = shallowRef<IMenu | null>(null)
const submenuParent = computed(() => {
  const hovered = hoverItem.value
  return props.menuArr
    .flat()
    .find(
      (item) =>
        item !== collapsedParent.value &&
        !item.disabled &&
        item.children?.length &&
        hovered &&
        (item === hovered || item.children.includes(hovered))
    )
})
const stackedSubmenuOpen = computed(
  () =>
    submenuStacked.value && !!submenuParent.value && explicitParent.value === submenuParent.value
)
watch(
  stackedSubmenuOpen,
  (stacked) => {
    if (isVisible.value)
      (stacked ? submenuRef.value : menuRef.value)?.focus({ preventScroll: true })
  },
  { flush: 'post' }
)
const itemIds = new WeakMap<IMenu, string>()
let nextItemId = 0
const menuItemId = (item: IMenu) => {
  let id = itemIds.get(item)
  if (!id) {
    id = `${uuid}-item-${++nextItemId}`
    itemIds.set(item, id)
  }
  return id
}
const setMenuItemRef = (item: IMenu, element: Element | ComponentPublicInstance | null) => {
  const key = menuItemId(item)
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
  if (item.disabled) return item.disabledStatusKey ? menuText(item.disabledStatusKey) : ''
  return item.children?.length ? '›' : item.shortcutKey
}
const isMenuItemOver = (item: IMenu) =>
  !item.disabled &&
  (item === hoverItem.value ||
    (hoverItem.value !== null && item.children?.includes(hoverItem.value)))
const isMenuItemEnabled = (item: IMenu) => !item.disabled
const menuButtonClick = (item: IMenu) => {
  if (item.disabled) return
  if (item.children?.length) {
    collapsedParent.value = null
    explicitParent.value = item
    hoverItem.value = item
    void updateSubmenuPosition()
    return
  }
  requestClose(item)
}
const cancelMenuLeave = () => {
  clearTimeout(leaveTimer)
  cancelSubmenuIntent()
}
const mouseover = (item: IMenu) => {
  clearTimeout(leaveTimer)
  if (item.disabled) return
  const currentParent = submenuParent.value
  const staysInCurrentSubmenu =
    currentParent && (item === currentParent || currentParent.children?.includes(item))
  if (staysInCurrentSubmenu) {
    cancelSubmenuIntent()
    collapsedParent.value = null
    hoverItem.value = item
    return
  }
  if (currentParent && isMovingTowardSubmenu()) {
    cancelSubmenuIntent()
    submenuIntentTimer = setTimeout(() => {
      submenuIntentTimer = undefined
      collapsedParent.value = null
      hoverItem.value = item
    }, 180)
    return
  }
  cancelSubmenuIntent()
  collapsedParent.value = null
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
  const anchor = parent && menuButtonRefs.value[menuItemId(parent)]
  if (!anchor || !submenu || !menuRef.value) return
  const rect = anchor.getBoundingClientRect()
  const menuRect = menuRef.value.getBoundingClientRect()
  if (rect.bottom <= menuRect.top || rect.top >= menuRect.bottom) {
    returnToMain()
    return
  }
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
  cancelMenuLeave()
  if (collapsedParent.value !== item) collapsedParent.value = null
  const parent = submenuParent.value
  if (parent) menuButtonRefs.value[menuItemId(parent)]?.scrollIntoView({ block: 'nearest' })
  if (parent && item !== parent) explicitParent.value = parent
  await updateSubmenuPosition()
  menuButtonRefs.value[menuItemId(item)]?.scrollIntoView({ block: 'nearest' })
}
const returnToMain = () => {
  const parent = submenuParent.value
  if (!parent) return
  cancelMenuLeave()
  collapsedParent.value = parent
  explicitParent.value = null
  hoverItem.value = parent
}
const handleEscape = () => {
  if (submenuParent.value) returnToMain()
  else requestClose('cancel')
  return false
}
const handleGlobalPointerDown = (event: MouseEvent) => {
  if (!isVisible.value) return
  const target = event.target as Node | null
  if (target && (menuRef.value?.contains(target) || submenuRef.value?.contains(target))) return
  requestClose('cancel', false)
}
onMounted(() => {
  const focused = menuRef.value?.ownerDocument.activeElement
  opener = focused instanceof HTMLElement ? focused : null
  menuRef.value?.focus({ preventScroll: true })
  void updateMenuPosition()
  window.addEventListener('resize', updateMenuPosition)

  const getMainNavigableItems = () => props.menuArr.flat(1).filter(isMenuItemEnabled)
  const getActiveSubmenuItems = () => {
    const hovered = hoverItem.value
    const parent = submenuParent.value
    if (!hovered || !parent) return null
    if (hovered === parent && explicitParent.value !== parent) return null
    const children = (parent.children || []).filter(isMenuItemEnabled)
    return children.length > 0 ? children : null
  }
  const navigateVertical = (direction: -1 | 1) => {
    const submenuItems = getActiveSubmenuItems()
    if (submenuItems) {
      const currentIndex = hoverItem.value === null ? -1 : submenuItems.indexOf(hoverItem.value)
      const nextIndex =
        direction === -1
          ? currentIndex <= 0
            ? submenuItems.length - 1
            : currentIndex - 1
          : currentIndex < 0 || currentIndex >= submenuItems.length - 1
            ? 0
            : currentIndex + 1
      hoverItem.value = submenuItems[nextIndex]
      void revealKeyboardItem()
      return false
    }
    const mainItems = getMainNavigableItems()
    if (mainItems.length === 0) return false
    const currentRoot = submenuParent.value || hoverItem.value
    const currentIndex = currentRoot === null ? -1 : mainItems.indexOf(currentRoot)
    const nextIndex =
      direction === -1
        ? currentIndex <= 0
          ? mainItems.length - 1
          : currentIndex - 1
        : currentIndex < 0 || currentIndex >= mainItems.length - 1
          ? 0
          : currentIndex + 1
    const nextItem = mainItems[nextIndex]
    collapsedParent.value = nextItem.children?.length ? nextItem : null
    explicitParent.value = null
    hoverItem.value = nextItem
    void revealKeyboardItem()
    return false
  }

  hotkeys('w,up', uuid, () => navigateVertical(-1))
  hotkeys('s,down', uuid, () => navigateVertical(1))
  const enterSubmenu = (item: IMenu) => {
    const child = item.children?.find(isMenuItemEnabled)
    if (!child) return
    collapsedParent.value = null
    explicitParent.value = item
    hoverItem.value = child
    void revealKeyboardItem()
  }
  hotkeys('right', uuid, () => {
    if (hoverItem.value && isMenuItemEnabled(hoverItem.value)) enterSubmenu(hoverItem.value)
    return false
  })
  hotkeys('left', uuid, () => {
    returnToMain()
    return false
  })
  hotkeys('E,Enter', uuid, (event) => {
    if (event.repeat || isClosing.value) return false
    if (hoverItem.value === null) {
      const mainItems = getMainNavigableItems()
      if (mainItems.length === 0) return false
      hoverItem.value = mainItems[0]
    }
    const item = hoverItem.value
    if (item && isMenuItemEnabled(item)) {
      if (item.children?.some(isMenuItemEnabled)) enterSubmenu(item)
      else menuButtonClick(item)
    }
    return false
  })
  hotkeys('esc', uuid, handleEscape)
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
      role="menu"
      :aria-activedescendant="hoverItem ? menuItemId(hoverItem) : undefined"
      tabindex="-1"
      :class="{
        'menu--fit-content': fitContent,
        stackedBehind: stackedSubmenuOpen
      }"
      :style="{
        top: positionTop + 'px',
        left: positionLeft + 'px',
        maxHeight: maxMenuHeight + 'px'
      }"
      @keydown.tab.prevent="requestClose('cancel')"
      @keydown.esc.stop.prevent="handleEscape"
      @click.stop="() => {}"
      @mouseenter="cancelMenuLeave"
      @mousemove.passive="recordMainPointer"
      @mouseleave.stop="mouseleave"
      @scroll.passive="updateSubmenuPosition"
    >
      <div v-for="item of props.menuArr" :key="item[0]?.menuName" class="menuGroup">
        <div
          v-for="button of item"
          :id="menuItemId(button)"
          :key="button.menuName"
          :ref="(el) => setMenuItemRef(button, el)"
          class="menuButton"
          role="menuitem"
          :aria-expanded="button.children?.length ? submenuParent === button : undefined"
          :aria-owns="submenuParent === button ? `${uuid}-submenu` : undefined"
          :aria-haspopup="button.children?.length ? 'menu' : undefined"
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
          <ContextMenuIcon :action="button.menuName" />
          <span class="label">{{ itemText(button) }}</span>
          <span :class="{ menuButtonStatus: button.disabled }">{{
            resolveTrailingText(button)
          }}</span>
          <bubbleBox
            v-if="button.disabled && resolveDisabledReason(button)"
            :dom="menuButtonRefs[menuItemId(button)] || undefined"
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
      :id="`${uuid}-submenu`"
      ref="submenuRef"
      data-frkb-context-menu="true"
      class="submenu unselectable"
      role="menu"
      tabindex="-1"
      :aria-activedescendant="
        hoverItem && hoverItem !== submenuParent ? menuItemId(hoverItem) : undefined
      "
      :class="{ measuring: submenuStacked && !explicitParent }"
      :style="{ top: submenuTop + 'px', left: submenuLeft + 'px', maxHeight: maxMenuHeight + 'px' }"
      @keydown.tab.prevent="requestClose('cancel')"
      @keydown.esc.stop.prevent="handleEscape"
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
        :id="menuItemId(child)"
        :key="child.cueTemplate?.id ?? child.menuName"
        :ref="(el) => setMenuItemRef(child, el)"
        class="submenuButton"
        role="menuitem"
        :class="{
          menuButtonOver: !child.disabled && hoverItem === child,
          submenuButtonDisabled: child.disabled
        }"
        :data-permanent="child.menuName.startsWith('recycleBin.permanentlyDelete') || undefined"
        :aria-disabled="child.disabled ? 'true' : 'false'"
        @click.stop="menuButtonClick(child)"
        @mouseover.stop="mouseover(child)"
        @contextmenu.stop.prevent="menuButtonClick(child)"
      >
        <ContextMenuIcon :action="child.menuName" />
        <span class="label">{{ itemText(child) }}</span>
        <span :class="{ menuButtonStatus: child.disabled }">{{ resolveTrailingText(child) }}</span>
        <bubbleBox
          v-if="child.disabled && resolveDisabledReason(child)"
          :dom="menuButtonRefs[menuItemId(child)] || undefined"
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

.menu.menu--fit-content {
  min-width: 0;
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
  border: 1px solid var(--border-strong, var(--border));
  border-radius: 6px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.36);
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
  grid-template-columns: 17px minmax(0, 1fr) auto;
  align-items: center;
  gap: 9px;
  box-sizing: border-box;
  min-height: 29px;
  padding: 4px 9px;
  border-radius: 4px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.menuIcon {
  color: var(--text-weak);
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
.menuButtonOver:not(.menuButtonDisabled):not(.submenuButtonDisabled),
.menuButton:not(.menuButtonDisabled):hover,
.submenuButton:not(.submenuButtonDisabled):hover,
.back:hover {
  background: var(--accent);
  color: #ffffff;
}
.menuButtonOver:not(.menuButtonDisabled):not(.submenuButtonDisabled) > span:last-of-type,
.menuButton:not(.menuButtonDisabled):hover > span:last-of-type,
.submenuButton:not(.submenuButtonDisabled):hover > span:last-of-type {
  color: rgba(255, 255, 255, 0.85);
}
.menuButtonOver:not(.menuButtonDisabled):not(.submenuButtonDisabled) .menuIcon,
.menuButton:not(.menuButtonDisabled):hover .menuIcon,
.submenuButton:not(.submenuButtonDisabled):hover .menuIcon {
  color: #ffffff;
}
[data-permanent],
[data-permanent] .menuIcon {
  color: var(--danger-text);
}
.menuButtonDisabled,
.submenuButtonDisabled {
  color: var(--text-weak);
  opacity: 0.7;
  cursor: default;
}
.menuButtonDisabled:hover,
.submenuButtonDisabled:hover {
  background: transparent;
  color: var(--text-weak);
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
  cursor: pointer;
}
.back:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
</style>
