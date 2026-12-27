<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, useTemplateRef } from 'vue'
import type { Catalog, ResolvedTrack } from '@shared/usbCompatibilityCatalog'
import type { ISongInfo } from 'src/types/globals'
import { libraryNodeNameError } from '@shared/libraryNodeName'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import selectSongListDialog from '@renderer/components/selectSongListDialog'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { i18n } from '@renderer/i18n'
import { t } from '@renderer/utils/translate'
import libraryUtils from '@renderer/utils/libraryUtils'
import { formatSpace } from '../../usbCleanup/usbCleanupRows'
import {
  describeSelection,
  editionName,
  planImport,
  type Edition,
  type ImportMode
} from './importPlan'
import { groupTitle, importToSets, resolveSelection } from './copyToSets'

const props = defineProps<{ runId: string; catalog: Catalog; ids: string[]; rootPath: string }>()
const emit = defineEmits<{ close: [] }>()
const runtime = useConfirmDialogPresence()
const text = (zh: string, en: string) => (i18n.global.locale.value === 'zh-CN' ? zh : en)
const shell = useTemplateRef<HTMLElement>('shell')
const phase = ref<'loading' | 'ready' | 'copying' | 'done' | 'failed'>('loading')
const choosing = ref(false)
const busy = computed(() => phase.value === 'copying' || choosing.value)
function close() {
  if (!busy.value) emit('close')
}
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, close)
const rows = shallowRef<ResolvedTrack[]>([])
const error = ref('')
const completed = ref(0)
const mode = ref<ImportMode>('new')
const choice = ref<Edition>()
const destinations = ref<string[]>([])
const name = ref(text('设备兼容性检查', 'Device compatibility'))
const modes = computed(
  () =>
    [
      { id: 'new', label: text('新建 SET', 'New SET') },
      { id: 'existing', label: text('已有 SET', 'Existing SET') },
      { id: 'structure', label: text('保留歌单结构', 'Keep playlist folders') }
    ] as const
)
const choices: Edition[] = ['deviceLibrary', 'oneLibrary', 'both']
function pickEdition(side: Edition) {
  if (choice.value === side) return
  choice.value = side
  destinations.value = []
}
const selection = computed(() => describeSelection(props.catalog, rows.value))
const detailPage = ref(0)
const pageSize = 20
const visibleChanges = computed(() =>
  selection.value.affected.slice(detailPage.value * pageSize, (detailPage.value + 1) * pageSize)
)
function details(song?: ISongInfo) {
  if (!song) return '—'
  const marks = (rows?: Array<{ sec: number; loopEndSec?: number; isLoop?: boolean }>) => {
    if (!rows) return '?'
    return (
      rows
        .map(
          (row) =>
            row.sec.toFixed(3) +
            (row.isLoop && row.loopEndSec !== undefined ? '–' + row.loopEndSec.toFixed(3) : '')
        )
        .join(', ') || '—'
    )
  }
  return [
    (song.bpm ?? '?') + ' BPM',
    'Hot ' + marks(song.hotCues),
    'Memory ' + marks(song.memoryCues),
    text('拍网 ', 'Grid ') + (song.rekordboxGridEntries?.length ?? '?')
  ].join(' · ')
}
const plan = computed(() =>
  planImport(selection.value, mode.value, choice.value, text('未归类曲目', 'Unassigned tracks'))
)
const rootName = computed(() =>
  mode.value === 'new' ? text('歌单名称', 'SET name') : text('新建文件夹名称', 'New folder name')
)
function destinationPath(index: number) {
  const uuid = destinations.value[index]
  return uuid ? libraryUtils.buildDisplayPathByUuid(uuid) : ''
}
const blocked = computed(() => {
  if (phase.value !== 'ready') return ''
  if (runtime.isProgressing) return t('import.waitForTask')
  if (selection.value.choose && !choice.value)
    return text('请先选择要保留的版本', 'Choose a version first')
  if (!plan.value.groups.length)
    return text('此版本没有选中的歌曲', 'No selected tracks in this version')
  if (mode.value === 'existing') {
    if (plan.value.groups.some((_, i) => !destinationPath(i)))
      return text('请选择目标 SET', 'Choose a destination SET')
    if (new Set(destinations.value).size !== plan.value.groups.length)
      return text('请为两个版本选择不同的 SET', 'Choose different SETs for the two versions')
  } else {
    const key = libraryNodeNameError(
      name.value.trim(),
      runtime.setting.platform || runtime.platform
    )
    if (key) return t(key)
  }
  return ''
})

