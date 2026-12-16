<template>
  <div
    ref="triggerRef"
    :id="id"
    class="base-select"
    :class="{
      'base-select--compact': size === 'compact',
      'base-select--open': isOpen && !disabled,
      'base-select--disabled': disabled
    }"
    :style="wrapperStyle"
    role="combobox"
    :aria-expanded="isOpen"
    :aria-controls="isOpen ? listboxId : undefined"
    :aria-activedescendant="isOpen && highlightIndex >= 0 ? optionId(highlightIndex) : undefined"
    :aria-disabled="disabled"
    :aria-label="ariaLabel"
    :aria-labelledby="ariaLabel ? undefined : fieldLabelId"
    :tabindex="disabled ? -1 : 0"
    @click="toggleDropdown"
    @keydown="handleKeydown"
  >
    <div class="base-select__value">
      <span v-if="selectedLabel">{{ selectedLabel }}</span>
      <span v-else class="base-select__placeholder">{{ placeholder }}</span>
    </div>
    <div class="base-select__arrow" aria-hidden="true">
      <svg viewBox="0 0 16 16" focusable="false">
        <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" />
      </svg>
    </div>
    <Teleport :to="triggerRef?.closest('dialog') ?? 'body'">
      <transition name="base-select-fade">
        <div
          v-if="isOpen"
          ref="panelRef"
          class="base-select__floating"
          :class="{ 'base-select__floating--compact': size === 'compact' }"
          :style="panelStyle"
          @pointerdown.stop
          @mousedown.stop.prevent
          @keydown="handleKeydown"
        >
          <OverlayScrollbarsComponent
            v-if="isOpen"
            class="base-select__dropdown"
            :options="scrollbarOptions"
            element="div"
            :style="{ maxHeight: panelStyle.maxHeight }"
            @click.stop
          >
            <ul
              :id="listboxId"
              class="base-select__dropdown-list"
              role="listbox"
              :aria-label="ariaLabel"
              :aria-labelledby="ariaLabel ? undefined : fieldLabelId"
            >
              <li
                v-for="(option, index) in normalizedOptions"
                :id="optionId(index)"
                :key="getOptionKey(option, index)"
                class="base-select__option"
                :class="{
                  'is-selected': option.value === modelValue,
                  'is-highlighted': index === highlightIndex,
                  'is-disabled': option.disabled
                }"
                role="option"
                :aria-disabled="!!option.disabled"
                :aria-selected="option.value === modelValue"
                @pointermove="!option.disabled && (highlightIndex = index)"
                @click.stop="selectOption(option)"
              >
                <slot name="option" :option="option">
                  {{ option.label }}
                </slot>
              </li>
              <li v-if="!normalizedOptions.length" class="base-select__empty">
                {{ emptyText }}
              </li>
            </ul>
          </OverlayScrollbarsComponent>
        </div>
      </transition>
    </Teleport>
  </div>
  <bubbleBox
    v-if="showBubble && !isOpen"
    :dom="triggerRef || undefined"
    :title="selectedLabel || placeholder"
  />
</template>

<script setup lang="ts">
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type PropType
} from 'vue'
import { v4 as uuidV4 } from 'uuid'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { useAnchoredPopover } from '@renderer/composables/useAnchoredPopover'
import bubbleBox from '@renderer/components/bubbleBox.vue'

type SelectValue = string | number | boolean | null | undefined

export interface SelectOption {
  label: string
  value: SelectValue
  disabled?: boolean
}

const props = defineProps({
  id: String,
  modelValue: {
    type: [String, Number, Boolean, Object] as PropType<SelectValue>,
    default: undefined
  },
  options: {
    type: Array as PropType<SelectOption[]>,
    default: () => []
  },
  placeholder: {
    type: String,
    default: ''
  },
  disabled: {
    type: Boolean,
    default: false
  },
  ariaLabel: {
    type: String,
    default: undefined
  },
  emptyText: {
    type: String,
    default: '--'
  },
  maxHeight: {
    type: Number,
    default: 220
  },
  width: {
    type: [Number, String],
    default: '200px'
  },
  showBubble: {
    type: Boolean,
    default: true
  },
  size: {
    type: String as PropType<'default' | 'compact'>,
    default: 'default'
  },
  dropdownMinWidth: {
    type: Number,
    default: 0
  }
})

