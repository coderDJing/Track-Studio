<script setup lang="ts">
import { computed, onMounted, ref, toRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { arrangementKey } from '@shared/mixtapeTrackPitch'
import { formatPitchOffset } from '@shared/keyDisplay'
import type { useMixtape } from '../../composables/useMixtape'
import type { useMixtapeTrackPitch } from '../../composables/mixtape/useMixtapeTrackPitch'
import type { useStudioTrackOrder } from '../../composables/mixtape/useStudioTrackOrder'
import {
  compatibleKeys,
  harmonicBridges,
  bridgeOrder,
  pitchMatches,
  keyRelation
} from '../../composables/mixtape/studioHarmonicBridge'
import { useAnchoredPopover } from '../../composables/useAnchoredPopover'
import { harmonyMove } from '@shared/mixtapeHarmony'
import MixtapeHarmonyMode from './MixtapeHarmonyMode.vue'
import MixtapeHarmonyIcon from './MixtapeHarmonyIcon.vue'
import MixtapeStudioKeyBadge from './MixtapeStudioKeyBadge.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  pitch: ReturnType<typeof useMixtapeTrackPitch>
  order: ReturnType<typeof useStudioTrackOrder>
  anchor: HTMLElement
  left: string
  right: string
  canEdit: boolean
}>()
const { mix, pitch, order } = props
const emit = defineEmits<{ close: []; edit: [] }>()
const { t } = useI18n()
const panel = useTemplateRef<HTMLElement>('panel')
const open = ref(false)
const style = useAnchoredPopover(open, toRef(props, 'anchor'), panel, {
  width: 428,
  maxHeight: () => 480,
  center: true
})
const songs = computed(() =>
  order.rows.value.map(({ id, linked, item: { track } }) => ({
    id,
    track,
    linked,
    key: arrangementKey(track),
    bpm: track.originalBpm ?? track.bpm,
    missing: track.fileMissing,
    title: mix.resolveTrackTitle(track)
  }))
)
const pair = computed(() => {
  const i = songs.value.findIndex((song) => song.id === props.left)
  const a = songs.value[i],
    b = songs.value[i + 1]
  if (!a || !b || b.id !== props.right) return
  return {
    a,
    b,
    match: keyRelation(a.key, b.key, order.harmony.value),
    move: harmonyMove(a.key, b.key, order.harmony.value),
    sides: [a, b].map((song, i) => ({
      ...song,
      choices: pitchMatches(song.track, i ? a.key : b.key, order.harmony.value, i === 1),
      compatible: compatibleKeys(song.key, order.harmony.value, i === 1)
    }))
  }
})
const byId = computed(() => new Map(songs.value.map((s) => [s.id, s])))
const routes = computed(() =>
  harmonicBridges(songs.value, props.left, props.right, order.harmony.value)
)
const label = (match?: string) =>
  t(match ? 'mixtape.studio.move_' + match : 'mixtape.studio.pairUnknown')
