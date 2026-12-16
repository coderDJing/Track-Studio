<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from 'vue'
import ConfirmDialog from '../confirmDialog.vue'
import { t } from '@renderer/utils/translate'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import type {
  IBatchRenameExecutionResult,
  IBatchRenameExecutionResultItem,
  IBatchRenameExecutionStatus
} from 'src/types/globals'

const props = defineProps<{
  result: IBatchRenameExecutionResult
}>()
const hoveredSource = shallowRef<{ anchor: HTMLElement; path: string } | null>(null)
function showSource(event: MouseEvent, path: string) {
  if (event.currentTarget instanceof HTMLElement && path) {
    hoveredSource.value = { anchor: event.currentTarget, path }
  }
}
const emits = defineEmits(['close'])
const groupTitles = {
  incomplete: 'batchRename.resultLibraryUpdateTitle',
  failed: 'batchRename.resultFailedTitle',
  skipped: 'batchRename.resultSkippedTitle',
  cancelled: 'batchRename.resultCancelledTitle',
  success: 'batchRename.renamedFiles'
} as const
type ResultGroup = keyof typeof groupTitles

function groupForStatus(status: IBatchRenameExecutionStatus): ResultGroup {
  switch (status) {
    case 'success':
    case 'cancelled':
      return status
    case 'library_update_incomplete':
      return 'incomplete'
    case 'hand_skipped':
    case 'unchanged':
    case 'invalid_chars':
    case 'too_long':
    case 'invalid_name':
      return 'skipped'
    default:
      return 'failed'
  }
}
const batchSize = 50
const limits = ref<Partial<Record<ResultGroup, number>>>({})
const showSuccess = ref(false)
const groups = computed(() => {
  const items: Record<ResultGroup, IBatchRenameExecutionResultItem[]> = {
    failed: [],
    incomplete: [],
    skipped: [],
    cancelled: [],
    success: []
  }
  for (const item of props.result.items) items[groupForStatus(item.status)].push(item)
  return (Object.keys(groupTitles) as ResultGroup[])
    .filter((key) => items[key].length)
    .map((key) => ({ key, title: t(groupTitles[key]), items: items[key] }))
})

const incompleteCount = computed(
  () => groups.value.find((group) => group.key === 'incomplete')?.items.length ?? 0
)
const completedCount = computed(() => props.result.summary.success - incompleteCount.value)

async function showMore(key: ResultGroup, event: MouseEvent) {
  const button = event.currentTarget as HTMLButtonElement
  const group = button.closest('.group')
  const start = limits.value[key] ?? batchSize
  limits.value[key] = start + batchSize
  await nextTick()
  group?.querySelectorAll<HTMLElement>('.row')[start]?.focus()
}

const resolveStatusLabel = (status: IBatchRenameExecutionStatus) => {
  switch (status) {
    case 'success':
      return t('batchRename.status.renamed')
    case 'library_update_incomplete':
      return t('batchRename.status.libraryUpdateIncomplete')
    case 'hand_skipped':
      return t('batchRename.status.handSkipped')
    case 'unchanged':
      return t('batchRename.status.unchanged')
    case 'invalid_chars':
      return t('batchRename.status.invalidChars')
    case 'too_long':
      return t('batchRename.status.tooLong')
    case 'invalid_name':
      return t('batchRename.status.invalidName')
    case 'metadata_unreadable':
      return t('batchRename.status.metadataUnreadable')
    case 'source_missing':
      return t('batchRename.status.sourceMissing')
    case 'source_changed':
      return t('batchRename.status.sourceChanged')
    case 'file_in_use':
      return t('batchRename.status.fileInUse')
    case 'permission_denied':
      return t('batchRename.status.permissionDenied')
    case 'target_exists':
      return t('batchRename.status.targetExists')
    case 'cancelled':
      return t('batchRename.status.cancelled')
    case 'failed':
      return t('batchRename.status.failed')
    default:
      return t('batchRename.status.executable')
  }
}
</script>

