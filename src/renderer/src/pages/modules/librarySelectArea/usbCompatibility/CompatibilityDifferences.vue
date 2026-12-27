<script setup lang="ts">
import { computed } from 'vue'
import type { Catalog, Library, ListDiff } from '@shared/usbCompatibilityCatalog'
import { tr } from './useCompatibility'
import { libraryName } from './assessment'
const props = defineProps<{ catalog: Catalog; diffs: ListDiff[] }>()
const names = computed(
  () =>
    new Map(
      props.catalog.tracks.map((t) => [t.id, [t.artist, t.title].filter(Boolean).join(' – ')])
    )
)
const lists = computed(() => new Map(props.catalog.playlists.map((p) => [p.libraryType + p.id, p])))
const find = (d: ListDiff, k: Library) => lists.value.get(k + String(d[k]))
const plan = computed(() =>
  props.diffs.map((d) => {
    const a = find(d, 'deviceLibrary'),
      b = find(d, 'oneLibrary')
    const p = a ?? b
    return {
      title: p ? [...p.folders, p.name].join(' / ') : '—',
      status: d.status,
      counts:
        'Device Library ' +
        (a?.trackIds.length ?? '—') +
        ' · OneLibrary ' +
        (b?.trackIds.length ?? '—'),
      sections: [
        {
          label: tr('missingIn', { name: libraryName('deviceLibrary') }),
          ids: d.missingFromDevice
        },
        { label: tr('missingIn', { name: libraryName('oneLibrary') }), ids: d.missingFromOne },
        { label: tr('order'), ids: d.reordered }
      ].filter((s) => s.ids.length)
    }
  })
)
</script>
<template>
  <div class="diffs">
    <p>
      {{
        tr(catalog.libraries.length < 2 ? 'singleLib' : !plan.length ? 'emptyDiff' : 'scopedDiff')
      }}
    </p>
    <details v-for="(d, i) in plan" :key="i">
      <summary>
        {{ d.title }} · <span class="warn">{{ tr(d.status) }}</span> · {{ d.counts }}
      </summary>
      <div v-for="section in d.sections" :key="section.label">
        <b>{{ section.label }} · {{ section.ids.length }}</b>
        <ol>
          <li v-for="(id, n) in section.ids" :key="n">{{ names.get(id) || id }}</li>
        </ol>
      </div>
    </details>
  </div>
</template>
<style scoped>
.diffs {
  padding: 0 14px;
  overflow: auto;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
details {
  border-top: 1px solid var(--border);
  padding: 8px 0;
}
summary {
  cursor: pointer;
}
details div {
  padding: 6px 18px;
}
ol {
  margin: 0;
  padding-left: 18px;
}
</style>
