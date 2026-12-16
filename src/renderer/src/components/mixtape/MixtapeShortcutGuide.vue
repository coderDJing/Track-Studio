<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import { getMixtapeShortcutGroups } from '@renderer/composables/mixtape/mixtapeShortcuts'
import { useMixtapeShortcutLabels } from '@renderer/composables/mixtape/useMixtapeShortcutLabels'

const props = defineProps<{ stemMode: boolean }>()
const { t } = useI18n()
const { isMac, formatChord } = useMixtapeShortcutLabels()
const groups = computed(() => getMixtapeShortcutGroups(isMac.value, props.stemMode))
const query = ref('')
const activeCategory = ref('all')
const categoryChoices = computed(() => ['all', ...groups.value.map((g) => g.title)])
const filteredGroups = computed(() => {
  const needle = query.value.trim().toLowerCase()
  const scoped =
    activeCategory.value === 'all'
      ? groups.value
      : groups.value.filter((group) => group.title === activeCategory.value)
  if (!needle) return scoped
  return scoped
    .map((group) => ({
      ...group,
      rows: group.rows.filter((row) => {
        const label = t(row.label).toLowerCase()
        const hint = row.hint ? t(row.hint).toLowerCase() : ''
        const chords = row.chords.map((c) => formatChord(c).toLowerCase()).join(' ')
        return label.includes(needle) || hint.includes(needle) || chords.includes(needle)
      })
    }))
    .filter((group) => group.rows.length > 0)
})
function onSearchKeydown(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.key === 'Enter' || event.key === 'ArrowDown') {
    event.preventDefault()
    searchInput.value?.blur()
    panel.value?.focus({ preventScroll: true })
    return
  }
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    const digitMatch = /^Digit([1-9])$/.exec(event.code)
    if (digitMatch) {
      const cat = categoryChoices.value[Number(digitMatch[1]) - 1]
      if (cat) {
        event.preventDefault()
        activeCategory.value = cat
      }
      return
    }
    if (
      event.code === 'BracketLeft' ||
      event.code === 'BracketRight' ||
      event.key === '[' ||
      event.key === ']'
    ) {
      event.preventDefault()
      stepCategory(event.code === 'BracketRight' || event.key === ']' ? 1 : -1)
    }
  }
}
function stepCategory(dir: 1 | -1) {
  const list = categoryChoices.value
  if (list.length < 2) return
  const idx = Math.max(0, list.indexOf(activeCategory.value))
  const next = list[Math.max(0, Math.min(list.length - 1, idx + dir))]
  if (next) activeCategory.value = next
}
function onCategoryWheel(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  stepCategory(delta > 0 ? 1 : -1)
}
function onTabsKeydown(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight', '[', ']', 'Home', 'End'].includes(event.key)) return
  const row = event.currentTarget as HTMLElement | null
  if (!row) return
  const buttons = [...row.querySelectorAll<HTMLButtonElement>('button.shortcut-guide__tab')]
  if (!buttons.length) return
  const idx = buttons.indexOf(document.activeElement as HTMLButtonElement)
  event.preventDefault()
  event.stopPropagation()
  const forward = event.key === 'ArrowRight' || event.key === ']'
  const nextIdx =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : ((idx < 0 ? 0 : idx) + (forward ? 1 : -1) + buttons.length) % buttons.length
  const nextCat = categoryChoices.value[nextIdx]
  if (nextCat) activeCategory.value = nextCat
  buttons[nextIdx]?.focus({ preventScroll: true })
}
function onGuidePanelKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.shiftKey) return
  const inSearch =
    event.target instanceof HTMLElement && !!event.target.closest('input, textarea, select')
  if (!event.altKey && inSearch) return
  const digitMatch = /^Digit([1-9])$/.exec(event.code)
  if (digitMatch) {
    const cat = categoryChoices.value[Number(digitMatch[1]) - 1]
    if (cat) {
      event.preventDefault()
      event.stopPropagation()
      activeCategory.value = cat
    }
    return
  }
  if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    event.preventDefault()
    event.stopPropagation()
    stepCategory(event.code === 'BracketRight' || event.key === ']' ? 1 : -1)
  } else if (!inSearch && !event.altKey) {
    if (event.key === '/') {
      event.preventDefault()
      event.stopPropagation()
      searchInput.value?.focus({ preventScroll: true })
      searchInput.value?.select()
      return
    }
    scrollGuide(event)
  }
}
const filteredCount = computed(() =>
  filteredGroups.value.reduce((total, group) => total + group.rows.length, 0)
)
const anchor = useTemplateRef<HTMLButtonElement>('anchor')
const bubble = useTemplateRef<InstanceType<typeof bubbleBox>>('bubble')
const panel = useTemplateRef<HTMLElement>('panel')
const searchInput = useTemplateRef<HTMLInputElement>('searchInput')
const guideId = useId()

