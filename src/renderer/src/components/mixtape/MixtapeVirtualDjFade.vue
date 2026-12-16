<script setup lang="ts">
import { computed, inject, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import bubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import singleCheckbox from '../singleCheckbox.vue'
import { formatSongHotCueTime } from '@shared/hotCues'
import {
  parseFadeTime,
  stepFadeTimeText,
  virtualDjFadeRows,
  type FadeRow
} from '../../composables/mixtape/virtualDjFadePoints'
import { fadeRoles, type FadeRole, type VirtualDjFadeSelection } from '@shared/mixtapeVirtualDj'
import { rendererFilePathKey } from '@renderer/utils/filePathComparison'

const props = defineProps<{ busy: boolean }>()
const { t } = useI18n()
const readRows = inject(virtualDjFadeRows, () => [])
const rows = computed(readRows)
const enabled = ref(true)
const edits = reactive(new Map<string, Partial<Record<FadeRole, string>>>())
function value(row: FadeRow, role: FadeRole) {
  const edited = edits.get(row.id)?.[role]
  if (edited !== undefined) return edited
  const sec = row[role]
  return sec === undefined ? '' : formatSongHotCueTime(sec)
}
function edit(row: FadeRow, role: FadeRole, event: Event) {
  const input = event.target as HTMLInputElement
  edits.set(row.id, { ...edits.get(row.id), [role]: input.value })
}
function stepFadeField(row: FadeRow, role: FadeRole, deltaSec: number) {
  const next = stepFadeTimeText(value(row, role), row[role], row.duration, deltaSec)
  if (next !== null) {
    edits.set(row.id, { ...edits.get(row.id), [role]: next })
  }
}
function wheelFadeField(row: FadeRow, role: FadeRole, event: WheelEvent) {
  if (!enabled.value || !event.deltaY) return
  const step = event.shiftKey ? 0.1 : 1
  stepFadeField(row, role, event.deltaY < 0 ? step : -step)
}
function resetFadeField(row: FadeRow, role: FadeRole) {
  const cur = edits.get(row.id)
  if (!cur || !(role in cur)) return
  const rest = { ...cur }
  delete rest[role]
  if (Object.keys(rest).length) edits.set(row.id, rest)
  else edits.delete(row.id)
}
function focusAdjacentRowInput(event: KeyboardEvent, role: FadeRole) {
  const input = event.currentTarget as HTMLInputElement | null
  const table = input?.closest('tbody')
  if (!input || !table) return
  const colInputs = [
    ...table.querySelectorAll<HTMLInputElement>(`input[data-vdj-role="${role}"]:enabled`)
  ]
  const idx = colInputs.indexOf(input)
  if (idx < 0) return
  const next = colInputs[idx + (event.shiftKey ? -1 : 1)]
  if (next) {
    next.focus()
    next.select()
  } else {
    input.blur()
  }
}
function onFadeInputKeydown(row: FadeRow, role: FadeRole, event: KeyboardEvent) {
  if (event.isComposing || event.ctrlKey || event.metaKey) return
  if (event.key === 'Escape') {
    event.preventDefault()
    ;(event.target as HTMLInputElement).blur()
    return
  }
  if (event.key === 'Enter' && !event.altKey) {
    event.preventDefault()
    focusAdjacentRowInput(event, role)
    return
  }
  if (props.busy || !enabled.value) return
  if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    const tr = (event.currentTarget as HTMLElement | null)?.closest('tr')
    const rowInputs = tr ? [...tr.querySelectorAll<HTMLInputElement>('input[data-vdj-role]')] : []
    const curIdx = rowInputs.indexOf(event.currentTarget as HTMLInputElement)
    const nextInput = rowInputs[curIdx + (event.key === 'ArrowRight' ? 1 : -1)]
    if (curIdx >= 0 && nextInput) {
      event.preventDefault()
      nextInput.focus()
      nextInput.select()
    }
    return
  }
  if (event.altKey) return
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault()
    const step = (event.shiftKey ? 0.1 : 1) * (event.key === 'ArrowUp' ? 1 : -1)
    stepFadeField(row, role, step)
  } else if (event.key === 'PageUp' || event.key === 'PageDown') {
    event.preventDefault()
    stepFadeField(row, role, event.key === 'PageUp' ? 5 : -5)
  } else if (event.key === 'Home' && !event.shiftKey) {
    event.preventDefault()
    resetFadeField(row, role)
  }
}
function invalid(row: FadeRow) {
  const a = parseFadeTime(value(row, 'fadeStart')),
    b = parseFadeTime(value(row, 'fadeEnd'))
  return (
    [a, b].some(
      (n) =>
        n !== undefined && (!Number.isFinite(n) || (row.duration > 0 && n > row.duration + 0.51))
    ) ||
    (a !== undefined && b !== undefined && a >= b)
  )
}
const valid = computed(() => !enabled.value || rows.value.every((r) => !invalid(r)))
const proposed = computed<VirtualDjFadeSelection>(() => ({
  rows: rows.value.map((r) => {
    const entry = { id: r.id, filePath: r.filePath } as VirtualDjFadeSelection['rows'][number]
    for (const role of fadeRoles)
      if (value(r, role).trim() !== '') entry[role] = parseFadeTime(value(r, role))
    return entry
  })
}))
const pointCount = computed(() =>
  proposed.value.rows.reduce((n, r) => n + fadeRoles.filter((k) => r[k] !== undefined).length, 0)
)
const conflict = computed(() => {
  const seen = new Map<string, number>()
  for (const r of proposed.value.rows)
    for (const k of fadeRoles) {
      if (r[k] === undefined) continue
      const id = rendererFilePathKey(r.filePath) + '/' + k
      if (seen.has(id) && seen.get(id) !== r[k]) return true
      seen.set(id, r[k]!)
    }
  return false
})
const selection = computed<VirtualDjFadeSelection>(() =>
  enabled.value
    ? proposed.value
    : { rows: rows.value.map(({ id, filePath }) => ({ id, filePath })) }
)
defineExpose({ valid, selection })
</script>