const emit = defineEmits<{
  (event: 'update:modelValue', value: SelectValue): void
  (event: 'change', value: SelectValue): void
}>()

const fieldLabelId = inject<string | undefined>('formFieldLabelId', undefined)
const listboxId = uuidV4()
const optionId = (index: number) => `${listboxId}-option-${index}`
const isOpen = ref(false)
const highlightIndex = ref(-1)
const triggerRef = ref<HTMLElement | null>(null)

const panelRef = ref<HTMLElement | null>(null)
const panelStyle = useAnchoredPopover(isOpen, triggerRef, panelRef, {
  width: (rect) => Math.max(rect.width, props.dropdownMinWidth || 0),
  maxHeight: () => props.maxHeight,
  contentHeight: () => (panelRef.value?.querySelector('ul')?.scrollHeight ?? 0) + 2
})
// 展开首帧浮层尚未定位（隐藏态挂在 body 末尾的文档流中），此时 scrollIntoView
// 会滚动整个页面导致宿主弹窗闪动；必须等浮层定位可见后再滚动高亮项。
watch(
  [highlightIndex, () => panelStyle.value.visibility, () => panelStyle.value.maxHeight],
  async () => {
    if (panelStyle.value.visibility !== 'visible') return
    await nextTick()
    panelRef.value?.querySelector('.is-highlighted')?.scrollIntoView({ block: 'nearest' })
  }
)
watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) closeDropdown()
  }
)

const normalizedOptions = computed(() => props.options ?? [])

const selectedOption = computed(() =>
  normalizedOptions.value.find((option) => option.value === props.modelValue)
)

const selectedLabel = computed(() => selectedOption.value?.label ?? '')

const wrapperStyle = computed(() => {
  if (!props.width) {
    return undefined
  }

  const parsedWidth = typeof props.width === 'number' ? `${props.width}px` : props.width

  return { width: parsedWidth }
})

const scrollbarOptions = {
  scrollbars: {
    autoHide: 'leave' as const,
    autoHideDelay: 50,
    clickScroll: true
  },
  overflow: {
    x: 'hidden',
    y: 'scroll'
  } as const
}

const getOptionKey = (option: SelectOption, index: number) => {
  const { value, label } = option
  if (value !== null && value !== undefined) {
    return typeof value === 'boolean' ? `bool-${value}` : value
  }
  if (label) {
    return `label-${label}-${index}`
  }
  return index
}

const findSelectableIndex = (start: number, direction: 1 | -1) => {
  const options = normalizedOptions.value
  for (let i = start + direction; i >= 0 && i < options.length; i += direction) {
    if (!options[i].disabled) return i
  }
  return start >= 0 && start < options.length && !options[start].disabled ? start : -1
}

const edgeIndex = (direction: 1 | -1) =>
  findSelectableIndex(direction === 1 ? -1 : normalizedOptions.value.length, direction)

const openDropdown = (direction: 1 | -1 = 1) => {
  if (props.disabled || !normalizedOptions.value.length) return
  const currentIndex = normalizedOptions.value.findIndex(
    (option) => option.value === props.modelValue && !option.disabled
  )
  highlightIndex.value = currentIndex < 0 ? edgeIndex(direction) : currentIndex
  isOpen.value = true
}

defineExpose({
  openDropdown() {
    triggerRef.value?.focus({ preventScroll: true })
    openDropdown()
  },
  focus(options?: Parameters<HTMLElement['focus']>[0]) {
    triggerRef.value?.focus(options)
  }
})

const closeDropdown = () => {
  isOpen.value = false
  highlightIndex.value = -1
}

// 设备热插拔等操作会改变选项顺序，高亮应跟随选项本身。
watch(
  () => normalizedOptions.value.map(({ value, disabled }) => ({ value, disabled })),
  (options, previous) => {
    if (!isOpen.value) return
    if (!options.length) {
      closeDropdown()
      return
    }
    const active = previous[highlightIndex.value]
    const index = active
      ? options.findIndex((item) => !item.disabled && item.value === active.value)
      : -1
    if (index >= 0) highlightIndex.value = index
    else openDropdown()
  }
)

