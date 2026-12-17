<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import type { OverlayScrollbars } from 'overlayscrollbars'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import type {
  SetSyncConflictPreview,
  SetSyncConflictValue,
  SetSyncResolution
} from '@shared/setLibrarySync'
import { t } from '@renderer/utils/translate'
import { i18n } from '@renderer/i18n'
import { formatAnalysisRuntimeBytes } from '@renderer/utils/analysisRuntimeDownloadUi'

const props = defineProps<{
  conflicts: SetSyncConflictPreview[]
  token: string
  choices: Record<string, SetSyncResolution>
}>()
const emit = defineEmits<{ choose: [key: string, side: SetSyncResolution] }>()
const pageSize = 8
const page = ref(1)
const pageCount = computed(() => Math.max(1, Math.ceil(props.conflicts.length / pageSize)))
const start = computed(() => (page.value - 1) * pageSize)
const rows = computed(() => props.conflicts.slice(start.value, start.value + pageSize))
const allPads = computed(() => props.conflicts.every((c) => c.field.startsWith('hotCue.')))
const resolvedCount = computed(
  () => props.conflicts.filter((c) => Boolean(props.choices[c.id + '/' + c.field])).length
)
const hasUnresolved = computed(() => resolvedCount.value < props.conflicts.length)
const sides = ['local', 'cloud'] as const
const sectionRef = useTemplateRef<HTMLElement>('sectionRef')
const prevButtonRef = useTemplateRef<HTMLButtonElement>('prevButtonRef')
const nextButtonRef = useTemplateRef<HTMLButtonElement>('nextButtonRef')
let listViewport: HTMLElement | undefined

function jumpToNextUnresolved() {
  const total = props.conflicts.length
  if (!total) return
  const searchFrom = Math.min(start.value + pageSize, total)
  let targetIndex = -1
  for (let offset = 0; offset < total; offset++) {
    const idx = (searchFrom + offset) % total
    const item = props.conflicts[idx]
    if (!props.choices[item.id + '/' + item.field]) {
      targetIndex = idx
      break
    }
  }
  if (targetIndex < 0) return
  const targetPage = Math.floor(targetIndex / pageSize) + 1
  if (targetPage !== page.value) navigate(targetPage)
  const localIdx = targetIndex - (targetPage - 1) * pageSize
  void nextTick(() => {
    const row = listViewport?.querySelectorAll<HTMLElement>('.conflict')[localIdx]
    row?.scrollIntoView({ block: 'nearest' })
    row?.querySelector<HTMLInputElement>('input[type="radio"]')?.focus()
  })
}

watch(
  () => props.token,
  () => navigate(1)
)
function bindListViewport(instance: OverlayScrollbars) {
  listViewport = instance.elements().viewport
  listViewport.tabIndex = 0
}
function navigate(next: number) {
  const active = typeof document !== 'undefined' ? document.activeElement : null
  const wasPrev = active !== null && active === prevButtonRef.value
  const wasNext = active !== null && active === nextButtonRef.value
  page.value = next
  if (listViewport) listViewport.scrollTop = 0
  if (wasPrev || wasNext) {
    void nextTick(() => {
      if (wasPrev && page.value === 1) {
        const fallback =
          nextButtonRef.value && !nextButtonRef.value.disabled
            ? nextButtonRef.value
            : (listViewport ?? sectionRef.value)
        fallback?.focus({ preventScroll: true })
      } else if (wasNext && page.value === pageCount.value) {
        const fallback =
          prevButtonRef.value && !prevButtonRef.value.disabled
            ? prevButtonRef.value
            : (listViewport ?? sectionRef.value)
        fallback?.focus({ preventScroll: true })
      }
    })
  }
}
function display(value: SetSyncConflictValue): string {
  if (value.kind === 'text') return value.text
  if (value.kind === 'number') return String(value.value)
  if (value.kind === 'date') {
    const date = new Date(value.value)
    return Number.isFinite(date.getTime())
      ? date.toLocaleString(
          document.documentElement.lang || String(i18n.global.locale.value || '') || undefined
        )
      : '—'
  }
  if (value.kind === 'asset') return formatAnalysisRuntimeBytes(value.size)
  return t(`cloudSync.setLibrary.conflictValues.${value.kind}`)
}
</script>

