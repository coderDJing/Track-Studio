<script setup lang="ts">
// Each stroke follows the same two curves, changing phase across the band.
function strand(t: number) {
  const arc = Math.sin(t * Math.PI)
  const n = Math.round
  return [
    'M-50',
    n(112 + 410 * t),
    'C',
    n(80 + 125 * arc),
    n(515 - 500 * t),
    n(220 - 130 * arc),
    n(98 + 528 * t),
    500,
    n(449 + 52 * t),
    'S',
    780,
    570,
    965,
    n(428 + 58 * t),
    'C',
    n(1250 + 130 * arc),
    n(130 + 477 * t),
    n(1240 - 60 * arc),
    n(650 - 640 * t),
    1490,
    n(90 + 420 * t)
  ].join(' ')
}

const lines = Array.from({ length: 75 }, (_, i) => strand(i / 74))
</script>
<template>
  <div class="overtones" aria-hidden="true">
    <svg viewBox="0 0 1440 650" preserveAspectRatio="none" fill="none">
      <defs>
        <linearGradient id="spectrum">
          <stop stop-color="#6987ff" />
          <stop offset=".12" stop-color="#93d2ff" />
          <stop offset=".22" stop-color="#4846ff" />
          <stop offset=".42" stop-color="#986aff" />
          <stop offset=".61" stop-color="#615aff" />
          <stop offset=".76" stop-color="#9752ff" />
          <stop offset=".9" stop-color="#fd95cd" />
          <stop offset="1" stop-color="#fe62ae" />
        </linearGradient>
        <g id="harmonics" stroke="url(#spectrum)">
          <path
            v-for="(d, i) in lines"
            :key="i"
            :d="d"
            :opacity="0.12 + 0.72 * (1 - i / lines.length) ** 2"
          />
        </g>
      </defs>
      <use href="#harmonics" class="diffuse" />
      <use href="#harmonics" stroke-width=".86" />
    </svg>
  </div>
</template>

<style scoped>
.overtones {
  position: absolute;
  inset-inline: 0;
  height: clamp(510px, 46vw, 800px);
  bottom: -48%;
  z-index: -1;
  pointer-events: none;
  background:
    radial-gradient(ellipse 28% 36% at 12% 57%, #1645ed66, transparent),
    radial-gradient(ellipse 42% 30% at 51% 72%, #6641ff66, transparent),
    radial-gradient(ellipse 29% 35% at 93% 57%, #d31eac55, transparent);
  opacity: 0.6;
}
.dark .overtones {
  opacity: 1;
}
.overtones svg {
  width: 100%;
  height: 100%;
}
.diffuse {
  filter: blur(12px);
  stroke-width: 2;
}
@media (max-width: 760px) {
  .overtones {
    height: 290px;
    bottom: -98px;
  }
}
</style>
