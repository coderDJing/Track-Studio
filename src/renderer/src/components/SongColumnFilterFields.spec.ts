// pnpm exec vitest run src/renderer/src/components/SongColumnFilterFields.spec.ts
import { renderToString } from '@vue/server-renderer'
import { h } from 'vue'
import { expect, it } from 'vitest'
import { buildSavedFilterConditionColumns } from '@renderer/pages/modules/songsArea/composables/songColumnStorage'
import {
  applyColumnFilter,
  clearColumnFilter,
  describeColumnFilter,
  getColumnFilterFields
} from '@renderer/utils/songColumnFilterEdit'
import SongColumnFilterFields from './SongColumnFilterFields.vue'

it.each([
  { negated: false, label: '无任何打点' },
  { negated: true, label: '已有打点' }
])(
  'edits cue status as a single choice without a value field ($label)',
  async ({ negated, label }) => {
    const column = buildSavedFilterConditionColumns('CuratedLibrary').find(
      (item) => item.key === 'noCues'
    )!
    const active = applyColumnFilter(column, { type: 'noCues', negated })
    expect(active.filterActive).toBe(true)
    expect(describeColumnFilter(active, 'Classic')).toBe(label)
    const html = await renderToString(h(SongColumnFilterFields, getColumnFilterFields(active)))
    expect(html.match(/<button\b/g)).toHaveLength(2)
    expect(html).toMatch(new RegExp(`aria-pressed="true"[^>]*>\\s*${label}\\s*</button>`))
    expect(html).not.toContain('<input')
    expect(clearColumnFilter(active)).toMatchObject({
      filterActive: false,
      filterNegated: undefined
    })
  }
)
