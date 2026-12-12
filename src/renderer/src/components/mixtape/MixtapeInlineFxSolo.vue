<script setup lang="ts">
import { computed, inject, onScopeDispose } from 'vue'
import { useI18n } from 'vue-i18n'
import type { StudioTransitionEffect } from '@shared/mixtapeStudioTransitionFx'
import { blockSoloKey } from '../../composables/mixtape/studioBlockSolo'
import type { StudioTransitionFxControls } from '../../composables/mixtape/useStudioTransitionFx'
import MixtapeFxSolo from './MixtapeFxSolo.vue'
const props = defineProps<{
  controls: StudioTransitionFxControls
  effect: StudioTransitionEffect
  grid: { start: number; end: number }
  disabled?: boolean
}>()
const { t } = useI18n()
const solo = inject(blockSoloKey)
const target = computed(() => props.controls.soloTarget?.(props.effect))
const held = computed(() => !!(target.value && solo?.matches(target.value)))
let stop: (() => void) | undefined
function hold() {
  const value = target.value
  if (!solo || !value) return
  const range = props.controls.ranges[props.effect]
  const { start, end } = props.grid
  const sec = (fraction: number) => start + (end - start) * fraction
  stop = solo.hold(value, sec(range?.start ?? 0), sec(range?.end ?? 1))
}
function release() {
  stop?.()
  stop = undefined
}
onScopeDispose(release)
</script>
<template>
  <MixtapeFxSolo
    v-if="target && solo"
    :name="t('mixtape.studio.transitionEffects.' + effect)"
    :active="held"
    :disabled="!held && (!!disabled || controls.busy || solo.blocked() || !!solo.target.value)"
    @hold="hold"
    @release="release"
  />
</template>
