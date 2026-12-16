<script setup lang="ts">
defineProps<{
  rulerMinuteTicks: {
    left: string
    sec: number
    label: string
    align: 'start' | 'center' | 'end'
  }[]
  rulerInactiveStyle: Record<string, string> | null
  hoverCursor?: { left: number; label: string } | null
}>()
</script>

<template>
  <div class="timeline-ruler__ticks">
    <div
      v-for="tick in rulerMinuteTicks"
      :key="`tick-${tick.sec}-${tick.left}`"
      class="timeline-ruler__tick"
      :style="{ left: tick.left }"
    >
      <div class="timeline-ruler__tick-line"></div>
      <div
        class="timeline-ruler__tick-label"
        :class="{
          'timeline-ruler__tick-label--start': tick.align === 'start',
          'timeline-ruler__tick-label--end': tick.align === 'end'
        }"
      >
        {{ tick.label }}
      </div>
    </div>
  </div>
  <div v-if="rulerInactiveStyle" class="timeline-ruler__inactive" :style="rulerInactiveStyle"></div>
  <div
    v-if="hoverCursor"
    class="timeline-ruler__hover"
    data-ruler-hover
    :style="{ left: `${hoverCursor.left}px` }"
    aria-hidden="true"
  >
    <span class="timeline-ruler__hover-pill">{{ hoverCursor.label }}</span>
  </div>
</template>

<style scoped lang="scss">
.timeline-ruler__ticks {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 1;
}

.timeline-ruler__tick {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 0;
  transform: translateX(0);
}

.timeline-ruler__tick-line {
  position: absolute;
  top: 2px;
  bottom: 13px;
  left: 0;
  width: 1px;
  transform: translateX(-50%);
  opacity: 0.45;
  background: repeating-linear-gradient(to bottom, var(--text-weak) 0 3px, transparent 3px 6px);
}

.timeline-ruler__tick-label {
  position: absolute;
  bottom: 2px;
  left: 0;
  transform: translateX(-50%);
  font-size: 10px;
  line-height: 10px;
  color: var(--text-weak);
  text-align: center;
  white-space: nowrap;
}

.timeline-ruler__tick-label--start {
  transform: translateX(0);
  text-align: left;
}

.timeline-ruler__tick-label--end {
  transform: translateX(-100%);
  text-align: right;
}

.timeline-ruler__inactive {
  position: absolute;
  top: 0;
  bottom: 0;
  background: var(--mixtape-ruler-inactive-bg);
  pointer-events: none;
  z-index: 0;
}

.timeline-ruler__hover {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: color-mix(in srgb, var(--accent) 75%, transparent);
  pointer-events: none;
  z-index: 4;
}

.timeline-ruler__hover-pill {
  position: absolute;
  top: 1px;
  left: 4px;
  padding: 1px 5px;
  border-radius: 2px;
  background: var(--bg-elev);
  border: 1px solid color-mix(in srgb, var(--accent) 55%, var(--border));
  box-shadow: 0 1px 3px color-mix(in srgb, #000 18%, transparent);
  color: var(--text);
  font-size: 9px;
  line-height: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
</style>