<template>
  <ConfirmDialog
    :title="t('batchRename.resultTitle')"
    :confirm-show="false"
    can-copy-text
    :inner-width="groups.some((group) => group.key !== 'success') ? 840 : 520"
    @cancel="emits('close')"
  >
    <div class="chips">
      <div class="chip">
        <div class="num">{{ result.summary.total }}</div>
        <div class="cap">{{ t('batchRename.summaryTotal') }}</div>
      </div>
      <div class="chip" :class="{ success: completedCount > 0 }">
        <div class="num">{{ completedCount }}</div>
        <div class="cap">{{ t('batchRename.summarySuccess') }}</div>
      </div>
      <div v-if="incompleteCount" class="chip" :class="{ warning: incompleteCount > 0 }">
        <div class="num">{{ incompleteCount }}</div>
        <div class="cap">{{ t('batchRename.summaryLibraryIncomplete') }}</div>
      </div>
      <div class="chip" :class="{ danger: result.summary.failed > 0 }">
        <div class="num">{{ result.summary.failed }}</div>
        <div class="cap">{{ t('batchRename.summaryFailed') }}</div>
      </div>
      <div class="chip">
        <div class="num">{{ result.summary.skipped }}</div>
        <div class="cap">{{ t('batchRename.summarySkipped') }}</div>
      </div>
      <div v-if="result.summary.cancelled" class="chip">
        <div class="num">{{ result.summary.cancelled }}</div>
        <div class="cap">{{ t('batchRename.resultCancelledTitle') }}</div>
      </div>
    </div>

    <div v-if="groups.length > 0" class="groups">
      <div v-for="group in groups" :key="group.key" class="group">
        <button
          v-if="group.key === 'success'"
          type="button"
          class="group-title success-toggle"
          :aria-expanded="showSuccess"
          @click="showSuccess = !showSuccess"
        >
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3.5 4.5 4.5L6 12.5" /></svg>
          {{ group.title }} ({{ group.items.length }})
        </button>
        <div v-else class="group-title">{{ group.title }} ({{ group.items.length }})</div>
        <template v-if="group.key !== 'success' || showSuccess">
          <div class="columns" aria-hidden="true">
            <span>{{ t('batchRename.columnOriginal') }}</span>
            <span>{{ t('batchRename.columnTarget') }}</span>
            <span>{{ t('batchRename.columnStatus') }}</span>
          </div>
          <div class="rows">
            <dl
              v-for="item in group.items.slice(0, limits[group.key] ?? batchSize)"
              :key="item.id"
              class="row"
              tabindex="-1"
            >
              <div>
                <dt>{{ t('batchRename.columnOriginal') }}</dt>
                <dd
                  class="name"
                  @mouseenter="
                    group.key === 'success' ? showSource($event, item.filePath) : undefined
                  "
                  @mouseleave="hoveredSource = null"
                >
                  <div>{{ item.originalFileName }}</div>
                  <div v-if="group.key !== 'success' && item.filePath" class="row-path">
                    {{ item.filePath }}
                  </div>
                </dd>
              </div>
              <div>
                <dt>{{ t('batchRename.columnTarget') }}</dt>
                <dd class="target">{{ item.targetFileName || '—' }}</dd>
              </div>
              <div>
                <dt>{{ t('batchRename.columnStatus') }}</dt>
                <dd class="status">
                  {{ resolveStatusLabel(item.status) }}
                  <div v-if="item.recoveryFilePath">
                    {{ t('batchRename.recoveryLocation', { path: item.recoveryFilePath }) }}
                  </div>
                </dd>
              </div>
            </dl>
          </div>
          <button
            v-if="(limits[group.key] ?? batchSize) < group.items.length"
            class="more-rows"
            type="button"
            @click="showMore(group.key, $event)"
          >
            {{
              t('batchRename.showNextRows', {
                count: Math.min(batchSize, group.items.length - (limits[group.key] ?? batchSize))
              })
            }}
          </button>
        </template>
      </div>
    </div>
    <bubbleBox v-if="hoveredSource" :dom="hoveredSource.anchor" :title="hoveredSource.path" />
  </ConfirmDialog>
</template>

<style scoped lang="scss">
.chips {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(88px, 100%), 1fr));
  gap: 8px;
  margin-top: 8px;
}

.chip {
  min-width: 0;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-elev);
  display: inline-flex;
  flex-direction: column;
  align-items: center;
}

.chip .num {
  font-size: 18px;
  font-weight: 700;
  color: var(--text);
  line-height: 1;
}

.chip .cap {
  margin-top: 6px;
  font-size: 11px;
  color: var(--text-weak);
}

.chip.danger .num {
  color: var(--danger-text);
}

.chip.warning .num {
  color: var(--warning-text);
}

.chip.success .num {
  color: var(--success-text);
}

.groups {
  container-type: inline-size;
  display: grid;
  margin-top: 14px;
  gap: 12px;
  min-height: 0;
  flex: 1;
}

.group {
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.group-title {
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-elev);
  font-size: 12px;
  font-weight: 700;
  color: var(--text);
}

.success-toggle,
.more-rows {
  border: 0;
  font-family: inherit;
  text-align: start;
  cursor: pointer;
}
.success-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
}
.success-toggle[aria-expanded='false'] {
  border-bottom: 0;
}
.success-toggle svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
}
.success-toggle[aria-expanded='true'] svg {
  transform: rotate(90deg);
}
.more-rows {
  padding: 8px 12px;
  border-top: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
}
.success-toggle:hover,
.more-rows:hover {
  color: var(--accent);
}
.group :focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.columns,
.row {
  margin: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(90px, 0.55fr);
  gap: 10px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  align-items: start;
}

.row:last-child {
  border-bottom: none;
}

.columns,
dt {
  font-size: 12px;
  color: var(--text-weak);
}
dt {
  position: absolute;
  clip-path: inset(50%);
  width: 1px;
  height: 1px;
  overflow: hidden;
}
dd {
  margin: 0;
  font-size: 13px;
  color: var(--text);
  overflow-wrap: anywhere;
}
.row-path {
  margin-top: 2px;
  font-size: 11px;
  color: var(--text-weak);
  overflow-wrap: anywhere;
  user-select: text;
}
@container (max-width: 540px) {
  .columns {
    display: none;
  }
  .row {
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
  }
  .row > div {
    display: grid;
    grid-template-columns: minmax(64px, 25%) minmax(0, 1fr);
    gap: 8px;
  }
  dt {
    position: static;
    clip-path: none;
    width: auto;
    height: auto;
    overflow: visible;
  }
}
</style>