<template>
  <section v-if="rows.length" class="fade-section">
    <details class="fade-points">
      <summary>
        {{ t('mixtape.vdjFade.title') }}
        <span>{{ t('mixtape.vdjFade.count', { count: pointCount }) }}</span>
        <button
          v-if="edits.size > 0"
          type="button"
          class="reset-edits-btn"
          :disabled="busy || !enabled"
          @click.stop.prevent="edits.clear()"
        >
          ↺
        </button>
      </summary>
      <p>{{ t('mixtape.vdjFade.hint') }}</p>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th>{{ t('mixtape.vdjFade.track') }}</th>
              <th v-for="role in fadeRoles" :key="role">{{ t('mixtape.vdjFade.' + role) }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.id">
              <td>
                <bubbleBoxTrigger tag="span" :title="row.filePath"
                  ><span class="track">{{ row.title || row.filePath }}</span></bubbleBoxTrigger
                >
                <datalist v-if="row.cues?.length" :id="'vdj-cues-' + row.id">
                  <option
                    v-for="(cue, i) in row.cues"
                    :key="i"
                    :value="formatSongHotCueTime(cue.sec)"
                  >
                    {{ cue.name }}
                  </option>
                </datalist>
              </td>
              <td v-for="role in fadeRoles" :key="role">
                <input
                  type="text"
                  :data-vdj-role="role"
                  :list="row.cues?.length ? 'vdj-cues-' + row.id : undefined"
                  :disabled="busy || !enabled"
                  :value="value(row, role)"
                  placeholder="—"
                  :aria-label="row.title + ' · ' + t('mixtape.vdjFade.' + role)"
                  :aria-invalid="invalid(row)"
                  @input="edit(row, role, $event)"
                  @wheel.prevent="!busy && wheelFadeField(row, role, $event)"
                  @keydown="onFadeInputKeydown(row, role, $event)"
                  @dblclick="!busy && resetFadeField(row, role)"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="enabled && !valid" role="alert">{{ t('mixtape.vdjInvalidFade') }}</p>
      <p v-else-if="enabled && conflict" role="status">{{ t('mixtape.vdjFade.conflict') }}</p>
    </details>
    <div class="include">
      <singleCheckbox v-model="enabled" size="compact" :disabled="busy">
        {{ t('mixtape.vdjFade.include') }}
      </singleCheckbox>
    </div>
  </section>
</template>

<style scoped>
.fade-section {
  position: relative;
  padding: 6px 0;
  border-top: 1px solid var(--border);
}
.include {
  position: absolute;
  right: 0;
  top: 11px;
  display: flex;
  align-items: center;
  color: var(--text);
}
.fade-points {
  margin: 6px 0;
  color: var(--text);
}
summary {
  cursor: pointer;
  font-weight: 600;
  width: fit-content;
}
summary span {
  margin-inline-start: 6px;
  font-weight: 400;
  color: var(--text-secondary);
}
.reset-edits-btn {
  margin-inline-start: 6px;
  height: 18px;
  padding: 0 5px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--text-secondary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.reset-edits-btn:hover:enabled {
  color: var(--accent);
  border-color: var(--accent);
}
p {
  color: var(--text-secondary);
  line-height: 1.45;
  margin: 6px 0;
}
.scroll {
  max-height: 180px;
  overflow: auto;
}
table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}
th {
  font-weight: 400;
  color: var(--text-secondary);
  text-align: left;
  font-size: 11px;
}
th:not(:first-child),
td:not(:first-child) {
  width: 90px;
  text-align: right;
}
td {
  border-top: 1px solid var(--border);
  padding: 3px 0;
}
.track {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}
td :deep(.bubble-box-trigger) {
  max-width: 100%;
}
td input {
  box-sizing: border-box;
  width: 84px;
  padding: 3px 5px;
  text-align: right;
  font: inherit;
  font-variant-numeric: tabular-nums;
  color: var(--text);
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 3px;
}
input:focus-visible,
summary:focus-visible {
  outline: 2px solid var(--accent);
}
input[aria-invalid='true'] {
  border-color: var(--danger, var(--accent));
}
</style>