<template>
  <section
    ref="sectionRef"
    class="conflicts"
    tabindex="-1"
    :aria-label="t('cloudSync.setLibrary.conflicts')"
  >
    <div v-if="allPads && conflicts.length > 0" class="conflict-progress-bar">
      <span aria-live="polite">
        {{
          t('cloudSync.setLibrary.cueResolvedProgress', {
            resolved: resolvedCount,
            total: conflicts.length
          })
        }}
      </span>
      <button
        v-if="hasUnresolved"
        type="button"
        class="jump-unresolved"
        @click="jumpToNextUnresolved"
      >
        {{ t('cloudSync.setLibrary.jumpToNextUnresolved') }}
      </button>
    </div>
    <OverlayScrollbarsComponent
      class="conflict-scroll"
      :options="{
        scrollbars: { autoHide: 'leave', autoHideDelay: 50, clickScroll: true },
        overflow: { x: 'hidden', y: 'scroll' }
      }"
      @os-initialized="bindListViewport"
    >
      <ol class="conflict-list" role="list" :start="start + 1">
        <li v-for="conflict in rows" :key="`${conflict.id}-${conflict.field}`" class="conflict">
          <div class="conflict-heading">
            <strong>{{ conflict.name }}</strong>
            <span>{{
              conflict.field.startsWith('hotCue.')
                ? 'Hot Cue ' + String.fromCharCode(65 + Number(conflict.field.slice(7)))
                : t(`cloudSync.setLibrary.fields.${conflict.field}`)
            }}</span>
          </div>
          <dl class="comparison">
            <div v-for="side in sides" :key="side">
              <dt>
                <label v-if="allPads"
                  ><input
                    type="radio"
                    :name="conflict.id + conflict.field"
                    :checked="choices[conflict.id + '/' + conflict.field] === side"
                    @change="emit('choose', conflict.id + '/' + conflict.field, side)"
                  />
                  {{ t(`cloudSync.setLibrary.conflictValues.${side}`) }} </label
                ><template v-else>{{ t(`cloudSync.setLibrary.conflictValues.${side}`) }}</template>
              </dt>
              <dd :class="{ removed: conflict[side].value.kind === 'removed' }">
                {{ display(conflict[side].value) }}
                <code v-if="conflict[side].value.kind === 'asset'">
                  {{ conflict[side].value.fingerprint }}
                </code>
              </dd>
              <dd v-if="conflict[side].location" class="location">{{ conflict[side].location }}</dd>
            </div>
          </dl>
        </li>
      </ol>
    </OverlayScrollbarsComponent>
    <div v-if="pageCount > 1" class="page-controls">
      <button ref="prevButtonRef" type="button" :disabled="page === 1" @click="navigate(page - 1)">
        {{ t('cloudSync.setLibrary.previousConflicts') }}
      </button>
      <span aria-live="polite">
        {{
          t('cloudSync.setLibrary.conflictRange', {
            start: start + 1,
            end: start + rows.length,
            total: conflicts.length
          })
        }}
      </span>
      <button
        ref="nextButtonRef"
        type="button"
        :disabled="page === pageCount"
        @click="navigate(page + 1)"
      >
        {{ t('cloudSync.setLibrary.nextConflicts') }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.conflicts {
  min-width: 0;
  container-type: inline-size;
}
.conflict-progress-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
  font-size: 12px;
  color: var(--text-secondary);
}
.jump-unresolved {
  font: inherit;
  padding: 2px 8px;
  color: var(--accent);
  background: transparent;
  border: 1px solid var(--border);
  border-radius: 4px;
  cursor: pointer;
}
.jump-unresolved:hover {
  border-color: var(--accent);
  background: var(--hover);
}
.jump-unresolved:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.conflict-scroll {
  max-height: min(37vh, 300px);
  border: 1px solid var(--border);
  border-radius: 6px;
}
.conflict-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.conflict {
  padding: 8px 10px;
  overflow-wrap: anywhere;
  font-size: 12px;
}
.conflict + .conflict {
  border-top: 1px solid var(--border);
}
.conflict-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 8px;
  margin-bottom: 6px;
}
.conflict-heading span,
dt,
.location,
code,
.page-controls span {
  color: var(--text-secondary);
}
.comparison {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  margin: 0;
}
.comparison > div {
  min-width: 0;
  padding: 6px 8px;
  border-radius: 4px;
  background: var(--bg-elev);
}
dt {
  margin-bottom: 2px;
  font-size: 11px;
}
dt label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
}
dt input {
  margin: 0;
  accent-color: var(--accent);
}
dt input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.comparison dd,
.comparison code {
  user-select: text;
}
dd {
  margin: 0;
}
dd.removed {
  color: var(--danger-text);
}
dd.location {
  margin-top: 2px;
}
.page-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
  font-size: 12px;
}
.page-controls button {
  font: inherit;
  padding: 4px 8px;
  color: var(--text);
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 4px;
  cursor: pointer;
}
.page-controls button:disabled {
  opacity: 0.5;
  cursor: default;
}
.page-controls button:hover:enabled {
  border-color: var(--accent);
}
.conflict-scroll:has([data-overlayscrollbars-viewport]:focus-visible),
.page-controls button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
@container (max-width: 300px) {
  .comparison {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