const toggleDropdown = () => {
  if (props.disabled) {
    return
  }
  if (isOpen.value) {
    closeDropdown()
  } else {
    openDropdown()
  }
}

const selectOption = (option: SelectOption) => {
  if (option.disabled) {
    triggerRef.value?.focus({ preventScroll: true })
    return
  }
  const changed = option.value !== props.modelValue
  closeDropdown()
  triggerRef.value?.focus({ preventScroll: true })
  emit('update:modelValue', option.value)
  if (changed) {
    emit('change', option.value)
  }
}

const selectByIndex = (index: number) => {
  const option = normalizedOptions.value[index]
  if (!option || option.disabled) {
    return
  }
  selectOption(option)
}

let typeAheadBuffer = ''
let typeAheadTimer: ReturnType<typeof setTimeout> | null = null

const clearTypeAhead = () => {
  typeAheadBuffer = ''
  if (typeAheadTimer) {
    clearTimeout(typeAheadTimer)
    typeAheadTimer = null
  }
}

const findTypeAheadIndex = (query: string) => {
  const options = normalizedOptions.value
  const total = options.length
  if (!total || !query) return -1
  const lower = query.toLowerCase()
  const start = highlightIndex.value >= 0 ? (highlightIndex.value + 1) % total : 0
  for (let step = 0; step < total; step += 1) {
    const idx = (start + step) % total
    const opt = options[idx]
    if (!opt.disabled && opt.label.toLowerCase().startsWith(lower)) return idx
  }
  return -1
}

const handleKeydown = (event: KeyboardEvent) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
    if (isOpen.value) closeDropdown()
    return
  }
  if (event.key === 'Escape' && !isOpen.value) return
  if (event.key === 'Escape') {
    if (event.isComposing || event.keyCode === 229) return
    event.preventDefault()
    event.stopPropagation()
    clearTypeAhead()
    closeDropdown()
    triggerRef.value?.focus({ preventScroll: true })
    return
  }
  if (props.disabled || !normalizedOptions.value.length) {
    if (isOpen.value) event.stopPropagation()
    return
  }

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    event.stopPropagation()
    const direction = event.key === 'ArrowDown' ? 1 : -1
    if (!isOpen.value) openDropdown(direction)
    else highlightIndex.value = findSelectableIndex(highlightIndex.value, direction)
    return
  }

  if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault()
    event.stopPropagation()
    if (!isOpen.value) openDropdown()
    highlightIndex.value = edgeIndex(event.key === 'Home' ? 1 : -1)
    return
  }

  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat || event.isComposing || event.keyCode === 229) return
    if (!isOpen.value) openDropdown()
    else selectByIndex(highlightIndex.value)
    return
  }

  if (event.key === 'Tab') {
    clearTypeAhead()
    closeDropdown()
    return
  }

  if (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.isComposing &&
    event.key.length === 1 &&
    event.key.trim().length === 1
  ) {
    event.preventDefault()
    event.stopPropagation()
    typeAheadBuffer += event.key
    if (typeAheadTimer) clearTimeout(typeAheadTimer)
    typeAheadTimer = setTimeout(clearTypeAhead, 500)
    let matched = findTypeAheadIndex(typeAheadBuffer)
    if (matched === -1 && typeAheadBuffer.length > 1) {
      typeAheadBuffer = event.key
      matched = findTypeAheadIndex(typeAheadBuffer)
    }
    if (matched !== -1) {
      if (!isOpen.value) openDropdown()
      highlightIndex.value = matched
    }
    return
  }

  if (isOpen.value) event.stopPropagation()
}

const handleOpenWindowKeydown = (event: KeyboardEvent) => {
  if (!isOpen.value) return
  const target = event.target
  if (
    target instanceof Node &&
    (triggerRef.value?.contains(target) || panelRef.value?.contains(target))
  ) {
    return
  }
  if (
    event.key === 'Escape' ||
    event.key === 'ArrowDown' ||
    event.key === 'ArrowUp' ||
    event.key === 'Home' ||
    event.key === 'End' ||
    event.key === 'Enter' ||
    event.key === ' ' ||
    event.key === 'Tab' ||
    (!event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.isComposing &&
      event.key.length === 1 &&
      event.key.trim().length === 1)
  ) {
    handleKeydown(event)
  }
}