const header = computed(() => {
  const { different, unknown, changedLists } = selection.value
  return text(
    '双库比较 · ' +
      changedLists +
      ' 对歌单有差异或待确认，' +
      different +
      ' 首打点或拍网不同，' +
      unknown +
      ' 首无法确认',
    'Compared libraries · ' +
      changedLists +
      ' playlist pairs differ or need review, ' +
      different +
      ' cue/grid differences, ' +
      unknown +
      ' unverified tracks'
  )
})
const summary = computed(() => {
  const { groups, bytes, entries } = plan.value
  return text(
    groups.length + ' 个 SET · ' + entries + ' 条曲目记录 · 预计复制 ' + formatSpace(bytes),
    groups.length + ' SETs · ' + entries + ' entries · Estimated copy size ' + formatSpace(bytes)
  )
})
const finalStep = computed(() => phase.value === 'done' || phase.value === 'failed')
const submitLabel = computed(() =>
  phase.value === 'copying' ? text('正在复制', 'Copying') : text('复制到本地', 'Copy to library')
)
const preview = computed(() =>
  plan.value.groups.map((group, index) => {
    const target =
      mode.value === 'existing' ? destinationPath(index) : groupTitle(group, name.value.trim())
    return {
      label: [...group.folders, target].filter(Boolean).join(' / '),
      count: group.sources.length
    }
  })
)

