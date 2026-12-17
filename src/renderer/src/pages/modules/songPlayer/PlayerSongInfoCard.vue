<script setup lang="ts">
import { computed, ref } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import TrackRatingInlineControl from '@renderer/components/TrackRatingInlineControl.vue'
import TrackColorInlinePicker from '@renderer/components/TrackColorInlinePicker.vue'
import {
  applyTrackAttributesEdit,
  canEditSongTrackAttributes
} from '@renderer/utils/trackAttributesEdit'
import {
  normalizeTrackColorId,
  normalizeTrackRating,
  type TrackColorId,
  type TrackRating
} from '@shared/trackAttributes'
import type { ISongInfo } from 'src/types/globals'

const props = defineProps<{
  song?: ISongInfo | null
  coverUrl: string
  placeholderSrc: string
  titleText: string
  artistText: string
  albumText: string
  labelText: string
}>()

const emit = defineEmits<{
  coverContextmenu: [event: MouseEvent]
  textContextmenu: [event: MouseEvent, text: string]
  mouseleave: []
}>()

const cardHovered = ref(false)
const editable = computed(() => canEditSongTrackAttributes(props.song))
const showAttributes = computed(
  () =>
    Boolean(props.song) &&
    (editable.value ||
      normalizeTrackRating(props.song?.rating) > 0 ||
      normalizeTrackColorId(props.song?.colorId) > 0)
)

const emitTextContextmenu = (event: MouseEvent, text: string) => {
  emit('textContextmenu', event, text)
}

const handleRatingChange = (rating: TrackRating) => {
  if (!props.song || !editable.value) return
  void applyTrackAttributesEdit([props.song], { rating })
}

const handleColorChange = (colorId: TrackColorId) => {
  if (!props.song || !editable.value) return
  void applyTrackAttributesEdit([props.song], { colorId })
}

const handlePopoverOpenChange = (open: boolean) => {
  if (!open && !cardHovered.value) {
    emit('mouseleave')
  }
}

const handleCardMouseLeave = () => {
  cardHovered.value = false
  emit('mouseleave')
}
</script>

<template>
  <div class="songInfo" @mouseenter="cardHovered = true" @mouseleave="handleCardMouseLeave">
    <div class="cover unselectable" @contextmenu.prevent="emit('coverContextmenu', $event)">
      <img v-if="coverUrl" :src="coverUrl" style="width: 280px; height: 280px" draggable="false" />
      <img
        v-else
        :src="placeholderSrc"
        class="theme-icon"
        style="width: 48px; height: 48px"
        draggable="false"
      />
    </div>
    <bubbleBoxTrigger
      tag="div"
      class="info selectable"
      style="font-size: 14px"
      :title="titleText"
      only-when-overflow
      @contextmenu.prevent="emitTextContextmenu($event, titleText)"
    >
      {{ titleText }}
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      tag="div"
      class="info selectable"
      style="font-size: 12px"
      :title="artistText"
      only-when-overflow
      @contextmenu.prevent="emitTextContextmenu($event, artistText)"
    >
      {{ artistText }}
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      tag="div"
      class="info selectable"
      style="font-size: 10px"
      :title="albumText"
      only-when-overflow
      @contextmenu.prevent="emitTextContextmenu($event, albumText)"
    >
      {{ albumText }}
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      tag="div"
      class="info selectable"
      style="font-size: 10px"
      :title="labelText"
      only-when-overflow
      @contextmenu.prevent="emitTextContextmenu($event, labelText)"
    >
      {{ labelText }}
    </bubbleBoxTrigger>
    <div v-if="showAttributes" class="songInfo__attributes unselectable">
      <TrackRatingInlineControl
        :rating="song?.rating"
        :editable="editable"
        @change="handleRatingChange"
      />
      <TrackColorInlinePicker
        :color-id="song?.colorId"
        :color-name="song?.colorName"
        :editable="editable"
        show-label
        @change="handleColorChange"
        @popover-open-change="handlePopoverOpenChange"
      />
    </div>
  </div>
</template>

<style lang="scss" scoped>
.songInfo {
  box-sizing: content-box;
  width: 300px;
  min-height: 370px;
  background-color: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 3px;
  padding: 10px 0 8px;
  color: var(--text);

  .cover {
    width: 100%;
    height: 280px;
    display: flex;
    justify-content: center;
    align-items: center;
  }

  .info {
    width: 100%;
    padding: 5px 10px 0;
    box-sizing: border-box;
    white-space: nowrap;
    text-align: center;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: text;
    user-select: text;
    -webkit-user-select: text;
  }

  .songInfo__attributes {
    margin-top: 8px;
    padding: 4px 10px 0;
    border-top: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
  }
}
</style>