watch(isOpen, (open) => {
  if (typeof window === 'undefined') return
  if (open) {
    window.addEventListener('keydown', handleOpenWindowKeydown, true)
  } else {
    window.removeEventListener('keydown', handleOpenWindowKeydown, true)
  }
})

const handleInteractionOutside = (event: Event) => {
  if (!isOpen.value || !triggerRef.value) {
    return
  }
  const target = event.target
  if (
    target instanceof Node &&
    (triggerRef.value.contains(target) || panelRef.value?.contains(target))
  ) {
    return
  }
  closeDropdown()
}

onMounted(() => {
  document.addEventListener('pointerdown', handleInteractionOutside, true)
  document.addEventListener('focusin', handleInteractionOutside)
})

onBeforeUnmount(() => {
  clearTypeAhead()
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleOpenWindowKeydown, true)
  }
  document.removeEventListener('pointerdown', handleInteractionOutside, true)
  document.removeEventListener('focusin', handleInteractionOutside)
})
</script>

<style scoped lang="scss">
.base-select {
  position: relative;
  display: inline-flex;
  align-items: center;
  box-sizing: border-box;
  height: 28px;
  min-width: 0;
  max-width: 100%;
  padding: 0 30px 0 10px;
  border: 1px solid var(--vscode-input-border, var(--border));
  border-radius: 4px;
  background-color: var(--vscode-input-bg, var(--bg-elev));
  color: var(--text);
  font-size: 13px;
  cursor: pointer;
  transition: border-color 0.12s ease;
  user-select: none;
  width: 200px;

  &:hover {
    border-color: var(--border-strong, var(--border));
  }

  &:focus-visible {
    outline: none;
    border-color: var(--accent);
    box-shadow: none;
  }
}

.base-select--compact {
  height: 24px;
  padding: 0 22px 0 8px;
  border-radius: 3px;
  font-size: 12px;

  .base-select__arrow {
    right: 4px;
    width: 13px;
    height: 13px;
  }
}

.base-select--disabled {
  cursor: not-allowed;
  color: var(--text-weak);
  border-color: var(--border);
  background-color: var(--bg-chrome, var(--bg));
}

.base-select--open {
  border-color: var(--accent);
  box-shadow: none;
}

.base-select__value {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.base-select__placeholder {
  color: var(--text-weak);
}

.base-select__arrow {
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  width: 16px;
  height: 16px;
  color: var(--text-weak);
  transition: transform 0.2s ease;
  pointer-events: none;

  svg {
    width: 100%;
    height: 100%;
  }
}

.base-select--open .base-select__arrow {
  transform: translateY(-50%) rotate(180deg);
}

.base-select__floating {
  z-index: 79;
  box-sizing: border-box;
}

.base-select__floating--compact .base-select__option {
  padding: 4px 8px;
  font-size: 12px;
}

.base-select__dropdown {
  box-sizing: border-box;
  border-radius: 6px;
  border: 1px solid var(--border-strong, var(--border));
  background-color: var(--bg-elev);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.36);
  overflow: hidden;
}

.base-select__dropdown-list {
  list-style: none;
  padding: 4px;
  margin: 0;
}

.base-select__option {
  overflow-wrap: anywhere;
  padding: 5px 10px;
  border-radius: 4px;
  font-size: 13px;
  line-height: 1.4;
  color: var(--text);
  cursor: pointer;
  transition:
    background-color 0.12s ease,
    color 0.12s ease;

  &.is-selected {
    color: var(--accent-text, var(--accent));
    font-weight: 600;
  }

  &.is-highlighted {
    background-color: var(--accent);
    color: #ffffff;
  }

  &.is-disabled {
    color: var(--text-weak);
    cursor: not-allowed;
  }
}

.base-select__empty {
  padding: 8px 12px;
  font-size: 12px;
  color: var(--text-weak);
  text-align: center;
}

.base-select-fade-enter-active,
.base-select-fade-leave-active {
  transition:
    opacity 0.12s ease,
    transform 0.12s ease;
}

.base-select-fade-enter-from,
.base-select-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
