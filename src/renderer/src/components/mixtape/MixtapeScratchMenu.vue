<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { readScratch, type ScratchSettings } from '@shared/mixtapeScratch'
import type { StudioFxRange } from '@shared/mixtapeStudioTransitionFx'
import { readFxPresets } from '../../composables/mixtape/studioFxPresets'
import { useScratchFavorites } from '../../composables/mixtape/useScratchFavorites'
import { resolveContextMenuPoint } from '../../utils/contextMenuPosition'
import MixtapeScratchGraph from './MixtapeScratchGraph.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{
  anchor: HTMLElement
  x: number
  y?: number
  insert?: boolean
  hover?: boolean
  range: StudioFxRange
}>()
const emit = defineEmits<{ apply: [range: StudioFxRange, beats: number]; close: [] }>()
const { t } = useI18n()
const tr = (key: string) => t('mixtape.studio.' + key)
const panel = ref<HTMLElement>()
const current = computed(() => readScratch(props.range.scratch))
const { patterns, pinned, togglePin, pinError } = useScratchFavorites()
const error = ref(false)
function readSaved() {
  try {
    return readFxPresets('scratch').map(({ name, range, beats }) => ({
      beats,
      name,
      value: readScratch(range.scratch),
      range
    }))
  } catch {
    error.value = true
    return []
  }
}
const saved = readSaved()
const builtIn = computed(() =>
  patterns.value.map((p) => ({
    key: p.key,
    name: tr('scratchNames.' + p.key),
    value: { pattern: p.pattern, easing: p.easing, incoming: current.value.incoming }
  }))
)
function apply(scratch: ScratchSettings, range?: StudioFxRange, beats = 4) {
  panel.value?.hidePopover()
  const { start, end, scratchDeck } = props.range
  emit('apply', { ...(range ?? props.range), start, end, scratchDeck, scratch }, beats)
}
function edit() {
  panel.value?.hidePopover()
  nextTick(() => {
    const field = document.querySelector<HTMLInputElement>('[data-scratch-pattern]')
    field?.focus()
    field?.select()
  })
}
function onKey(e: KeyboardEvent) {
  if (!panel.value) return
  if (e.key === 'Escape' || e.key === 'ArrowLeft') {
    e.preventDefault()
    panel.value.hidePopover()
    props.anchor.focus({ preventScroll: true })
    return
  }
  if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && /^[1-9]$/.test(e.key)) {
    const item = builtIn.value[Number(e.key) - 1]
    if (item) {
      e.preventDefault()
      apply(item.value)
    }
    return
  }
  if (
    !e.repeat &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.altKey &&
    !e.shiftKey &&
    (e.key === 'f' || e.key === 'F' || e.key === 'p' || e.key === 'P')
  ) {
    const activeChoice = (document.activeElement as HTMLElement | null)?.getAttribute(
      'data-scratch-choice'
    )
    const item = activeChoice
      ? builtIn.value.find((entry) => entry.key === activeChoice)
      : undefined
    if (item) {
      e.preventDefault()
      togglePin(item.value.pattern)
    }
    return
  }
  if (
    !props.insert &&
    !e.repeat &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.altKey &&
    !e.shiftKey &&
    e.code === 'KeyE'
  ) {
    e.preventDefault()
    edit()
    return
  }
  const choices = Array.from(panel.value.querySelectorAll<HTMLButtonElement>('button[data-choice]'))
  if (!choices.length) return
  const index = choices.indexOf(document.activeElement as HTMLButtonElement)
  const next =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? choices.length - 1
        : e.key === 'ArrowUp' || e.code === 'BracketLeft' || e.key === '['
          ? index - 1
          : e.key === 'ArrowDown' || e.code === 'BracketRight' || e.key === ']'
            ? index + 1
            : undefined
  if (next === undefined) return
  e.preventDefault()
  const target = choices[(next + choices.length) % choices.length]
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'nearest' })
}
onMounted(() => {
  const el = panel.value!
  const rect = props.anchor.getBoundingClientRect()
  el.showPopover()
  const point = resolveContextMenuPoint({
    clickX:
      props.hover && rect.right + el.offsetWidth > innerWidth - 8
        ? rect.left - el.offsetWidth
        : props.x,
    clickY: props.y ?? rect.bottom + 3,
    menuWidth: el.offsetWidth,
    menuHeight: el.offsetHeight
  })
  el.style.top = point.y + 'px'
  el.style.left = point.x + 'px'
  el.style.maxHeight = point.maxHeight + 'px'
  if (!props.hover)
    el.querySelector<HTMLElement>(props.insert ? '[data-choice]' : '[aria-current="true"]')?.focus({
      preventScroll: true
    })
})
</script>
<template>
  <section
    ref="panel"
    popover="auto"
    class="scratch-menu"
    data-scratch-menu
    :aria-label="tr('fxPresets')"
    @mousedown.stop
    @pointerdown.stop
    @keydown.stop="onKey"
    @click.stop
    @wheel.stop
    @toggle="!panel?.matches(':popover-open') && emit('close')"
  >
    <button v-if="insert" type="button" data-choice data-scratch-default @click="apply(current)">
      ＋ {{ tr('scratchAddMenu') }} · {{ tr('scratchNames.baby') }}
    </button>
    <button v-else type="button" data-choice data-scratch-edit @click="edit">
      {{ tr('scratchEdit') }}
    </button>
    <span v-if="error || pinError" role="alert">{{ tr('fxPresetError') }}</span>
    <small v-if="saved.length">{{ tr('fxLibraryMine') }}</small>
    <BubbleBoxTrigger
      v-for="item in saved"
      :key="item.name"
      tag="button"
      type="button"
      data-choice
      data-scratch-saved
      :title="item.name"
      @click="apply(item.value, item.range, item.beats)"
    >
      <MixtapeScratchGraph :value="item.value" />
      <span>{{ item.name }}</span>
    </BubbleBoxTrigger>
    <small>{{ tr('fxLibraryStarter') }}</small>
    <div v-for="(item, idx) in builtIn" :key="item.key">
      <button
        type="button"
        data-choice
        :data-scratch-choice="item.key"
        :aria-current="!insert && current.pattern === item.value.pattern"
        @click="apply(item.value)"
      >
        <MixtapeScratchGraph :value="item.value" />
        <span>{{ item.name }}</span>
        <kbd v-if="idx < 9" class="scratch-hotkey">{{ idx + 1 }}</kbd>
      </button>
      <BubbleBoxTrigger
        tag="button"
        type="button"
        class="pin"
        :title="tr(pinned(item.value.pattern) ? 'scratchUnpin' : 'scratchPin')"
        :aria-label="
          tr(pinned(item.value.pattern) ? 'scratchUnpin' : 'scratchPin') + ' · ' + item.name
        "
        :aria-pressed="pinned(item.value.pattern)"
        @click="togglePin(item.value.pattern)"
      >
        {{ pinned(item.value.pattern) ? '♥' : '♡' }}
      </BubbleBoxTrigger>
    </div>
  </section>
