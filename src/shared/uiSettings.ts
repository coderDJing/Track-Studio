export const NEXT_TRACK_SPEED_RANGES = [3, 6, 10] as const
export type NextTrackSpeedRange = (typeof NEXT_TRACK_SPEED_RANGES)[number]
export const NEXT_TRACK_SCOPES = ['current', 'curated'] as const
export type NextTrackScope = (typeof NEXT_TRACK_SCOPES)[number]

export const UI_SETTING_KEYS = [
  'mainWindowBrowseMode',
  'hiddenPlayControlArea',
  'waveformMode',
  'rekordboxWaveformStyle',
  'keyDisplayStyle',
  'browserPlayerRightTrackInfo',
  'autoPlayNextSong',
  'startPlayPercent',
  'endPlayPercent',
  'playbackRangeMode',
  'playbackRangeSectionKinds',
  'playbackRangeSectionMatchMode',
  'playbackRangeSectionPreRollBars',
  'fastForwardTime',
  'fastBackwardTime',
  'fastForwardUnit',
  'fastBackwardUnit',
  'fastForwardBars',
  'fastBackwardBars',
  'enablePlaybackRange',
  'autoScrollToCurrentSong',
  'audioOutputDeviceId',
  'showTitleAudioVisualizer',
  'mainWindowTitleAudioVisualizerMode',
  'mixtapeWindowTitleAudioVisualizerMode',
  'horizontalBrowseFaderControlsExpanded',
  'nextTrackSpeedRange',
  'nextTrackScope',
  'showPlaylistTrackCount',
  'recentDialogSelectedSongListMaxCount',
  'songListBubbleAlways',
  'hideSongCart'
] as const

export type UiSettingKey = (typeof UI_SETTING_KEYS)[number]

export const LEGACY_UI_SETTING_KEYS = ['waveformStyle'] as const

export const STRIPPED_UI_SETTING_KEYS = [...UI_SETTING_KEYS, ...LEGACY_UI_SETTING_KEYS] as const