function toggleGuide() {
  if (panel.value) {
    bubble.value?.hide()
    return
  }
  bubble.value?.show()
  void nextTick(() => searchInput.value?.focus({ preventScroll: true }))
}

function handleAnchorBlur(event: FocusEvent) {
  const next = event.relatedTarget
  if (next instanceof Node && panel.value?.contains(next)) return
  bubble.value?.hide()
}

function handleGlobalShortcut(event: KeyboardEvent) {
  if (
    event.key !== '?' ||
    event.repeat ||
    event.defaultPrevented ||
    event.isComposing ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    document.querySelector('[aria-modal="true"], .dialog-visible, :popover-open') ||
    (event.target instanceof HTMLElement &&
      event.target.closest('input,select,textarea,[contenteditable="true"]'))
  )
    return
  event.preventDefault()
  toggleGuide()
}

onMounted(() => window.addEventListener('keydown', handleGlobalShortcut))
onUnmounted(() => window.removeEventListener('keydown', handleGlobalShortcut))

function scrollGuide(event: KeyboardEvent) {
  const el = panel.value
  if (!el) return
  if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault()
    event.stopPropagation()
    el.scrollTo({ top: event.key === 'Home' ? 0 : el.scrollHeight })
    return
  }
  const distance = {
    ArrowDown: 32,
    ArrowUp: -32,
    PageDown: el.clientHeight,
    PageUp: -el.clientHeight
  }
  const delta = distance[event.key as keyof typeof distance]
  if (!delta) return
  event.preventDefault()
  event.stopPropagation()
  el.scrollBy(0, delta)
}

watch(panel, (el, _, onCleanup) => {
  if (!el) {
    query.value = ''
    activeCategory.value = 'all'
    return
  }
  const dismiss = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    if (query.value) {
      query.value = ''
      return
    }
    if (activeCategory.value !== 'all') {
      activeCategory.value = 'all'
      return
    }
    bubble.value?.hide()
  }
  window.addEventListener('keydown', dismiss, true)
  onCleanup(() => window.removeEventListener('keydown', dismiss, true))
})
</script>

<template>
  <button
    ref="anchor"
    type="button"
    class="shortcut-guide-trigger"
    :aria-label="t('mixtape.shortcuts.title')"
    :aria-describedby="panel ? guideId : undefined"
    @focus="bubble?.show()"
    @blur="handleAnchorBlur"
    @click.stop="toggleGuide"
    @keydown.space.stop
    @keydown="scrollGuide"
  >
    <svg viewBox="0 0 20 16" fill="none" aria-hidden="true">
      <rect
        x="1.5"
        y="2"
        width="17"
        height="12"
        rx="2.5"
        stroke="currentColor"
        stroke-width="1.3"
      />
      <path
        d="M5 5.8h.6m2.6 0h.6m2.6 0h.6m2.6 0h.6M5 8.3h.6m2.6 0h.6m2.6 0h.6m2.6 0h.6M7 10.8h6"
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linecap="round"
      />
    </svg>
  </button>
  <bubbleBox
    ref="bubble"
    :dom="anchor"
    :max-width="620"
    :show-delay="160"
    :hide-delay="220"
    interactive
  >
    <div
      :id="guideId"
      ref="panel"
      class="shortcut-guide"
      role="tooltip"
      @wheel.stop
      @keydown="onGuidePanelKeydown"
    >
      <div class="shortcut-guide__head">
        <h2>{{ t('mixtape.shortcuts.title') }}</h2>
        <div class="shortcut-guide__search-wrap">
          <input
            ref="searchInput"
            v-model="query"
            type="search"
            class="shortcut-guide__search"
            data-shortcut-search
            :placeholder="t('mixtape.studio.shortcutSearchPlaceholder')"
            :aria-label="t('mixtape.studio.shortcutSearchPlaceholder')"
            @keydown="onSearchKeydown"
            @click.stop
          />
          <output
            v-if="query.trim() || activeCategory !== 'all'"
            class="shortcut-guide__count"
            aria-live="polite"
            >{{ filteredCount }}</output
          >
        </div>
      </div>
      <div
        class="shortcut-guide__tabs"
        role="group"
        :aria-label="t('mixtape.shortcuts.title')"
        @wheel.prevent="onCategoryWheel"
        @keydown="onTabsKeydown"
      >
        <button
          v-for="cat in categoryChoices"
          :key="cat"
          type="button"
          class="shortcut-guide__tab"
          :data-shortcut-cat="cat"
          :aria-pressed="activeCategory === cat"
          @click.stop="activeCategory = cat"
        >
          {{ cat === 'all' ? t('mixtape.shortcuts.allCategories') : t(cat) }}
        </button>
      </div>
      <div
        v-if="filteredGroups.length"
        class="shortcut-guide__groups"
        :class="{ 'is-single': filteredGroups.length === 1 }"
      >
        <section v-for="group in filteredGroups" :key="group.title">
          <h3>{{ t(group.title) }}</h3>
          <dl>
            <div v-for="row in group.rows" :key="row.label" class="shortcut-guide__row">
              <dt>{{ t(row.label) }}</dt>
              <dd>
                <template v-for="(chord, i) in row.chords" :key="chord">
                  <span v-if="i" class="shortcut-guide__or">/</span>
                  <kbd>{{ formatChord(chord) }}</kbd>
                </template>
              </dd>
              <dd v-if="row.hint" class="shortcut-guide__hint">{{ t(row.hint) }}</dd>
            </div>
          </dl>
        </section>
      </div>
      <p v-else class="shortcut-guide__empty">{{ t('mixtape.studio.shortcutSearchEmpty') }}</p>
    </div>
  </bubbleBox>
