<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, provide, ref } from 'vue'
import { horizontalBrowseDeckLayoutKey } from '@renderer/composables/horizontalBrowse/horizontalBrowseModeShellTypes'
import HorizontalBrowseModeShell from './HorizontalBrowseModeShell.vue'

const props = defineProps<{ viewMode: 'dual' | 'edit'; collapsed: boolean }>()
const narrow = ref(false)
let media: MediaQueryList
const syncWidth = () => (narrow.value = media.matches)
onMounted(() => {
  media = window.matchMedia('(max-width: 1100px)')
  syncWidth()
  media.addEventListener('change', syncWidth)
})
onBeforeUnmount(() => media?.removeEventListener('change', syncWidth))
const compact = computed(() => props.collapsed && props.viewMode === 'dual')
provide(
  horizontalBrowseDeckLayoutKey,
  computed(() => {
    if (!compact.value) return 'expanded'
    return narrow.value ? 'compact-narrow' : 'compact'
  })
)
</script>

<template>
  <section
    class="deck-area"
    :class="{ compact, editing: viewMode === 'edit' }"
    data-user-guide-target="horizontal-decks"
  >
    <div id="horizontal-deck-workspace" class="deck-workspace">
      <HorizontalBrowseModeShell :view-mode="viewMode" />
    </div>
  </section>
</template>

<style scoped lang="scss">
.deck-area {
  --full-deck-height: 372px;
  --horizontal-browse-shell-height: var(--full-deck-height);
  --horizontal-browse-side-panel-width: calc((var(--full-deck-height) - 1px) / 2);
  display: flex;
  flex-direction: column;
  flex: none;
  position: relative;
  z-index: 10;
  background: var(--bg);
}
.editing {
  --horizontal-browse-shell-height: calc(var(--full-deck-height) * 0.6);
}
.deck-workspace {
  height: var(--horizontal-browse-shell-height);
  box-sizing: border-box;
  border-bottom: 1px solid var(--border);
}

