import { type Ref, watch, computed, nextTick } from 'vue'
import type { VstEffect, VstSlot } from '@shared/mixtapeVst'
import { vstMotionRange } from './useVstFavorites'
import { type VstRack, vstLibraryItems } from './studioVstLibrary'
import type { useVstEditor } from './useVstEditor'
export function useVstInsertion(
  v: VstRack,
  editor: ReturnType<typeof useVstEditor>,
  browse: Ref<boolean>,
  search: Ref<string>
) {
  const { slot, inspecting, scanning, block, parameters, paramId } = v
  const presets = computed(() =>
    vstLibraryItems(v.catalog.value.effects, v.favorites.value, 'all', search.value).flatMap(
      ({ plugin: e, preset: p, width }) => {
        if (!p || !e) return []
        return [{ e, p, width, label: p.id === p.uid ? e.name : p.name + ' · ' + e.name }]
      }
    )
  )
  // Only explicitly inserting a plug-in should bring its window forward.
  // Selecting tracks, reopening a project or undoing should never steal focus.
  const inserted = v.inserted
  watch(
    [inserted, () => slot.value?.id, inspecting, browse, scanning],
    ([id, current, waiting, browsing, listing]) => {
      if (!id || waiting || listing) return
      inserted.value = undefined
      if (current !== id || browsing) return
      const lanes = slot.value?.lanes ?? []
      const range = block.value ?? vstMotionRange(lanes)
      if (range) {
        const moving = lanes.find(
          (l) => vstMotionRange([l]) && parameters.value.some((p) => p.id === l.id)
        )
        if (moving || block.value) {
          if (moving) paramId.value = moving.id
          void nextTick(() => {
            if (slot.value?.id === id && (!moving || paramId.value === moving.id))
              v.focusRange(range.start, range.end)
          })
        }
      }
      if (v.hasEditor.value && !editor.loading.value && !editor.opened.value) void editor.toggle()
    },
    { immediate: true }
  )
  async function add(e: VstEffect, preset?: VstSlot) {
    if (await v.add(e, preset)) {
      browse.value = false
      inserted.value = slot.value?.id
    }
  }

  return { presets, add }
}
