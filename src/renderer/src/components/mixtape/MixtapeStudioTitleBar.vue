<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRuntimeStore } from '@renderer/stores/runtime'
import TitleComponent from '../titleComponent.vue'
import TitleBarAudioVisualizer from '../TitleBarAudioVisualizer.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import MixtapeProjectHomeButton from './MixtapeProjectHomeButton.vue'
import MixtapeShortcutGuide from './MixtapeShortcutGuide.vue'

const props = defineProps<{
  title: string
  projectName: string
  menus: InstanceType<typeof TitleComponent>['$props']['menuOverride']
  project: string
  item: string
  empty: boolean
  tracklist: boolean
  stemMode: boolean
}>()
const coverView = defineModel<boolean>('coverView', { required: true })
const emit = defineEmits<{
  tracklist: [open: boolean]
  menu: [action: string]
  error: [message: string]
}>()
const modes = [
  {
    id: 'studio',
    cover: false,
    label: 'mixtape.studio.workspace.studio',
    hint: 'mixtape.studio.workspace.studioHint',
    path: 'M1 3h16v10H1zM1 9h16M3 5.5h6m1.5 2h4'
  },
  {
    id: 'tracks',
    cover: false,
    label: 'mixtape.studio.panels.tracks',
    hint: 'mixtape.studio.tracklistHint',
    path: 'M5 4h12M5 8h12M5 12h12M1 4h2M1 8h2M1 12h2'
  },
  {
    id: 'carousel',
    cover: true,
    label: 'mixtape.studio.carousel.name',
    hint: 'mixtape.studio.carousel.toggle',
    path: 'M5 3.5h8v9H5zM1 5h2v6H1zm14 0h2v6h-2z'
  }
] as const
function switchView(mode: (typeof modes)[number]) {
  emit('tracklist', mode.id === 'tracks')
  coverView.value = mode.cover
}
function activeWorkspaceId() {
  return props.tracklist ? 'tracks' : coverView.value && !props.empty ? 'carousel' : 'studio'
}
function onWorkspaceWheel(event: WheelEvent) {
  if (props.empty) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const currentId = activeWorkspaceId()
  const idx = modes.findIndex((m) => m.id === currentId)
  if (idx < 0) return
  const next = modes[Math.max(0, Math.min(modes.length - 1, idx + (delta > 0 ? 1 : -1)))]
  if (next && next.id !== currentId) switchView(next)
}
function onWorkspaceKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  const group = event.currentTarget as HTMLElement | null
  if (!group) return
  const buttons = [...group.querySelectorAll<HTMLButtonElement>('button:enabled')]
  if (buttons.length < 2) return
  const idx = buttons.indexOf(event.target as HTMLButtonElement)
  if (idx < 0) return
  let nextIdx = -1
  if (event.key === 'ArrowLeft' || event.code === 'BracketLeft' || event.key === '[')
    nextIdx = (idx + buttons.length - 1) % buttons.length
  else if (event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']')
    nextIdx = (idx + 1) % buttons.length
  else if (event.key === 'Home') nextIdx = 0
  else if (event.key === 'End') nextIdx = buttons.length - 1
  if (nextIdx < 0) return
  event.preventDefault()
  event.stopPropagation()
  const targetBtn = buttons[nextIdx]
  targetBtn?.focus({ preventScroll: true })
  targetBtn?.click()
}
function handleWorkspaceShortcut(event: KeyboardEvent) {
  if (
    !event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.repeat ||
    event.defaultPrevented ||
    event.isComposing ||
    document.querySelector('[aria-modal="true"], .dialog-visible, :popover-open') ||
    (event.target instanceof HTMLElement &&
      event.target.closest('input,select,textarea,[contenteditable="true"]'))
  )
    return
  if (
    !props.empty &&
    (event.code === 'BracketLeft' ||
      event.code === 'BracketRight' ||
      event.key === '[' ||
      event.key === ']')
  ) {
    const curIdx = Math.max(
      0,
      modes.findIndex((m) => m.id === activeWorkspaceId())
    )
    const dir = event.code === 'BracketRight' || event.key === ']' ? 1 : -1
    const nextMode = modes[(curIdx + dir + modes.length) % modes.length]
    if (nextMode) {
      event.preventDefault()
      switchView(nextMode)
    }
    return
  }
  const mode =
    event.code === 'Digit1'
      ? modes[0]
      : event.code === 'Digit2'
        ? modes[1]
        : event.code === 'Digit3'
          ? modes[2]
          : undefined
  if (!mode || (props.empty && mode.id !== 'studio')) return
  event.preventDefault()
  switchView(mode)
}
onMounted(() => window.addEventListener('keydown', handleWorkspaceShortcut))
onUnmounted(() => window.removeEventListener('keydown', handleWorkspaceShortcut))
const { t } = useI18n()
const runtime = useRuntimeStore()
</script>
<template>
  <div class="mixtape-title-wrap">
    <TitleComponent
      control-prefix="mixtapeWindow"
      max-event-channel="mixtapeWindow-max"
      :title-text="title"
      :menu-override="menus"
      :enable-menu-hotkeys="false"
      @open-dialog="emit('menu', $event)"
    >
      <template #meta>
        <template v-if="runtime.platform === 'Mac'">
          <button
            v-for="action in menus?.filter(
              (m) =>
                m.name === 'mixtape.studio.autoMixTitle' || m.name === 'mixtape.cueOverlapTitle'
            )"
            :key="action.name"
            class="mac-mix-action"
            type="button"
            :disabled="action.disabled"
            @click="emit('menu', action.name)"
          >
            {{ t(action.name) }}
          </button>
        </template>
        <BubbleBoxTrigger tag="span" class="workspace-title" :title="title" only-when-overflow>
          <span class="full-title">{{ title }}</span
          ><span class="short-title">{{ projectName }}</span>
        </BubbleBoxTrigger>
      </template>
      <template #rightExtra>
        <div
          class="workspace-switch"
          role="group"
          :aria-label="t('mixtape.studio.workspace.view')"
          @wheel.prevent="onWorkspaceWheel"
          @keydown="onWorkspaceKeydown"
        >
          <BubbleBoxTrigger
            v-for="(mode, index) in modes"
            :key="mode.id"
            tag="button"
            wrapper-tag="span"
            type="button"
            :class="{ 'studio-cover-toggle': mode.cover }"
            :data-studio-mode="mode.id"
            :shortcut="'Alt+' + (index + 1)"
            :aria-label="t(mode.label)"
            :aria-pressed="
              mode.id === (tracklist ? 'tracks' : coverView && !empty ? 'carousel' : 'studio')
            "
            :disabled="empty && mode.id !== 'studio'"
            :title="t(mode.hint)"
            @click="switchView(mode)"
          >
            <svg viewBox="0 0 18 16" aria-hidden="true"><path :d="mode.path" /></svg>
            <span>{{ t(mode.label) }}</span>
          </BubbleBoxTrigger>
        </div>
        <MixtapeProjectHomeButton :project="project" :item="item" @error="emit('error', $event)" />
        <MixtapeShortcutGuide :stem-mode="stemMode" />
        <TitleBarAudioVisualizer target="mixtapeWindow" />
      </template>
    </TitleComponent>
  </div>
