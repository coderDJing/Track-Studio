<script setup lang="ts">
import { computed, ref } from 'vue'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import { t } from '@renderer/utils/translate'
import { normalizeTrackRating, type TrackRating } from '@shared/trackAttributes'

const props = withDefaults(
  defineProps<{
    rating?: number
    editable?: boolean
    compact?: boolean
    showEmptyReadonly?: boolean
  }>(),
  {
    rating: 0,
    editable: false,
    compact: false,
    showEmptyReadonly: false
  }
)

const emit = defineEmits<{
  change: [rating: TrackRating]
}>()

const STAR_VALUES: readonly Exclude<TrackRating, 0>[] = [1, 2, 3, 4, 5]

const normalizedRating = computed<TrackRating>(() => normalizeTrackRating(props.rating))
const hoveredStar = ref<Exclude<TrackRating, 0> | null>(null)
const hoveredDom = ref<HTMLElement | null>(null)
const rootRef = ref<HTMLElement | null>(null)
const readonlyHovered = ref(false)

const previewRating = computed<number>(() => {
  if (props.editable && hoveredStar.value !== null) {
    return hoveredStar.value
  }
  return normalizedRating.value
})

const tooltipDom = computed<HTMLElement | undefined>(() => {
  if (props.editable) {
    return hoveredDom.value || undefined
  }
  if (readonlyHovered.value && (normalizedRating.value > 0 || props.showEmptyReadonly)) {
    return rootRef.value || undefined
  }
  return undefined
})

const tooltipText = computed<string>(() => {
  if (props.editable) {
    const star = hoveredStar.value
    if (!star) return ''
    if (normalizedRating.value === star) {
      return t('trackAttributes.clearRating')
    }
    return t('trackAttributes.clickToSetRating', { count: star })
  }
  if (!readonlyHovered.value) return ''
  if (normalizedRating.value > 0) {
    return `${t('trackAttributes.starsCount', { count: normalizedRating.value })} · ${t('trackAttributes.readOnlyHint')}`
  }
  if (props.showEmptyReadonly) {
    return `${t('trackAttributes.unrated')} · ${t('trackAttributes.readOnlyHint')}`
  }
  return ''
})

function onStarEnter(star: Exclude<TrackRating, 0>, event: MouseEvent | FocusEvent) {
  if (!props.editable) return
  hoveredStar.value = star
  hoveredDom.value = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
}

function onStarLeave(star: Exclude<TrackRating, 0>) {
  if (hoveredStar.value === star) {
    hoveredStar.value = null
    hoveredDom.value = null
  }
}

function onStarClick(star: Exclude<TrackRating, 0>) {
  if (!props.editable) return
  const next: TrackRating = normalizedRating.value === star ? 0 : star
  if (next === 0) onStarLeave(star)
  emit('change', next)
}

function handleRootMouseLeave() {
  readonlyHovered.value = false
  hoveredStar.value = null
  hoveredDom.value = null
}
</script>

<template>
  <div
    ref="rootRef"
    class="track-rating-inline"
    :class="{
      'is-editable': editable,
      'is-compact': compact,
      'is-unrated': normalizedRating === 0,
      'is-hovering': hoveredStar !== null
    }"
    role="group"
    :aria-label="t('trackAttributes.rating')"
    @mouseenter="!editable && (readonlyHovered = true)"
    @mouseleave="handleRootMouseLeave"
  >
    <template v-if="editable">
      <button
        v-for="star in STAR_VALUES"
        :key="star"
        type="button"
        class="track-rating-star-btn"
        :class="{
          'is-filled': star <= previewRating,
          'is-active-exact': normalizedRating === star
        }"
        :aria-label="t('trackAttributes.starsCount', { count: star })"
        :aria-pressed="normalizedRating === star"
        @mousedown.stop
        @dblclick.stop
        @click.stop="onStarClick(star)"
        @mouseenter="onStarEnter(star, $event)"
        @focus="onStarEnter(star, $event)"
        @mouseleave="onStarLeave(star)"
        @blur="onStarLeave(star)"
      >
        <svg viewBox="0 0 16 16" class="track-rating-star-icon" aria-hidden="true">
          <path
            d="M8 1.4l1.98 4.01 4.42.64-3.2 3.12.76 4.41L8 11.5l-3.96 2.08.76-4.41-3.2-3.12 4.42-.64L8 1.4z"
          />
        </svg>
      </button>
    </template>
    <template v-else-if="normalizedRating > 0 || showEmptyReadonly">
      <span
        v-for="star in STAR_VALUES"
        :key="star"
        class="track-rating-star-static"
        :class="{ 'is-filled': star <= normalizedRating }"
        aria-hidden="true"
      >
        <svg viewBox="0 0 16 16" class="track-rating-star-icon">
          <path
            d="M8 1.4l1.98 4.01 4.42.64-3.2 3.12.76 4.41L8 11.5l-3.96 2.08.76-4.41-3.2-3.12 4.42-.64L8 1.4z"
          />
        </svg>
      </span>
    </template>
    <span v-else class="track-rating-empty-dash" aria-hidden="true">-</span>
  </div>
  <bubbleBox v-if="tooltipDom && tooltipText" :dom="tooltipDom" :title="tooltipText" />
</template>

<style lang="scss" scoped>
.track-rating-inline {
  display: inline-flex;
  align-items: center;
  gap: 1px;
  min-width: 0;
  line-height: 1;
  vertical-align: middle;

  &.is-compact {
    gap: 0;
  }

  &.is-editable.is-unrated:not(.is-hovering) .track-rating-star-btn {
    opacity: 0.45;
  }
}

.track-rating-star-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--track-star-empty);
  cursor: pointer;
  transition:
    color 0.1s ease,
    opacity 0.12s ease,
    transform 0.08s ease;

  .is-compact & {
    width: 13px;
    height: 18px;
  }

  &.is-filled {
    color: var(--track-star-color);
  }

  &:hover {
    transform: scale(1.1);
  }

  &:focus-visible {
    outline: 1.5px solid var(--accent);
    outline-offset: 0;
  }
}

.track-rating-star-static {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 13px;
  height: 16px;
  color: var(--track-star-empty);

  .is-compact & {
    width: 12px;
    height: 15px;
  }

  &.is-filled {
    color: var(--track-star-color);
  }
}

.track-rating-star-icon {
  width: 12px;
  height: 12px;
  fill: currentColor;
  pointer-events: none;

  .is-compact & {
    width: 11px;
    height: 11px;
  }
}

.track-rating-empty-dash {
  color: var(--text-weak);
  font-family: var(--font-mono);
  font-size: 12px;
}
</style>
