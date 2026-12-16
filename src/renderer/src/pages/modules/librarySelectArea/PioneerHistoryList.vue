<script setup lang="ts">
import { computed } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { getPlaylistNodeDisplayName } from '@renderer/composables/rekordboxDesktop/playlistNodeDisplayName'
import { t } from '@renderer/utils/translate'
import type { IPioneerPlaylistTreeNode } from 'src/types/globals'

const props = defineProps<{
  sessions: IPioneerPlaylistTreeNode[]
  query: string
  selectedId: number
}>()
defineEmits<{ select: [session: IPioneerPlaylistTreeNode] }>()
const visibleSessions = computed(() => {
  const query = props.query.trim().toLowerCase()
  return props.sessions.filter(
    (session) =>
      session.isPlayHistoryNotice ||
      getPlaylistNodeDisplayName(session).toLowerCase().includes(query)
  )
})
</script>

<template>
  <section
    class="historyList unselectable"
    data-native-space-activation
    :aria-label="t('pioneer.history')"
  >
    <p v-if="!visibleSessions.length" role="status">{{ t('pioneer.noMatchingHistory') }}</p>
    <template v-for="session in visibleSessions" :key="session.id">
      <p v-if="session.isPlayHistoryNotice" role="status">
        {{ getPlaylistNodeDisplayName(session) }}
      </p>
      <button
        v-else
        type="button"
        :aria-current="session.id === selectedId ? 'true' : undefined"
        @keydown.space.stop
        @keyup.space.stop
        @click="$emit('select', session)"
      >
        <bubbleBoxTrigger
          tag="span"
          class="sessionName"
          :title="getPlaylistNodeDisplayName(session)"
          only-when-overflow
        >
          {{ getPlaylistNodeDisplayName(session) }}
        </bubbleBoxTrigger>
        <span v-if="session.historyTrackCount !== undefined" class="playCount">
          {{ t('pioneer.playCount', { count: session.historyTrackCount }) }}
        </span>
      </button>
    </template>
  </section>
</template>

<style scoped lang="scss">
.historyList {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--scrollbar) transparent;

  p {
    margin: 12px 16px;
    color: var(--text-weak);
    font-size: 12px;
  }

  button {
    display: block;
    width: 100%;
    padding: 6px 14px;
    color: var(--text);
    background: transparent;
    border: 0;
    text-align: left;
    font: inherit;
    font-size: 13px;
    cursor: pointer;

    &:hover,
    &[aria-current='true'] {
      background: var(--hover);
    }

    &[aria-current='true'] {
      box-shadow: inset 2px 0 var(--accent);
    }

    &:focus-visible {
      outline: 1px solid var(--accent);
      outline-offset: -1px;
    }
  }
}

.sessionName {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.playCount {
  display: block;
  margin-top: 2px;
  color: var(--text-weak);
  font-size: 11px;
}
</style>