</template>
<style scoped>
.scratch-menu {
  position: fixed;
  inset: auto;
  margin: 0;
  padding: 4px;
  box-sizing: border-box;
  width: min(244px, 95vw);
  overflow: auto;
  overscroll-behavior: contain;
  pointer-events: auto;
  background: var(--bg-elev);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 4px;
  font-size: 12px;
}
small {
  display: block;
  padding: 5px 6px;
  border-top: 1px solid var(--border);
  color: var(--text-secondary);
}
div,
button {
  display: flex;
  align-items: center;
}
button {
  width: 100%;
  min-width: 0;
  height: 27px;
  padding: 0 7px;
  gap: 8px;
  border: 0;
  border-radius: 2px;
  color: inherit;
  background: transparent;
  cursor: pointer;
  font: inherit;
}
button:focus-visible {
  outline: 1px solid var(--studio-transition);
  outline-offset: -1px;
}
button:hover {
  background: var(--hover);
}
button[aria-current='true'],
button[aria-pressed='true'],
[role='alert'] {
  color: var(--studio-amber);
}
button span {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
svg {
  flex: none;
  width: 57px;
  height: 20px;
}
.pin {
  width: 27px;
  flex: none;
  justify-content: center;
}
.scratch-hotkey {
  margin-left: auto;
  color: var(--text-weak);
  font-size: 10px;
  font-family: inherit;
}
</style>
