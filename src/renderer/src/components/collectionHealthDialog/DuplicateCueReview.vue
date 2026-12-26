<script setup lang="ts">
import DuplicateCueComparison from './DuplicateCueComparison.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import SingleCheckbox from '../singleCheckbox.vue'
import SingleRadioGroup from '../singleRadioGroup.vue'
import { computed, ref } from 'vue'
import { t } from '@renderer/utils/translate'
import type { ISongHotCue, ISongMemoryCue } from 'src/types/globals'
import { formatSongMemoryCueTime } from '@shared/memoryCues'
import { resolveSongHotCueLabel } from '@shared/hotCues'
import {
  cueAudioPosition,
  cuePreviewBlocked,
  hasCueShifts,
  planDuplicateCues,
  type CueChoices,
  type CueConflict
} from '@shared/duplicateCueMerge'
import { readyForBatch, type DuplicateReview } from './useDuplicateCueReview'

const props = defineProps<{ review: DuplicateReview; busy: boolean; progress: string }>()
const emit = defineEmits<{ apply: [choices: CueChoices, discard: boolean]; cancel: [] }>()
const choices = ref<CueChoices>({})
const discard = ref(false)
const group = computed(() => props.review.groups[0])
const plan = computed(() => planDuplicateCues(group.value?.members ?? [], choices.value))
const blocked = computed(() => !!group.value && cuePreviewBlocked(group.value))
const shifted = computed(() => !!group.value && hasCueShifts(group.value))
const heldForShift = computed(() => props.review.groups.filter(hasCueShifts).length)
const adjustments = computed(
  () => group.value?.members.filter((m) => m.shiftMs || m.alignmentError) ?? []
)
const eligible = computed(() => props.review.groups.filter(readyForBatch))
const recycleCount = computed(() => eligible.value.reduce((n, g) => n + g.members.length - 1, 0))
const toCopy = computed(() =>
  eligible.value.map((g) => planDuplicateCues(g.members).additions.length).filter(Boolean)
)
const held = computed(() => [
  ...props.review.unavailable,
  ...props.review.groups.filter((g) => !readyForBatch(g)).map((g) => g.members[0].filePath)
])
const enabled = computed(() =>
  props.review.batch
    ? eligible.value.length > 0
    : blocked.value
      ? discard.value
      : !plan.value.unresolved
)
const applyDisabledHint = computed(() => {
  if (props.busy) return props.progress || t('collectionHealth.busy')
  if (enabled.value) return ''
  if (props.review.batch) return t('collectionHealth.cues.applyDisabledBatchEmpty')
  if (blocked.value) return t('collectionHealth.cues.applyDisabledBlocked')
  return t('collectionHealth.cues.applyDisabledUnresolved')
})
const caption = computed(() => {
  if (props.review.batch)
    return t('collectionHealth.cues.mergeCount', { count: eligible.value.length })
  if (discard.value) return t('collectionHealth.cues.skipApply')
  if (
    shifted.value &&
    plan.value.additions.some((a) => group.value.members[a.point.member].shiftMs)
  ) {
    return t('collectionHealth.copyQuality.moveAndMerge')
  }
  return t(
    plan.value.additions.length ? 'collectionHealth.cues.copyApply' : 'collectionHealth.cues.apply'
  )
})
function describe(c: ISongHotCue | ISongMemoryCue, member = group.value.members[0]) {
  const { sec, loopEndSec } = cueAudioPosition(c, member.timeBasisSec)
  const kind = 'slot' in c ? 'Hot Cue ' + resolveSongHotCueLabel(c.slot) : 'Memory Cue'
  return [
    kind,
    formatSongMemoryCueTime(sec) + (c.isLoop ? ' → ' + formatSongMemoryCueTime(loopEndSec) : ''),
    'slot' in c && c.label !== resolveSongHotCueLabel(c.slot) && c.label,
    c.comment,
    c.colorName || c.color || (c.colorIndex != null ? '#' + c.colorIndex : ''),
    c.loopNumerator && c.loopDenominator ? c.loopNumerator + '/' + c.loopDenominator : '',
    'order' in c && c.order != null ? '#' + c.order : '',
    c.source,
    'activeLoop' in c && c.activeLoop === true ? 'Active Loop' : ''
  ]
    .filter(Boolean)
    .join(' · ')
}
function conflictOptions(conflict: CueConflict) {
  const options = [
    { value: 'keep', label: t('collectionHealth.cues.keepUpper') },
    { value: 'replace', label: t('collectionHealth.cues.keepLower') }
  ]
  if (conflict.free !== undefined)
    options.push({ value: 'free', label: t('collectionHealth.cues.keepBoth') })
  return options
}