const amount = (n: number) => (n === 0 ? '0' : formatPitchOffset(n))
const disabled = computed(() => pitch.busy.value || mix.outputRunning.value)
async function applyRoute(ids: string[]) {
  if (disabled.value || !order.available.value) return
  const next = bridgeOrder(songs.value, props.left, props.right, ids)
  if (next && (await order.reorder(next))) open.value = false
}
function close() {
  panel.value?.hidePopover()
  props.anchor.focus({ preventScroll: true })
  open.value = false
}
onMounted(() => {
  panel.value?.showPopover()
  open.value = true
})
watch(
  () => style.value.visibility,
  (v) => {
    if (v === 'visible') panel.value?.focus({ preventScroll: true })
  },
  { flush: 'post' }
)
watch(open, (v) => {
  if (!v) emit('close')
})
watch(pair, (v) => {
  if (!v) open.value = false
})
</script>
<template>
  <div
    ref="panel"
    role="dialog"
    popover="auto"
    class="match-panel"
    :style="style"
    tabindex="-1"
    :aria-label="t('mixtape.studio.trackPair')"
    @toggle="!panel?.matches(':popover-open') && (open = false)"
    @keydown.stop
    @keydown.esc.prevent="close"
  >
    <template v-if="pair">
      <header>
        <MixtapeHarmonyMode
          :model-value="order.harmony.value"
          @update:model-value="order.setHarmony"
        />
        <MixtapeHarmonyIcon v-if="pair.move" :move="pair.move" />
        <b>{{ label(pair.move) }}</b>
        <button v-if="canEdit" type="button" data-match-edit @click="emit('edit')">
          {{ t('mixtape.studio.pairToStudio') }} ›
        </button>
      </header>
      <small v-if="pair.move" class="explain">{{ t('mixtape.studio.motion_' + pair.move) }}</small>
      <div class="duet">
        <section v-for="side in pair.sides" :key="side.id" :data-match-side="side.id">
          <div class="song">
            <MixtapeStudioKeyBadge :musical-key="mix.formatArrangementKey(side.track)" />
            <BubbleBoxTrigger tag="strong" :title="side.title" only-when-overflow
              >{{ side.track.mixOrder }} · {{ side.title }}</BubbleBoxTrigger
            >
          </div>
          <small>{{ t('mixtape.studio.pairChoices') }}</small>
          <div class="neighbors">
            <MixtapeStudioKeyBadge
              v-for="key in side.compatible"
              :key="key"
              :musical-key="mix.formatTrackKey(key)"
            /><span v-if="!side.compatible.length">—</span>
          </div>
          <small>{{ t('mixtape.studio.pairShift') }}</small>
          <div class="pitch-list">
            <BubbleBoxTrigger
              v-for="option in side.choices"
              :key="option.shift"
              tag="button"
              type="button"
              wrapper-tag="span"
              :title="
                side.track.masterTempo === false
                  ? t('mixtape.studio.pairVinyl')
                  : t('mixtape.studio.pairShiftTip', {
                      title: side.title,
                      key: mix.formatTrackKey(option.key),
                      amount: amount(option.shift),
                      match: label(option.move)
                    })
              "
              :data-match-shift="option.shift"
              :aria-pressed="option.selected"
              :disabled="
                side.track.masterTempo === false ||
                side.missing ||
                !side.key ||
                mix.outputRunning.value
              "
              :aria-label="
                t('mixtape.studio.pairShiftTip', {
                  title: side.title,
                  key: mix.formatTrackKey(option.key),
                  amount: amount(option.shift),
                  match: label(option.move)
                })
              "
              @click="!disabled && pitch.shiftTrack(side.id, option.shift)"
            >
              <span>{{ amount(option.shift) }}</span
              ><b>{{ mix.formatTrackKey(option.key) || '—' }}</b>
              <MixtapeHarmonyIcon v-if="option.move" :move="option.move" />
              <span v-else>—</span>
            </BubbleBoxTrigger>
          </div>
        </section>
      </div>
      <section v-if="pair.match === 'distant'" class="bridges">
        <b>{{ t('mixtape.studio.pairBridge') }}</b>
        <small>{{
          t(
            pair.a.linked || pair.b.linked
              ? 'mixtape.studio.pairLinked'
              : routes.length
                ? 'mixtape.studio.pairMoveHint'
                : 'mixtape.studio.pairNoRoute'
          )
        }}</small>
        <div v-for="(route, i) in routes" :key="i" class="route">
          <div class="steps">
            <div v-for="step in route" :key="step.id" class="song">
              <MixtapeStudioKeyBadge :musical-key="mix.formatTrackKey(step.key)" />
              <BubbleBoxTrigger tag="strong" :title="byId.get(step.id)?.title" only-when-overflow
                >{{ byId.get(step.id)?.track.mixOrder }} ·
                {{ byId.get(step.id)?.title }}</BubbleBoxTrigger
              >
              <small>{{ mix.formatTrackBpm(step.bpm) }} BPM</small>
            </div>
          </div>
          <button
            type="button"
            :data-bridge-route="i"
            :disabled="disabled || !order.available.value"
            @click="applyRoute(route.map((song) => song.id))"
          >
            {{ t('mixtape.studio.pairMove') }}
          </button>
        </div>
      </section>
    </template>
  </div>
</template>
<style scoped>
.match-panel {
  position: fixed;
  inset: auto;
  margin: 0;
  padding: 10px;
  overflow: auto;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg-elev);
  color: var(--text);
  box-shadow: 0 4px 18px var(--mixtape-menu-shadow);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.match-panel:focus {
  outline: none;
}
header,
.song,
.route,
.neighbors {
  display: flex;
  gap: 6px;
  align-items: center;
  min-width: 0;
}
header {
  flex-wrap: wrap;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border);
}
header button {
  white-space: nowrap;
}
header button,
.song small {
  margin-left: auto;
}
.explain {
  padding-top: 6px;
}
.neighbors {
  flex-wrap: wrap;
  gap: 4px;
}
.duet {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin-top: 10px;
}
.duet section {
  min-width: 0;
}
.duet section + section {
  padding-left: 9px;
  border-left: 1px solid var(--border);
}
@media (max-width: 440px) {
  .duet {
    grid-template-columns: minmax(0, 1fr);
  }
  .duet section + section {
    padding-left: 0;
    padding-top: 8px;
    border-left: 0;
    border-top: 1px solid var(--border);
  }
}
strong {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
small {
  display: block;
  color: var(--text-secondary);
  font-size: 11px;
}
section > small {
  margin: 6px 0 4px;
}
.pitch-list {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: 2px;
}
button {
  border-radius: 3px;
  font: inherit;
  font-size: 11px;
  padding: 4px 6px;
  border: 1px solid var(--border);
  cursor: pointer;
  background: var(--bg);
  color: var(--text);
}
.pitch-list button {
  display: flex;
  align-items: center;
  flex-direction: column;
  gap: 1px;
  padding: 3px 0;
  width: 100%;
}
button:enabled:hover,
button:focus-visible,
button[aria-pressed='true'] {
  border-color: var(--studio-transition);
  background: color-mix(in srgb, var(--studio-transition) 15%, var(--bg));
}
button:disabled {
  cursor: default;
  opacity: 0.6;
}
.compatible,
.same {
  color: var(--studio-sample);
}
.distant {
  color: var(--studio-amber);
}
.bridges {
  margin-top: 10px;
  border-top: 1px solid var(--border);
  padding-top: 8px;
}
.steps {
  flex: 1;
  min-width: 0;
}
.steps .song {
  padding-block: 2px;
}
.song small {
  white-space: nowrap;
}
.route {
  padding-block: 5px;
}
.route + .route {
  border-top: 1px solid var(--border);
}
</style>