function fail(reason: unknown) {
  error.value = reason instanceof Error ? reason.message : String(reason)
  phase.value = 'failed'
}
onMounted(async () => {
  try {
    rows.value = await resolveSelection(props.runId, props.ids)
    phase.value = 'ready'
  } catch (reason) {
    fail(reason)
  }
})
async function pick(index: number) {
  if (choosing.value || runtime.selectSongListDialogShow) return
  choosing.value = true
  try {
    const result = await selectSongListDialog({ libraryName: 'SetLibrary', actionMode: 'copy' })
    if (result !== 'cancel') destinations.value[index] = result.uuid
  } finally {
    choosing.value = false
    shell.value?.focus({ preventScroll: true })
  }
}
async function submit() {
  if (phase.value !== 'ready' || busy.value || blocked.value) return
  phase.value = 'copying'
  try {
    await importToSets(
      {
        runId: props.runId,
        rootPath: props.rootPath,
        selection: selection.value.selected,
        mode: mode.value,
        name: name.value.trim(),
        groups: plan.value.groups,
        destinations: [...destinations.value]
      },
      (count) => {
        completed.value = count
      }
    )
    phase.value = 'done'
  } catch (reason) {
    fail(reason)
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      class="dialog dialog-visible"
      @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
    >
      <section
        ref="shell"
        v-dialog-drag="'.dialog-title'"
        class="inner compat-import"
        tabindex="-1"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        @keydown.tab.capture="keepTabInDialog"
        @keydown.esc="handleEscape"
      >
        <div :id="titleId" class="dialog-title dialog-header">
          {{ text('导入到本地 SET 库', 'Import into local SET library') }} ·
          {{ text('已选 ' + ids.length + ' 首', ids.length + ' selected') }}
        </div>
        <div class="body" aria-live="polite">
          <p v-if="phase === 'loading'">
            {{
              text(
                '正在核对所选曲目的文件、Cue、Loop 和拍网',
                'Checking selected files, cues, loops and beatgrids'
              )
            }}
          </p>
          <template v-else-if="phase === 'failed'">
            <p v-if="completed">
              {{
                text(
                  '已完成 ' + completed + ' 个 SET，后续导入已停止。',
                  completed + ' SETs completed. Further imports stopped.'
                )
              }}
            </p>
            <p class="alert" role="alert">{{ error }}</p>
          </template>
          <template v-else-if="phase === 'done'">
            <strong>{{ text('已完成本地导入', 'Local import completed') }}</strong>
            <p>{{ summary }}</p>
          </template>
          <template v-else-if="phase === 'copying'">
            <p>
              {{ text('正在复核并复制曲目', 'Verifying and copying tracks') }} · {{ completed }} /
              {{ plan.groups.length }} SET
            </p>
            <progress :value="completed" :max="plan.groups.length" />
          </template>
          <template v-else>
            <div class="options">
              <button
                v-for="item of modes"
                :key="item.id"
                type="button"
                class="button"
                :aria-pressed="mode === item.id"
                @click="mode = item.id"
              >
                {{ item.label }}
              </button>
            </div>
            <div v-if="selection.choose" class="compare">
              <p>{{ header }}</p>
              <details v-if="selection.affected.length">
                <summary>{{ text('查看曲目差异', 'Review track differences') }}</summary>
                <div class="changes">
                  <div v-for="row in visibleChanges" :key="row.id" class="change">
                    <strong>{{
                      row.deviceLibrary?.title ||
                      row.oneLibrary?.title ||
                      row.deviceLibrary?.fileName
                    }}</strong>
                    ·
                    {{
                      row.comparison === 'unknown'
                        ? text('无法确认', 'Unverified')
                        : text('存在差异', 'Different')
                    }}
                    <div>Device Library · {{ details(row.deviceLibrary) }}</div>
                    <div>OneLibrary · {{ details(row.oneLibrary) }}</div>
                  </div>
                </div>
                <div v-if="selection.affected.length > pageSize" class="options">
                  <button v-if="detailPage > 0" type="button" class="button" @click="detailPage--">
                    {{ text('上一页', 'Previous') }}
                  </button>
                  <span
                    >{{ detailPage + 1 }} /
                    {{ Math.ceil(selection.affected.length / pageSize) }}</span
                  >
                  <button
                    v-if="(detailPage + 1) * pageSize < selection.affected.length"
                    type="button"
                    class="button"
                    @click="detailPage++"
                  >
                    {{ text('下一页', 'Next') }}
                  </button>
                </div>
              </details>
              <div class="options">
                <button
                  v-for="side in choices"
                  :key="side"
                  type="button"
                  class="button"
                  :aria-pressed="choice === side"
                  @click="pickEdition(side)"
                >
                  {{
                    side === 'both'
                      ? text('分别保留两套', 'Keep both separately')
                      : editionName(side)
                  }}
                </button>
              </div>
            </div>
            <p v-if="selection.ambiguousCount" class="note">
              {{
                text(
                  selection.ambiguousCount + ' 个歌单无法可靠配对，保留结构时会分别建单。',
                  selection.ambiguousCount +
                    ' playlists could not be matched and stay separate in folder mode.'
                )
              }}
            </p>
            <p v-if="selection.unknown" class="note">
              {{
                text(
                  '无法核实的分析数据可能无法带入本地。',
                  'Some unverified analysis data may be unavailable after import.'
                )
              }}
            </p>
            <label v-if="mode !== 'existing'" class="destination">
              <span>{{ rootName }}</span>
              <input v-model="name" type="text" :placeholder="rootName" />
            </label>
            <template v-else>
              <button
                v-for="(group, i) in plan.groups"
                :key="i"
                type="button"
                class="button target"
                @click="pick(i)"
              >
                <span v-if="group.edition">{{ editionName(group.edition) }}</span>
                <BubbleBoxTrigger
                  class="ellipsis"
                  tag="span"
                  :title="destinationPath(i)"
                  only-when-overflow
                >
                  {{ destinationPath(i) || text('选择已有 SET', 'Choose existing SET') }}
                </BubbleBoxTrigger>
              </button>
            </template>
            <div v-if="preview.length && mode === 'structure'" class="folders">
              <div v-for="(group, i) in preview" :key="i" class="row">
                <BubbleBoxTrigger
                  tag="span"
                  class="ellipsis"
                  :title="group.label"
                  only-when-overflow
                  >{{ group.label }}</BubbleBoxTrigger
                >
                <span>{{ group.count }}</span>
              </div>
            </div>
            <strong v-if="plan.groups.length">{{ summary }}</strong>
            <p v-if="plan.groups.length && plan.excluded" class="alert">
              {{
                text(
                  '所选版本中缺少 ' + plan.excluded + ' 首歌，本次将跳过。',
                  plan.excluded +
                    ' selected tracks are absent from this version and will be skipped.'
                )
              }}
            </p>
            <p class="note">
              {{
                text(
                  '音频会复制到本机，保留可读取的 Cue、Loop、BPM 和拍网。U 盘内容保持不变。',
                  'Copies audio and available cues, loops, BPM and beatgrids locally. The USB drive stays unchanged.'
                )
              }}
            </p>
          </template>
        </div>
        <div v-if="finalStep" class="end">
          <button type="button" class="button" @click="close">{{ t('common.close') }}</button>
        </div>
        <DialogActionFooter
          v-else
          hide-shortcuts
          :action-label="submitLabel"
          :action-disabled="!!blocked || phase !== 'ready' || busy"
          :cancel-disabled="busy"
          :action-disabled-hint="blocked"
          @cancel="close"
          @confirm="submit"
        />
      </section>
    </div>
  </Teleport>
</template>

<style lang="scss" scoped>
.compat-import {
  width: min(530px, calc(100vw - 28px));
  max-height: calc(100vh - 30px);
  display: flex;
  flex-direction: column;
  color: var(--text);
}
.body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  padding: 16px;
  overflow: auto;
  overflow-wrap: anywhere;
  p {
    margin: 0;
    line-height: 1.6;
  }
  progress {
    width: 100%;
    accent-color: var(--accent);
  }
  input {
    min-width: 0;
    flex: 1;
    padding: 5px 8px;
    border: 1px solid var(--vscode-input-border);
    border-radius: 3px;
    color: inherit;
    background: var(--vscode-input-bg);
    font: inherit;
  }
}
.destination,
.options,
.row,
.target,
.end {
  display: flex;
  align-items: center;
  gap: 8px;
}
.options {
  flex-wrap: wrap;
  gap: 4px;
  button[aria-pressed='true'] {
    background: color-mix(in srgb, var(--accent) 23%, var(--bg-elev));
    border-color: var(--accent);
    color: var(--text-bright);
  }
}
.compare {
  details {
    margin-bottom: 10px;
  }
  summary {
    cursor: pointer;
    color: var(--text-bright);
  }
  .changes {
    max-height: 21vh;
    overflow: auto;
  }
  .change {
    padding: 6px 0;
    line-height: 1.55;
    border-bottom: 1px solid var(--border);
    div {
      font-size: 11px;
      color: var(--text-weak);
      font-variant-numeric: tabular-nums;
    }
  }
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  p {
    margin: 0 0 7px;
  }
}
.folders {
  border: 1px solid var(--border);
  min-height: 34px;
  max-height: 24vh;
  overflow: auto;
}
.row {
  justify-content: space-between;
  padding: 6px 9px;
  font-variant-numeric: tabular-nums;
  &:hover {
    background: var(--hover);
  }
}
.end {
  justify-content: flex-end;
  padding: 0 16px 14px;
}
.ellipsis {
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.note {
  color: var(--text-weak);
}
.alert {
  color: var(--vscode-errorForeground, var(--text));
}
.compat-import :focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
</style>