function choose(id: string, value: string) {
  if (value === 'keep' || value === 'replace' || value === 'free') choices.value[id] = value
}
</script>

<template>
  <section
    class="cue-review"
    :class="{
      compact: review.batch || (!shifted && !plan.conflicts.length && !plan.additions.length)
    }"
  >
    <div class="review-scroll">
      <template v-if="review.batch">
        <div class="batch-totals">
          <div>
            <span>{{ t('collectionHealth.cues.ready') }}</span
            ><strong>{{ eligible.length }}</strong>
          </div>
          <div>
            <span>{{ t('collectionHealth.cues.held') }}</span
            ><strong>{{ held.length }}</strong>
          </div>
        </div>
        <div class="batch-breakdown">
          <p>
            {{
              t('collectionHealth.cues.batchCovered', { count: eligible.length - toCopy.length })
            }}
          </p>
          <p>
            {{
              t('collectionHealth.cues.batchCopy', {
                count: toCopy.length,
                points: toCopy.reduce((a, b) => a + b, 0)
              })
            }}
          </p>
        </div>
        <details v-if="held.length" class="batch-roster" open>
          <summary>{{ t('collectionHealth.batchHoldTitle') }}</summary>
          <p v-if="heldForShift" class="cue-warning">
            {{ t('collectionHealth.copyQuality.held', { count: heldForShift }) }}
          </p>
          <p v-for="p in held" :key="p">{{ p }}</p>
        </details>
        <details v-if="eligible.length" class="batch-roster">
          <summary>{{ t('collectionHealth.cues.mergeDetails') }}</summary>
          <div v-for="g in eligible" :key="g.groupId">
            <strong>{{ t('collectionHealth.cues.keep') }}</strong> {{ g.members[0].filePath }}
            <p v-for="m in g.members.slice(1)" :key="m.filePath">
              {{ t('collectionHealth.cues.copyFile') }} · {{ m.filePath }}
            </p>
          </div>
        </details>
      </template>
      <template v-else-if="group">
        <header class="file-heading">
          <h2>{{ group.members[0].fileName }}</h2>
          <div class="keep-path">
            <span>{{ t('collectionHealth.cues.keep') }}</span>
            <BubbleBoxTrigger
              tag="span"
              class="path"
              :title="group.members[0].filePath"
              :max-width="520"
              >{{ group.members[0].filePath }}</BubbleBoxTrigger
            >
          </div>
        </header>
        <div v-if="adjustments.length" class="adjustments" role="status">
          <div v-for="file in adjustments" :key="file.filePath" class="adjustment">
            <BubbleBoxTrigger tag="span" class="path" :title="file.filePath" :max-width="520">{{
              file.fileName
            }}</BubbleBoxTrigger>
            <strong v-if="file.alignmentError" class="cue-warning">{{
              t('collectionHealth.copyQuality.error.' + file.alignmentError)
            }}</strong>
            <strong v-else-if="file.shiftMs">{{
              t(
                file.shiftMs > 0
                  ? 'collectionHealth.copyQuality.later'
                  : 'collectionHealth.copyQuality.earlier',
                {
                  ms: Math.abs(file.shiftMs)
                }
              )
            }}</strong>
          </div>
          <small v-if="shifted && !blocked">{{
            t('collectionHealth.copyQuality.shiftNote')
          }}</small>
        </div>
        <div v-if="blocked" class="merge-notice warning" role="status">
          <strong>{{ t('collectionHealth.blocked') }}</strong>
          <p class="cue-warning">
            {{
              t(
                plan.unreadable
                  ? 'collectionHealth.cues.unreadable'
                  : 'collectionHealth.cues.unaligned'
              )
            }}
          </p>
        </div>
        <div v-else-if="!plan.conflicts.length && !plan.additions.length" class="merge-notice">
          <strong>{{ t('collectionHealth.covered') }}</strong>
          <p>{{ t('collectionHealth.cues.covered') }}</p>
        </div>
        <div v-else-if="!plan.conflicts.length" class="copy-notice">
          {{
            t('collectionHealth.cues.copySummary', {
              hot: plan.additions.filter((a) => 'slot' in a.cue).length,
              memory: plan.additions.filter((a) => !('slot' in a.cue)).length
            })
          }}
        </div>
        <DuplicateCueComparison :group="group" :choices="choices" :busy="busy">
          <template #decision="{ conflict: c, times }">
            <fieldset v-if="!blocked" class="decision">
              <legend>{{ t('collectionHealth.cues.conflict') }}</legend>
              <SingleRadioGroup
                class="decision-options"
                :model-value="choices[c.id] ?? ''"
                :name="c.id"
                :options="conflictOptions(c)"
                :disabled="busy"
                :option-font-size="13"
                @update:model-value="choose(c.id, $event)"
              >
                <template #option="{ opt }">
                  <span class="option-copy"
                    ><strong>{{ opt.label }}</strong
                    ><span>{{
                      opt.value === 'free' && c.free !== undefined
                        ? t('collectionHealth.cues.assignSlot', {
                            slot: resolveSongHotCueLabel(c.free)
                          })
                        : times[opt.value === 'keep' ? 0 : 1] != null
                          ? formatSongMemoryCueTime(times[opt.value === 'keep' ? 0 : 1])
                          : ''
                    }}</span></span
                  >
                </template>
              </SingleRadioGroup>
            </fieldset>
            <details class="metadata">
              <summary>{{ t('collectionHealth.cues.pointDetails') }}</summary>
              <p>{{ c.currentSource }} · {{ describe(c.current) }}</p>
              <p>{{ c.source }} · {{ describe(c.incoming) }}</p>
            </details>
          </template>
        </DuplicateCueComparison>
        <template v-if="blocked">
          <details>
            <summary>{{ t('collectionHealth.cues.showPoints') }}</summary>
            <div v-for="m in group.members" :key="m.filePath">
              <strong>{{ m.filePath }}</strong>
              <p v-if="!m.cues">{{ t('collectionHealth.cues.unknown') }}</p>
              <p
                v-for="(cue, i) in [
                  ...(m.originalCues?.hotCues ?? m.cues?.hotCues ?? []),
                  ...(m.originalCues?.memoryCues ?? m.cues?.memoryCues ?? [])
                ]"
                :key="i"
              >
                {{ describe(cue, m) }}
              </p>
            </div>
          </details>
          <SingleCheckbox v-model="discard" class="discard-choice" :disabled="busy">{{
            t('collectionHealth.cues.allowSkip')
          }}</SingleCheckbox>
        </template>
        <details
          class="merge-details"
          :open="!blocked && !plan.conflicts.length && !plan.additions.length"
        >
          <summary>{{ t('collectionHealth.cues.mergeDetails') }}</summary>
          <template v-if="!blocked && plan.additions.length">
            <h4>
              {{
                t('collectionHealth.cues.copySummary', {
                  hot: plan.additions.filter((a) => 'slot' in a.cue).length,
                  memory: plan.additions.filter((a) => !('slot' in a.cue)).length
                })
              }}
            </h4>
            <p v-for="(a, i) in plan.additions" :key="i">{{ a.source }} · {{ describe(a.cue) }}</p>
          </template>
          <h4>{{ t('collectionHealth.cues.recycle', { count: group.members.length - 1 }) }}</h4>
          <p v-for="m in group.members.slice(1)" :key="m.filePath">{{ m.filePath }}</p>
        </details>
      </template>
    </div>
    <footer>
      <span v-if="progress" class="footer-status" role="status">{{ progress }}</span>
      <span v-else-if="review.batch" class="footer-status">{{
        t('collectionHealth.batchRecycle', { count: recycleCount })
      }}</span>
      <span v-else-if="!review.batch && group" class="footer-status">{{
        t('collectionHealth.cues.recycle', { count: group.members.length - 1 })
      }}</span>
      <button type="button" :disabled="busy" @click="emit('cancel')">
        {{ t('collectionHealth.cues.hold') }}
      </button>
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        class="apply"
        type="button"
        :disabled="busy || !enabled"
        :title="applyDisabledHint"
        @click="emit('apply', choices, discard)"
      >
        {{ caption }}
      </BubbleBoxTrigger>
    </footer>
  </section>