.compact {
  --horizontal-browse-shell-height: 128px;
  --horizontal-browse-side-panel-width: 0px;
  --deck-row-inset: 4px;
  --deck-button-height: 21px;
  :deep(.horizontal-shell) {
    grid-template-columns: 48px minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
  }
  :deep(.controls),
  :deep(.waveform-stack) {
    min-height: 0;
    grid-template-rows: repeat(2, minmax(0, 1fr));
  }
  :deep(.deck-control-row) {
    grid-template-columns: minmax(0, 1fr);
  }
  :deep(.deck-control-row:last-child) {
    border-top: 1px solid var(--border);
  }
  :deep(.deck-controls) {
    display: grid;
    grid-template-rows: repeat(2, minmax(0, 1fr));
    justify-items: center;
    gap: 0;
    padding-block: var(--deck-row-inset);
  }
  :deep(.deck-button) {
    width: 32px;
    height: var(--deck-button-height);
    padding: 0;
    border-radius: 3px;
  }
  :deep(.detail-pair),
  :deep(.fader-panel),
  :deep(.cue-panels),
  :deep(.deck-band-controls),
  :deep(.overview__region--toolbar) {
    display: none;
  }
  :deep(.overview) {
    --deck-readout-width: 249px;
    --overview-waveform-side-inset: 0px;
    display: grid;
    grid-template-columns:
      38px clamp(274px, 18vw, 290px) minmax(0, 1fr) var(--deck-readout-width)
      64px;
    font-size: 11px;
    grid-template-rows: repeat(2, minmax(0, 1fr));
    grid-template-areas:
      'cover identity wave readings sync'
      'cover tools    wave readings sync';
    align-items: center;
    column-gap: 10px;
    padding: var(--deck-row-inset) 10px;
  }
  :deep(.overview--bottom) {
    border-top: 1px solid var(--border);
  }
  :deep(.overview .overview__region--deck-info) {
    display: grid;
    grid-area: 1 / 1 / -1 / -1;
    grid-template-columns: subgrid;
    grid-template-rows: subgrid;
    align-items: center;
    z-index: 0;
  }
  :deep(.deck-info-card),
  :deep(.deck-info-card__content) {
    display: contents;
  }
  :deep(.overview__region--muted) {
    grid-area: wave;
    align-self: stretch;
    z-index: 1;
  }
  :deep(.deck-info-card__cover-anchor) {
    grid-area: cover;
    width: 38px;
    height: 38px;
  }
  :deep(.deck-info-card__cover) {
    width: 100%;
    height: 100%;
    box-sizing: border-box;
    border-radius: 4px;
    background: var(--bg-elev);
  }
  :deep(.deck-info-card__identity) {
    grid-area: identity;
    align-items: baseline;
    gap: 5px;
  }
  :deep(.deck-info-card__title-line) {
    font-size: 12px;
    font-weight: 600;
  }
  :deep(.deck-info-card__artist-line) {
    font-size: 11px;
    max-width: 42%;
  }
  :deep(.deck-track-actions) {
    grid-area: tools;
    display: flex;
    align-items: center;
    gap: 5px;
    cursor: default;
    user-select: none;
  }
  :deep(.deck-track-actions .deck-move-button) {
    margin: 0;
  }
  :deep(.deck-track-actions .deck-move-button__trigger),
  :deep(.deck-track-actions .next-track-trigger) {
    min-width: 0;
    height: var(--deck-button-height);
    padding: 0 6px;
    margin: 0;
    border: 1px solid var(--border);
    background: transparent;
    color: var(--text-weak);
    font-size: 11px;
    font-weight: 500;
    white-space: nowrap;
    line-height: 1;
  }
  :deep(
    .deck-track-actions
      button:enabled:not(.is-active):is(:hover, :focus-visible, .is-open, [aria-expanded='true'])
  ) {
    background: var(--hover);
    color: var(--text);
    border-color: var(--accent);
  }
  :deep(.deck-track-actions .deck-move-button__menu) {
    left: 0;
    right: auto;
  }
  :deep(.overview .overview__region--deck-info:has(.deck-move-button__menu)) {
    overflow: visible;
    z-index: var(--shell-z-deck-menu);
  }
  :deep(.deck-info-card__meta-gap),
  :deep(.deck-info-card__meta-separator),
  :deep(.deck-info-card__next-track),
  :deep(.deck-info-card__locate-wrap) {
    display: none;
  }
  :deep(.deck-info-card__actions) {
    grid-area: sync;
    align-self: stretch;
    grid-template-rows: subgrid;
    gap: 0;
    margin: 0;
    height: auto;
  }
  :deep(.deck-info-action) {
    min-width: 0;
    height: var(--deck-button-height);
    padding: 0 4px;
  }
  :deep(.deck-info-action:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }
  :deep(.deck-track-actions .overview__loop-control) {
    gap: 0;
    padding-inline-end: 5px;
    border-inline-end: 1px solid var(--border);
  }
  :deep(.deck-track-actions .overview__loop-arrow),
  :deep(.deck-track-actions .overview__loop-value) {
    position: relative;
    height: var(--deck-button-height);
    border-radius: 0;
  }
  :deep(.deck-track-actions .overview__loop-control button:is(:hover, :focus-visible, .is-active)) {
    z-index: 1;
  }
  :deep(.deck-track-actions .overview__loop-arrow) {
    width: 19px;
  }
  :deep(.deck-track-actions .overview__loop-value) {
    min-width: 46px;
    padding-inline: 4px;
    margin-inline: -1px;
  }
  :deep(.deck-track-actions .overview__loop-control > :first-child button) {
    border-radius: 3px 0 0 3px;
  }
  :deep(.deck-track-actions .overview__loop-control > :last-child button) {
    border-radius: 0 3px 3px 0;
  }
  :deep(.deck-info-card__stats) {
    grid-area: readings;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto 66px;
    grid-template-areas: 'clock attributes tempo' 'meta meta tempo';
    column-gap: 6px;
    row-gap: 4px;
    margin: 0;
  }
  :deep(.deck-info-card__clock),
  :deep(.deck-info-card__track-meta) {
    display: flex;
    align-items: baseline;
    min-width: 0;
    font-variant-numeric: tabular-nums;
  }
  :deep(.deck-info-card__clock) {
    grid-area: clock;
    gap: 6px;
  }
  :deep(.deck-info-card__attributes) {
    grid-area: attributes;
    gap: 2px;
  }
  :deep(.deck-info-card__clock .deck-info-card__meta-line),
  :deep(.deck-info-card__meta-line--key) {
    flex-shrink: 1;
  }
  :deep(.deck-info-card__elapsed) {
    color: var(--text);
    font-size: 16px;
    font-weight: 600;
  }
  :deep(.deck-info-card__remaining) {
    font-size: 12px;
  }
  :deep(.deck-info-card__track-meta) {
    grid-area: meta;
    align-items: center;
    gap: 4px;
  }
  :deep(.deck-info-card__track-meta .deck-info-card__meta-line) {
    font-size: 11px;
  }
  :deep(.deck-info-card__track-meta .deck-info-card__meta-separator) {
    display: block;
    height: 9px;
    margin: 0;
  }
  :deep(.deck-info-card__bpm .deck-info-card__compact-label),
  :deep(.deck-info-card__energy .deck-info-card__compact-label) {
    display: inline;
  }
  :deep(.deck-tempo-control) {
    grid-area: tempo;
    display: grid;
    justify-items: center;
    gap: 3px;
    padding-inline-start: 8px;
    border-inline-start: 1px solid var(--border);
    color: var(--text-weak);
    font-size: 10px;
    line-height: 13px;
  }
  :deep(.deck-tempo-control .grid-adjust-bpm-input) {
    box-sizing: border-box;
    width: 57px;
    font-size: 13px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  @media (max-width: 1100px) {
    :deep(.overview) {
      grid-template-columns: 30px minmax(185px, 18vw) minmax(0, 1fr) var(--deck-readout-width) 60px;
      column-gap: 7px;
    }
    :deep(.deck-info-card__cover-anchor) {
      width: 30px;
      height: 30px;
    }
  }
}
</style>
