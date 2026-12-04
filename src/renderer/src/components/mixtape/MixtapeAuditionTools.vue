<script setup lang="ts">
import type { useMixtapePageUi } from '@renderer/composables/mixtape/useMixtapePageUi'
import MixtapeLibraryBackings from './MixtapeLibraryBackings.vue'
import MixtapeVocalPlacements from './MixtapeVocalPlacements.vue'
import MixtapeTransitionAudition from './MixtapeTransitionAudition.vue'
type Tools = ReturnType<typeof useMixtapePageUi>['auditionTools']['value']
defineProps<{ tools: Tools }>()
</script>
<template>
  <MixtapeLibraryBackings v-if="tools.libraryFinder.title.value" :finder="tools.libraryFinder" />
  <MixtapeVocalPlacements v-else-if="tools.vocalFinder.names.value" :finder="tools.vocalFinder" />
  <MixtapeTransitionAudition
    v-else-if="tools.audition.session.value"
    :audition="tools.audition"
    :align="tools.dropAlignment"
    :sizing="tools.transitionResize"
    :rhythm="tools.rhythm"
    :reviews="tools.reviews"
    @return-to-order="tools.returnToOrder"
    :has-next-review="!!tools.nextReview.value"
    @next-review="tools.playNextReview"
    :mix="tools.mix"
    :editor="tools.editor"
    :stem="tools.stem"
    :disabled="tools.disabled"
    @lane="tools.applyAuditionLane"
    @find-backing="tools.findTransitionBacking"
    @glide="tools.glideAudition"
    @preset="tools.applyAuditionPreset"
  />
</template>
