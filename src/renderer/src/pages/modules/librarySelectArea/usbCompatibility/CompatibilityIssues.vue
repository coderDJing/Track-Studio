<script setup lang="ts">
import { computed } from 'vue'
import type { Finding } from './assessment'
import { groupIssues } from './assessment'
import { tr } from './useCompatibility'
const props = defineProps<{ items: Finding[] }>()
const groups = computed(() => groupIssues(props.items))
</script>
<template>
  <div class="reasons">
    <div v-for="(line, n) in groups" :key="n" class="reason">
      <b :class="line.severity">{{ tr(line.severity) }}</b>
      <div>
        <span>{{ line.models.join(' · ') }}</span> — {{ line.message }}
        <a v-if="line.source" :href="line.source" target="_blank" rel="noopener noreferrer">{{
          tr('manual')
        }}</a>
      </div>
    </div>
  </div>
</template>
<style scoped>
.reason {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 12px;
  line-height: 1.65;
  word-break: break-word;
}
.reason b {
  flex: none;
  font-size: 11px;
  font-weight: 600;
}
.blocked {
  color: var(--danger-text);
}
.limited {
  color: var(--warning-text);
}
.unknown {
  color: var(--text-weak);
}
.reason span {
  color: var(--text-bright);
}
.reason a {
  margin-left: 4px;
  white-space: nowrap;
}
</style>
