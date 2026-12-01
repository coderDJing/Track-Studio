<script setup lang="ts">
import { defineAsyncComponent, onMounted, onUnmounted, ref } from 'vue'
import DemoViewport from './app/DemoViewport.vue'

defineProps<{
  kind: 'dedup' | 'stem' | 'usb'
  copy: { title: string; body: string; notes: string[][]; caption: string }
}>()
const tools = {
  dedup: {
    width: 590,
    height: 305,
    component: defineAsyncComponent(() => import('./app/DemoDedupFlow.vue'))
  },
  stem: {
    width: 820,
    height: 590,
    component: defineAsyncComponent(() => import('./app/DemoStemWorkbench.vue'))
  },
  usb: {
    width: 860,
    height: 362,
    component: defineAsyncComponent(() => import('./app/DemoExternalLibrary.vue'))
  }
}
const surface = ref<HTMLElement>()
const visible = ref(false)
let observer: IntersectionObserver | undefined
onMounted(() => {
  observer = new IntersectionObserver(([entry]) => {
    visible.value = entry.isIntersecting
  })
  if (surface.value) observer.observe(surface.value)
})
onUnmounted(() => observer?.disconnect())
</script>

<template>
  <section :id="kind" class="study site-width" :class="'study-' + kind">
    <div class="study-text">
      <h2>{{ copy.title }}</h2>
      <p>{{ copy.body }}</p>
      <dl>
        <div v-for="[term, detail] in copy.notes" :key="term">
          <dt>{{ term }}</dt>
          <dd>{{ detail }}</dd>
        </div>
      </dl>
      <slot />
    </div>
    <figure class="study-example">
      <div
        ref="surface"
        class="study-viewport"
        :style="{
          '--height': tools[kind].height + 'px',
          '--ratio': tools[kind].width + '/' + tools[kind].height
        }"
      >
        <DemoViewport :width="tools[kind].width" :height="tools[kind].height">
          <component v-if="visible" :is="tools[kind].component" />
        </DemoViewport>
      </div>
      <figcaption>{{ copy.caption }}</figcaption>
    </figure>
  </section>
</template>
<style scoped>
.study {
  display: grid;
  grid-template-columns: minmax(0, 0.95fr) minmax(0, 1.55fr);
  gap: 6%;
  align-items: center;
  border-top: 1px solid var(--rule);
  padding-block: clamp(40px, 5vw, 76px);
}
.study-dedup .study-text {
  order: 1;
}
.study-dedup {
  grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
}
.study h2 {
  font-size: clamp(26px, 2.7vw, 42px);
  font-weight: 700;
  letter-spacing: -0.045em;
  line-height: 1.18;
}
.study-text > p {
  color: var(--sub);
  line-height: 1.75;
  margin-top: 14px;
}
.study-text dl {
  margin: 20px 0 0;
}
.study-text dl div {
  padding: 9px 0;
  border-top: 1px solid var(--rule);
}
.study-text dt {
  font-size: 15px;
  font-weight: 650;
}
.study-text dd {
  margin: 3px 0 0;
  font-size: 14px;
  line-height: 1.65;
  color: var(--sub);
}
.study-example {
  min-width: 0;
}
.study-viewport {
  background: var(--wash);
  border: 1px solid var(--rule);
  overflow: hidden;
  border-radius: 5px;
  height: var(--height);
}
.study-viewport:has(.is-mobile) {
  height: auto;
}
.study-example figcaption {
  padding-top: 8px;
  color: var(--sub);
  font-size: 13px;
  line-height: 1.5;
}
@media (max-width: 840px) {
  .study,
  .study-dedup {
    grid-template-columns: 1fr;
    gap: 18px;
  }
  .study-dedup .study-text {
    order: 0;
  }
}
</style>