</template>
<style scoped lang="scss">
.mixtape-title-wrap {
  background: var(--bg-chrome);
  box-shadow: inset 0 -1px var(--border);
}
.mixtape-title-wrap :deep(.title) {
  display: none;
}
.mixtape-title-wrap :deep(.title-meta) {
  flex: 1;
  max-width: none;
  min-width: 0;
  text-align: center;
  pointer-events: auto;
}
:global(#app.is-mac .mixtape-title-wrap .titleComponent) {
  padding-inline-start: 76px;
}
.mac-mix-action {
  float: left;
  -webkit-app-region: no-drag;
  font: inherit;
  color: var(--text);
  border: none;
  background: transparent;
  border-radius: 3px;
  padding: 2px 6px;
  cursor: pointer;
}
.mac-mix-action:hover:enabled {
  background: var(--hover);
}
.mac-mix-action:disabled {
  color: var(--text-weak);
}
.short-title {
  display: none;
}
.workspace-title {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mixtape-title-wrap :deep(.functionButton) {
  white-space: nowrap;
}
@media (max-width: 980px) {
  .full-title {
    display: none;
  }
  .short-title {
    display: inline;
  }
  .mixtape-title-wrap :deep(.title-audio-visualizer) {
    width: 40px;
    padding-inline: 4px;
  }
}
@media (max-width: 910px) {
  .workspace-switch :deep(button > span) {
    display: none;
  }
  .mixtape-title-wrap :deep(.title-right-extra) {
    margin-left: 4px;
  }
  .mixtape-title-wrap :deep(.title-drag) {
    padding-inline: 5px;
  }
}

.workspace-switch {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--border);
  border-radius: 4px;
  overflow: hidden;
  -webkit-app-region: no-drag;
}
.workspace-switch :deep(button) {
  -webkit-app-region: no-drag;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  svg {
    width: 15px;
    height: 15px;
    fill: none;
    stroke: currentColor;
  }
  &:hover:enabled {
    background: var(--bg-hover);
    color: var(--text);
  }
  &[aria-pressed='true'] {
    color: var(--studio-transition);
    background: color-mix(in srgb, var(--studio-transition) 15%, var(--bg-elev));
  }
  &:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: -2px;
  }
  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
}
</style>
