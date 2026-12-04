<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import bubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import type { MixParamId } from '@renderer/composables/mixtape/useMixtapeMixParamUi'

const props = defineProps<{
  options: { id: MixParamId; labelKey: string }[]
  stem: boolean
  panel: 'order' | 'directory' | null
  transitionNames: string
  canOrder: boolean
}>()
const selected = defineModel<MixParamId>({ required: true })
const emit = defineEmits<{
  closePanel: []
  order: []
  directory: []
}>()
const { t } = useI18n()
const directoryLabel = computed(() =>
  props.transitionNames
    ? t('mixtape.directory.current', { names: props.transitionNames })
    : t('mixtape.directory.title')
)
const arrangementTools = new Set<MixParamId>(['position', 'loop', 'sample'])
const groups = computed(() => [
  {
    label: t('mixtape.workspace.arrange'),
    items: props.options.filter((item) => arrangementTools.has(item.id))
  },
  {
    label: t(props.stem ? 'mixtape.workspace.stem' : 'mixtape.workspace.eq'),
    items: props.options.filter((item) => !arrangementTools.has(item.id))
  }
])
const icons: Record<MixParamId, string> = {
  position: 'M2 4h8v4H2z M7 11h9v4H7z',
  loop: 'M14 6H5a3 3 0 0 0-3 3 M11 3l3 3-3 3 M4 12h9a3 3 0 0 0 3-3 M7 9l-3 3 3 3',
  sample: 'M2 7v4 M5.5 4v10 M9 2v14 M12.5 5v8 M16 7v4',
  gain: 'M3 14l12-10 M4 5h4 M6 3v4 M10 13h4',
  volume: 'M2 7h3l4-4v12l-4-4H2z M12 6a5 5 0 0 1 0 6 M14 3a9 9 0 0 1 0 12',
  high: 'M2 12h4c4 0 4-7 8-7h2',
  mid: 'M2 12h2c2 0 3-7 5-7s3 7 5 7h2',
  low: 'M2 5h3c4 0 4 7 8 7h3',
  vocal: 'M7 7V5a2 2 0 0 1 4 0v2a2 2 0 0 1-4 0z M4 8a5 5 0 0 0 10 0 M9 13v3 M6 16h6',
  inst: 'M5 12V5l9-2v7 M5 12c-3-1-5 1-4 3s5 1 4-3 M14 10c-3-1-5 1-4 3s5 1 4-3',
  bass: 'M2 9c2-8 5-8 7 0s5 8 7 0',
  drums: 'M2 8q7-5 14 0v5q-7 5-14 0z M2 8q7 4 14 0 M6 10v4 M12 10v4 M9 5l5-4'
}
const hints: Partial<Record<MixParamId, string>> = {
  position: 'mixtape.positionModeActionHint',
  loop: 'mixtape.loopEditHint',
  sample: 'mixtape.sampleSelectionHint'
}
</script>

<template>
  <aside class="tool-rail">
    <nav class="tool-groups" data-user-guide-target="mixtape-params">
      <section v-for="group in groups" :key="group.items[0].id" :aria-label="group.label">
        <h2>{{ group.label }}</h2>
        <bubbleBoxTrigger
          v-for="item in group.items"
          :key="item.id"
          tag="button"
          type="button"
          class="tool-row mixtape-param-bar__tab"
          :class="['mixtape-param-bar__tab--' + item.id, { 'is-active': selected === item.id }]"
          :data-user-guide-target="
            ['vocal', 'inst', 'bass', 'drums'].includes(item.id) ? 'mixtape-stem' : undefined
          "
          :aria-pressed="selected === item.id"
          :aria-label="t(item.labelKey)"
          :title="t(hints[item.id] ?? item.labelKey)"
          @click="selected = item.id"
        >
          <svg viewBox="0 0 18 18" aria-hidden="true"><path :d="icons[item.id]" /></svg>
          <span>{{ t(item.labelKey) }}</span>
        </bubbleBoxTrigger>
      </section>
    </nav>
    <div class="project-actions">
      <bubbleBoxTrigger
        id="mixtape-order-toggle"
        tag="button"
        type="button"
        wrapper-tag="span"
        wrapper-style="width: 100%"
        class="tool-row"
        :aria-label="t('mixtape.harmonicOrder.edit')"
        :aria-expanded="panel === 'order'"
        :aria-controls="panel === 'order' ? 'mixtape-order' : undefined"
        :disabled="!canOrder && panel !== 'order'"
        :title="t('mixtape.harmonicOrder.edit')"
        @click="panel === 'order' ? emit('closePanel') : emit('order')"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M3 5h9M3 10h7M3 15h5m7-11v12m-3-3 3 3 3-3" />
        </svg>
        <span>{{ t('mixtape.harmonicOrder.edit') }}</span>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        id="mixtape-directory-toggle"
        tag="button"
        type="button"
        class="tool-row"
        :class="{ 'has-transition': !!transitionNames }"
        :title="directoryLabel"
        :aria-label="directoryLabel"
        :aria-expanded="panel === 'directory'"
        :aria-controls="panel === 'directory' ? 'mixtape-directory' : undefined"
        @click="panel === 'directory' ? emit('closePanel') : emit('directory')"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M3 5h4v4H3zM8 11h4v4H8zM9.5 7H17M14.5 13H17" />
        </svg>
        <span>{{ t('mixtape.directory.title') }}</span>
      </bubbleBoxTrigger>
    </div>
  </aside>
</template>

<style scoped>
.tool-rail {
  --rail-surface: var(--bg);
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: auto;
  border-inline-end: 1px solid var(--border);
  background: var(--rail-surface);
}
.tool-groups {
  padding: 3px 8px 12px;
}
.tool-groups section + section {
  margin-top: 12px;
  padding-top: 8px;
  border-top: 1px solid var(--border);
}
.tool-groups h2 {
  margin: 0;
  padding: 12px 10px 7px;
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
}
.tool-row {
  box-sizing: border-box;
  display: flex;
  width: 100%;
  align-items: center;
  gap: 10px;
  padding: 0 10px;
  margin: 2px 0;
  height: 32px;
  flex: none;
  border: 0;
  border-radius: 4px;
  color: var(--text);
  background: transparent;
  text-align: start;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}
.tool-row svg {
  width: 16px;
  height: 16px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.55;
  stroke-linecap: round;
  stroke-linejoin: round;
  color: var(--text-weak);
}
.tool-row:hover:not(:disabled) {
  background: var(--hover);
}
.tool-row.is-active,
.tool-row[aria-expanded='true'] {
  background: color-mix(in srgb, var(--accent) 13%, var(--rail-surface));
  box-shadow: inset 3px 0 var(--accent);
  font-weight: 600;
}
.tool-row.is-active svg,
.tool-row[aria-expanded='true'] svg {
  color: color-mix(in srgb, var(--accent) 75%, var(--text));
}
.tool-row.has-transition svg {
  color: var(--accent);
}
.tool-row:disabled {
  opacity: 0.45;
  cursor: default;
}
.tool-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.project-actions {
  border-top: 1px solid var(--border);
  padding: 8px;
  margin-top: auto;
}
@media (max-width: 800px) {
  .tool-row span,
  .tool-groups h2 {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    padding: 0;
  }
  .tool-row {
    justify-content: center;
    padding: 0;
  }
  .tool-groups {
    padding-top: 8px;
  }
}
</style>