</template>

<style scoped lang="scss">
.shortcut-guide-trigger {
  display: grid;
  place-items: center;
  flex: none;
  width: 28px;
  height: 26px;
  margin-inline-end: 5px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-secondary);
  cursor: help;
  -webkit-app-region: no-drag;
}
.shortcut-guide-trigger:hover,
.shortcut-guide-trigger:focus-visible {
  background: var(--hover);
  color: var(--text);
}
.shortcut-guide-trigger:focus-visible {
  outline: 1px solid var(--accent);
}
.shortcut-guide-trigger svg {
  width: 17px;
  height: 15px;
}
.shortcut-guide {
  box-sizing: border-box;
  width: min(560px, calc(100vw - 44px));
  max-height: calc(100vh - 65px);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 8px 5px;
  color: var(--text);
}
.shortcut-guide h2 {
  margin: 0 0 12px;
  font-size: 14px;
  font-weight: 600;
}
.shortcut-guide__search-wrap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.shortcut-guide__count {
  font-size: 11px;
  color: var(--text-weak);
  font-variant-numeric: tabular-nums;
  min-width: 2ch;
  text-align: right;
}
.shortcut-guide__groups {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 22px;
}
.shortcut-guide__groups.is-single {
  grid-template-columns: minmax(0, 1fr);
}
.shortcut-guide__tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-bottom: 10px;
}
.shortcut-guide__tab {
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
  color: var(--text-secondary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.shortcut-guide__tab:hover {
  background: var(--hover);
  color: var(--text);
}
.shortcut-guide__tab[aria-pressed='true'] {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 15%, var(--bg));
  color: var(--text);
  font-weight: 600;
}
.shortcut-guide h3 {
  margin: 0 0 4px;
  padding-top: 8px;
  border-top: 1px solid var(--border);
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 600;
}
.shortcut-guide dl,
.shortcut-guide dd {
  margin: 0;
}
.shortcut-guide dd {
  display: flex;
  align-items: center;
  gap: 3px;
}
.shortcut-guide__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 8px;
  min-height: 23px;
}
.shortcut-guide__hint {
  grid-column: 1 / -1;
  padding: 0 0 5px;
  color: var(--text-secondary);
  font-size: 11px;
  line-height: 1.45;
}
.shortcut-guide kbd {
  flex: none;
  padding: 1px 4px;
  border: 1px solid var(--border);
  border-radius: 3px;
  color: var(--text);
  font:
    11px/1.2 ui-monospace,
    monospace;
  white-space: nowrap;
}
.shortcut-guide__or {
  color: var(--text-weak);
  font-size: 10px;
}
@media (max-width: 610px) {
  .shortcut-guide {
    width: min(300px, calc(100vw - 44px));
  }
  .shortcut-guide__groups {
    grid-template-columns: minmax(0, 1fr);
  }
}
.shortcut-guide__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
}

.shortcut-guide__head h2 {
  margin: 0;
}

.shortcut-guide__search {
  width: 190px;
  max-width: 55%;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
  color: var(--text);
  font-size: 11px;
}

.shortcut-guide__empty {
  margin: 12px 0;
  color: var(--text-weak);
  font-size: 12px;
  text-align: center;
}
</style>
