<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { v4 as uuid } from 'uuid'
import type { ISongInfo } from 'src/types/globals'
import type {
  CueBatchPreview,
  CueBatchRequest,
  CueBatchStatus,
  CueMode,
  CueTarget,
  CueWrite
} from '@shared/cueBatch'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import utils from '@renderer/utils/utils'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import { useCueTemplates } from '@renderer/composables/cueTemplates/useCueTemplates'
import { analyzeMissing, groupMissingAnalysis } from './missingCueAnalysis'

const props = defineProps<{ songs: ISongInfo[]; templateId: string }>()
const emit = defineEmits<{ close: []; apply: [request: CueBatchRequest, tracks: CueWrite[]] }>()
const runtime = useRuntimeStore()
const scope = uuid()
const dialog = ref<HTMLDialogElement>()
const { templates, selectTemplate } = useCueTemplates()
const selected = ref(props.templateId)
const mode = ref<CueMode>('fill')
const modes: CueMode[] = ['fill', 'skip', 'update']
const filter = ref<CueBatchStatus | 'all'>('all')
const statuses = ['all', 'ready', 'partial', 'missing', 'unchanged', 'unavailable'] as const
const page = ref(0)
const pageSize = 40
const rowList = ref<HTMLElement>()
const excluded = ref(new Set<number>())
const details = ref(-1)
const abort = new AbortController()
const error = ref('')
const scanning = ref(true)
const analyzing = ref(false)
const checked = ref(0)
const targets: CueTarget[] = props.songs.map(({ filePath, setItemId }) => ({ filePath, setItemId }))
type Row = CueTarget & CueBatchPreview & { index: number; name: string }
const rows = shallowRef<Row[]>([])
const selectedTemplate = computed(() => templates.value.find((item) => item.id === selected.value))
const request = shallowRef<CueBatchRequest>()
const totals = computed(() => {
  const counts = {
    all: rows.value.length,
    ready: 0,
    partial: 0,
    missing: 0,
    unchanged: 0,
    unavailable: 0
  }
  for (const row of rows.value) counts[row.status]++
  return counts
})
const visible = computed(() =>
  filter.value === 'all' ? rows.value : rows.value.filter((row) => row.status === filter.value)
)
const pageRows = computed(() =>
  visible.value.slice(page.value * pageSize, (page.value + 1) * pageSize)
)
const pageCount = computed(() => Math.ceil(visible.value.length / pageSize))
const candidates = computed(() => visible.value.filter((row) => row.signature))
const checkedCount = computed(
  () => candidates.value.filter((row) => !excluded.value.has(row.index)).length
)
const missing = computed(() => groupMissingAnalysis(rows.value, excluded.value))
const busy = computed(() => scanning.value || analyzing.value)
const writes = computed(() =>
  rows.value.flatMap((row) =>
    row.signature && !excluded.value.has(row.index)
      ? [{ filePath: row.filePath, setItemId: row.setItemId, signature: row.signature }]
      : []
  )
)
const time = (sec: number) => {
  const ms = Math.round(sec * 1000)
  return (
    Math.floor(ms / 60000) +
    ':' +
    String(Math.floor(ms / 1000) % 60).padStart(2, '0') +
    '.' +
    String(ms % 1000).padStart(3, '0')
  )
}
function toggle(index: number) {
  if (excluded.value.has(index)) excluded.value.delete(index)
  else excluded.value.add(index)
}
function toggleVisible() {
  const all = checkedCount.value === candidates.value.length
  for (const row of candidates.value) {
    if (all) excluded.value.add(row.index)
    else excluded.value.delete(row.index)
  }
}
let generation = 0
async function preview() {
  const mine = ++generation
  details.value = -1
  error.value = ''
  rows.value = []
  filter.value = 'all'
  page.value = 0
  checked.value = 0
  scanning.value = true
  try {
    if (!selectedTemplate.value) throw new Error('Template deleted')
    const input: CueBatchRequest = { template: selectedTemplate.value, mode: mode.value }
    request.value = input
    const next: Row[] = []
    for (let offset = 0; offset < targets.length; offset += 32) {
      const chunk = targets.slice(offset, offset + 32)
      const results: CueBatchPreview[] = await window.electron.ipcRenderer.invoke(
        'song:cue-batch-preview',
        input,
        chunk
      )
      if (mine !== generation || abort.signal.aborted) return
      for (const [i, result] of results.entries()) {
        const index = offset + i
        const song = props.songs[index]
        next.push({
          ...chunk[i],
          ...result,
          index,
          name:
            [song.artist, song.title || song.fileName].filter(Boolean).join(' – ') || song.filePath
        })
      }
      checked.value = next.length
    }
    rows.value = next
  } catch {
    if (mine === generation) error.value = t('cueBatch.error')
  } finally {
    if (mine === generation) scanning.value = false
  }
}
async function analyze() {
  if (busy.value || !missing.value.size) return
  analyzing.value = true
  let ok: boolean
  try {
    ok = await analyzeMissing(missing.value, abort.signal)
  } catch {
    ok = false
  } finally {
    analyzing.value = false
  }
  if (abort.signal.aborted) return
  await preview()
  if (!ok && !error.value) error.value = t('cueBatch.incomplete')
}
function apply() {
  if (!request.value || busy.value || !writes.value.length) return
  selectTemplate(selected.value)
  emit('apply', request.value, writes.value)
}
watch([selectedTemplate, mode], preview)
watch(filter, () => {
  page.value = 0
  details.value = -1
})
watch([filter, page], () => {
  if (rowList.value) rowList.value.scrollTop = 0
})
onMounted(() => {
  runtime.openConfirmDialogCount++
  utils.setHotkeysScpoe(scope)
  dialog.value?.showModal()
  void preview()
})
onBeforeUnmount(() => {
  abort.abort()
  dialog.value?.close()
  runtime.openConfirmDialogCount = Math.max(0, runtime.openConfirmDialogCount - 1)
  utils.delHotkeysScope(scope)
})
</script>
<template>
  <dialog
    ref="dialog"
    class="cue-batch"
    :aria-label="t('cueBatch.menu')"
    @cancel.prevent="emit('close')"
    @keydown.stop
    @keyup.stop
  >
    <header>
      <h2>{{ t('cueBatch.menu') }}</h2>
      <span>{{ t('cueBatch.total', { count: targets.length }) }}</span>
    </header>
    <div class="options">
      <label
        >{{ t('cueBatch.template') }}
        <BubbleBoxTrigger tag="span" :title="selectedTemplate?.name">
          <select v-model="selected" :disabled="analyzing">
            <option v-for="item in templates" :key="item.id" :value="item.id">
              {{ item.name }}
            </option>
          </select>
        </BubbleBoxTrigger>
      </label>
      <label
        >{{ t('cueBatch.conflicts') }}
        <select v-model="mode" :disabled="analyzing">
          <option v-for="value in modes" :key="value" :value="value">
            {{ t('cueBatch.' + value) }}
          </option>
        </select>
      </label>
    </div>
    <div v-if="mode === 'update'" class="notice">{{ t('cueBatch.updateHint') }}</div>
    <div v-if="busy" class="loading" role="status">
      <span>{{
        analyzing
          ? t('cueBatch.analyzing')
          : t('cueBatch.scanning', { done: checked, total: targets.length })
      }}</span>
      <progress :max="targets.length" :value="analyzing ? undefined : checked"></progress>
    </div>
    <template v-else>
      <div class="filters">
        <button
          v-for="status in statuses"
          :key="status"
          :aria-pressed="status === filter"
          @click="filter = status"
        >
          {{ t('cueBatch.' + status) }} <strong>{{ totals[status] }}</strong>
        </button>
      </div>
      <div ref="rowList" class="tracks">
        <table>
          <colgroup>
            <col style="width: 36px" />
            <col />
            <col style="width: 120px" />
            <col style="width: 164px" />
          </colgroup>
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  :aria-label="t('cueBatch.allVisible')"
                  :disabled="!candidates.length"
                  :checked="checkedCount > 0 && checkedCount === candidates.length"
                  :indeterminate="checkedCount > 0 && checkedCount < candidates.length"
                  @change="toggleVisible"
                />
              </th>
              <th>{{ t('cueBatch.track') }}</th>
              <th>{{ t('cueBatch.changes') }}</th>
              <th>{{ t('cueBatch.result') }}</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="row in pageRows" :key="row.index">
              <tr :class="{ open: details === row.index }">
                <td>
                  <input
                    v-if="row.signature"
                    type="checkbox"
                    :aria-label="row.name"
                    :checked="!excluded.has(row.index)"
                    @change="toggle(row.index)"
                  />
                </td>
                <td>
                  <BubbleBoxTrigger
                    tag="button"
                    class="song"
                    :aria-expanded="details === row.index"
                    :title="row.name + ' · ' + row.filePath"
                    @click="details = details === row.index ? -1 : row.index"
                  >
                    <span aria-hidden="true">{{ details === row.index ? '▾' : '▸' }}</span>
                    {{ row.name }}
                  </BubbleBoxTrigger>
                </td>
                <td>
                  {{
                    row.signature ? '+' + row.added + (row.removed ? '  −' + row.removed : '') : '—'
                  }}
                </td>
                <td :class="row.status">
                  {{ t('cueBatch.' + row.status)
                  }}<small v-if="row.fallback">{{
                    t('cueBatch.alt', { count: row.fallback })
                  }}</small>
                </td>
              </tr>
              <tr v-if="details === row.index" class="extra">
                <td></td>
                <td colspan="3">
                  <div>{{ row.filePath }}</div>
                  <div class="points">
                    <span v-for="(point, i) in row.points" :key="i"
                      >{{ point.name }} {{ time(point.sec)
                      }}{{ point.end ? ' – ' + time(point.end) : '' }}</span
                    >
                  </div>
                  <div>
                    {{ row.reasons.map((reason) => t('cueEditor.skip.' + reason)).join(' · ') }}
                  </div>
                  <div v-if="row.memoryPreserved">{{ t('cueBatch.memoryPreserved') }}</div>
                  <div v-if="row.status === 'unavailable'">{{ t('cueBatch.unavailableHint') }}</div>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
        <p v-if="!pageRows.length && !error">{{ t('cueBatch.empty') }}</p>
      </div>
      <div v-if="pageCount > 1" class="pages">
        <button v-if="page > 0" @click="page--">{{ t('cueBatch.previous') }}</button>
        {{ page + 1 }} / {{ pageCount }}
        <button v-if="page + 1 < pageCount" @click="page++">{{ t('cueBatch.next') }}</button>
      </div>
    </template>
    <div v-if="error" class="notice" role="alert">{{ error }}</div>
    <footer>
      <button v-if="!busy && missing.size" @click="analyze">{{ t('cueBatch.analyze') }}</button>
      <span class="spacer"></span>
      <button @click="emit('close')">{{ t('cueBatch.cancel') }}</button>
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        class="primary"
        :title="t('cueBatch.applyHint')"
        :disabled="busy || !writes.length"
        @click="apply"
      >
        {{ t('cueBatch.apply', { count: writes.length }) }}
      </BubbleBoxTrigger>
    </footer>
  </dialog>
</template>
<style scoped lang="scss" src="./cueBatch.scss"></style>