</template>
<style scoped>
.cue-review {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  color: var(--text);
  font-size: 13px;
}
.batch-totals {
  display: flex;
  flex-wrap: wrap;
  gap: 24px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--divider);
}
.batch-totals > div {
  display: flex;
  align-items: baseline;
  gap: 10px;
}
.batch-totals strong {
  font-size: 32px;
  font-variant-numeric: tabular-nums;
}
.batch-totals span {
  font-weight: 600;
}
.batch-breakdown p {
  margin: 10px 0;
  color: var(--text-secondary);
}
.batch-roster {
  border-top: 1px solid var(--divider);
  padding-top: 5px;
}
.batch-roster > div {
  padding: 6px 10px;
  user-select: text;
}
.merge-notice,
.copy-notice {
  margin: 14px 0;
  padding: 10px 14px;
  border-left: 3px solid var(--accent);
  background: var(--bg);
}
.merge-notice.warning {
  border-color: var(--warning-text);
}
.adjustments {
  margin-top: 12px;
  padding: 9px 12px;
  border-inline-start: 3px solid var(--accent);
  background: var(--bg);
  font-size: 12px;
  display: grid;
  gap: 5px;
  grid-template-columns: minmax(0, 1fr);
}
.adjustment {
  display: flex;
  align-items: baseline;
  gap: 6px 14px;
  flex-wrap: wrap;
  font-variant-numeric: tabular-nums;
}
.adjustment strong:not(.cue-warning) {
  color: var(--accent-text);
}
.adjustments small {
  color: var(--text-secondary);
  font-size: inherit;
}
.merge-notice p {
  font-size: 12px;
  margin: 4px 0 0;
}
.discard-choice {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  margin: 10px 0;
}
.cue-warning {
  color: color-mix(in srgb, var(--warning-text) 64%, var(--text-bright));
  line-height: 1.6;
}
.review-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 22px clamp(16px, 4%, 36px) 18px;
  overflow-wrap: anywhere;
}
.file-heading h2 {
  margin: 0;
  font-size: clamp(19px, 2.5vw, 25px);
  line-height: 1.22;
  font-weight: 650;
  letter-spacing: -0.025em;
}
.keep-path {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
  margin-top: 6px;
  color: var(--text-secondary);
  font-size: 12px;
}
.keep-path > span:first-child {
  flex: none;
  font-weight: 600;
}
.path {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: text;
}
.decision {
  min-width: 0;
  margin: 19px 0 8px;
  padding: 0;
  border: 0;
}
.decision legend {
  font-weight: 600;
  font-size: 13px;
  padding: 0;
  margin-bottom: 8px;
}
.decision .decision-options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(145px, 100%), 1fr));
  gap: 6px;
}
.decision-options :deep(.radio) {
  min-width: 0;
  gap: 9px;
  padding: 9px 12px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg);
  cursor: pointer;
}
.decision-options :deep(.radio:has(input:checked)) {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 9%, var(--bg));
}
.decision-options :deep(.radio:has(input:focus-visible)) {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.decision-options :deep(.dot) {
  flex-shrink: 0;
}
.option-copy {
  min-width: 0;
  display: grid;
  gap: 1px;
  line-height: 1.45;
}
.option-copy strong {
  font-weight: 600;
}
.option-copy > span {
  font-size: 12px;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}
details {
  margin-top: 3px;
  font-size: 12px;
  color: var(--text-secondary);
}
summary {
  cursor: pointer;
  padding: 4px 1px;
}
summary:hover {
  color: var(--text);
}
.merge-details h4 {
  margin: 8px 0 2px 14px;
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}
details p {
  margin: 4px 0 7px 14px;
  user-select: text;
}
details strong {
  user-select: text;
}
footer {
  flex: none;
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 8px;
  padding: 12px clamp(16px, 4%, 36px);
  border-top: 1px solid var(--divider);
  background: var(--bg);
}
.footer-status {
  margin-right: auto;
  color: var(--text-secondary);
  font-size: 12px;
}
footer button {
  flex: none;
  font: inherit;
  font-weight: 500;
  color: var(--text);
  background: transparent;
  border: 1px solid var(--border);
  padding: 6px 15px;
  border-radius: 5px;
  cursor: pointer;
}
footer button:hover:enabled {
  background: var(--hover);
}
footer button.apply {
  background: var(--accent);
  border-color: var(--accent);
  color: white;
}
footer button.apply:hover:enabled {
  background: color-mix(in srgb, var(--accent) 90%, black);
}
footer button:disabled {
  opacity: 0.5;
  cursor: default;
  pointer-events: none;
}
footer button:focus-visible,
summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
@media (max-width: 550px) {
  .review-scroll {
    padding: 14px;
  }
  footer {
    flex-wrap: wrap;
  }
  .footer-status {
    flex: 1 1 100%;
  }
}
</style>
