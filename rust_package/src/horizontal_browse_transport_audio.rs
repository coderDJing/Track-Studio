use super::horizontal_browse_transport_r3_stretch::R3MasterTempoProcessor;
use super::{DeckId, DeckState, HorizontalBrowseTransportEngine};

const MIN_RATE: f64 = 0.25;
const MAX_RATE: f64 = 4.0;
const SCRUB_MIN_RATE: f64 = 0.04;
const SCRUB_MAX_RATE: f64 = 8.0;
const SCRUB_RAMP_SEC: f64 = 0.006;
const MASTER_TEMPO_PULL_FRAMES: usize = 4096;
const PITCH_FADE_FRAMES: usize = 192;
const BAND_LOW_SPLIT_HZ: f64 = 360.0;
const BAND_HIGH_SPLIT_HZ: f64 = 2600.0;
const BAND_REDUCED_GAIN: f32 = 0.12;

impl HorizontalBrowseTransportEngine {
  pub(super) fn prepare_deck_start(&mut self, deck: DeckId) {
    if !has_primed_start(self.deck(deck), self.output_sample_rate) {
      self.reset_and_prime_master_tempo_state(deck);
    }
  }

  pub(super) fn set_master_tempo_enabled(&mut self, deck: DeckId, now_ms: f64, enabled: bool) {
    self.mark_state_changed();
    self.last_now_ms = now_ms;
    self.sync_deck_to_now(deck, now_ms);
    let was_master_tempo_active = should_use_master_tempo(self.deck(deck));
    {
      let target = self.deck_mut(deck);
      target.master_tempo_enabled = enabled;
    }
    self.sync_master_tempo_state_after_change(deck, was_master_tempo_active, false);
  }

  pub(super) fn set_pitch(
    &mut self,
    deck: DeckId,
    file_path: &str,
    semitones: i32,
    original: bool,
  ) {
    let target = self.deck(deck);
    if file_path.is_empty()
      || !crate::file_path_comparison::same_file_path(
        target.file_path.as_deref().unwrap_or(""),
        file_path,
      )
    {
      return;
    }
    let semitones = semitones.clamp(-12, 12);
    if target.pitch_semitones == semitones && target.audition_original_key == original {
      return;
    }
    let was_active = should_use_master_tempo(target);
    let target = self.deck_mut(deck);
    target.pitch_semitones = semitones;
    target.audition_original_key = original;
    self.mark_state_changed();
    self.sync_master_tempo_state_after_change(deck, was_active, false);
  }
}

pub(super) struct DeckMasterTempoState {
  processor: Option<R3MasterTempoProcessor>,
  channels: usize,
  processor_sample_rate: u32,
  pitched: bool,
  previous_sample: (f32, f32),
  fade_tail: [(f32, f32); PITCH_FADE_FRAMES],
  fade_left: usize,
  pitch_scale: f64,
  source_frame_cursor: f64,
  playhead_source_frame: f64,
  buffered_rate: f64,
  output_buffer: Vec<f32>,
  output_offset: usize,
  staging_input: Vec<f32>,
  staging_output: Vec<f32>,
  flushed: bool,
}

impl Default for DeckMasterTempoState {
  fn default() -> Self {
    Self {
      processor: None,
      channels: 2,
      processor_sample_rate: 0,
      pitched: false,
      previous_sample: (0.0, 0.0),
      fade_tail: [(0.0, 0.0); PITCH_FADE_FRAMES],
      fade_left: 0,
      pitch_scale: 1.0,
      source_frame_cursor: 0.0,
      playhead_source_frame: 0.0,
      buffered_rate: 0.0,
      output_buffer: Vec::new(),
      output_offset: 0,
      staging_input: Vec::new(),
      staging_output: Vec::new(),
      flushed: false,
    }
  }
}

fn clamp_rate(value: f64) -> f64 {
  if value.is_finite() && value > 0.0 {
    value.clamp(MIN_RATE, MAX_RATE)
  } else {
    1.0
  }
}

fn clamp_scrub_rate(value: f64) -> f64 {
  if value.is_finite() {
    value.clamp(-SCRUB_MAX_RATE, SCRUB_MAX_RATE)
  } else {
    0.0
  }
}

fn resolved_channels(target: &DeckState) -> usize {
  target.channels.max(1).min(2) as usize
}

fn resolved_output_sample_rate(output_sample_rate: f64, source_sample_rate: u32) -> u32 {
  if output_sample_rate.is_finite() && output_sample_rate >= 1.0 {
    output_sample_rate.round().clamp(1.0, u32::MAX as f64) as u32
  } else {
    source_sample_rate.max(1)
  }
}

pub(super) fn should_use_master_tempo(target: &DeckState) -> bool {
  if target.pcm_data.is_empty() || target.sample_rate == 0 || target.channels == 0 {
    return false;
  }
  // 已经在拉伸时划过原速不要关掉处理器，避免 BPM 拖动经过 1.0 时咔一声。
  target.pitch_semitones != 0
    || target.audition_original_key
    || (target.master_tempo_enabled
      && ((target.playback_rate - 1.0).abs() > 0.0001
        || target.master_tempo_state.processor.is_some()))
}

fn pitch_scale(target: &DeckState) -> f64 {
  if target.audition_original_key {
    return 1.0;
  }
  let base = if target.master_tempo_enabled {
    1.0
  } else {
    clamp_rate(target.playback_rate)
  };
  base * 2.0_f64.powf(target.pitch_semitones as f64 / 12.0)
}

fn configure_processor(target: &mut DeckState, output_sample_rate: f64) {
  let channels = resolved_channels(target);
  if target.sample_rate == 0 {
    target.master_tempo_state.processor = None;
    target.master_tempo_state.processor_sample_rate = 0;
    return;
  }
  let processor_sample_rate = resolved_output_sample_rate(output_sample_rate, target.sample_rate);
  let pitched = target.pitch_semitones != 0 || target.audition_original_key;
  let tempo = clamp_rate(target.playback_rate);
  let scale = pitch_scale(target);
  let processor = if pitched {
    R3MasterTempoProcessor::pitched(channels as u32, processor_sample_rate, tempo, scale)
  } else {
    R3MasterTempoProcessor::new(channels as u32, processor_sample_rate, tempo)
  };
  target.master_tempo_state.pitched = pitched;
  target.master_tempo_state.pitch_scale = scale;
  target.master_tempo_state.channels = channels;
  target.master_tempo_state.processor_sample_rate = processor_sample_rate;
  target.master_tempo_state.processor = processor;
  target.master_tempo_state.output_buffer.clear();
  target.master_tempo_state.output_offset = 0;
  target.master_tempo_state.flushed = false;
  target
    .master_tempo_state
    .staging_output
    .resize(channels * MASTER_TEMPO_PULL_FRAMES, 0.0);
}

// Keep the already-rendered tail across a cue, loop or change of processor.
pub(super) fn begin_pitch_fade(target: &mut DeckState) {
  let state = &mut target.master_tempo_state;
  if !target.playing
    || (!state.pitched && target.pitch_semitones == 0 && !target.audition_original_key)
    || state.fade_left == PITCH_FADE_FRAMES
  {
    return;
  }
  let channels = state.channels.max(1);
  let mut last = state.previous_sample;
  for (i, frame) in state.fade_tail.iter_mut().enumerate() {
    let index = state.output_offset + i * channels;
    if let Some(&left) = state.output_buffer.get(index) {
      last = (
        left,
        state
          .output_buffer
          .get(index + channels - 1)
          .copied()
          .unwrap_or(left),
      );
    }
    *frame = last;
  }
  state.fade_left = PITCH_FADE_FRAMES;
}

pub(super) fn reset_master_tempo_state(target: &mut DeckState) {
  begin_pitch_fade(target);
  let audio_current_sec =
    super::HorizontalBrowseTransportEngine::timeline_sec_to_audio_sec(target, target.current_sec);
  target.master_tempo_state.source_frame_cursor =
    (audio_current_sec - target.pcm_start_sec).max(0.0) * target.sample_rate as f64;
  target.master_tempo_state.playhead_source_frame =
    ((audio_current_sec - target.pcm_start_sec).max(0.0)) * target.sample_rate as f64;
  target.master_tempo_state.output_buffer.clear();
  target.master_tempo_state.output_offset = 0;
  target.master_tempo_state.flushed = false;
  if let Some(processor) = target.master_tempo_state.processor.as_mut() {
    processor.reset(clamp_rate(target.playback_rate));
  }
}

pub(super) fn clear_master_tempo_state(target: &mut DeckState) {
  target.master_tempo_state.pitched = false;
  target.master_tempo_state.processor = None;
  target.master_tempo_state.processor_sample_rate = 0;
  target.master_tempo_state.output_buffer.clear();
  target.master_tempo_state.output_offset = 0;
  target.master_tempo_state.staging_input.clear();
  target.master_tempo_state.flushed = false;
}

fn normalized_path(value: &Option<String>) -> &str {
  value.as_deref().map(str::trim).unwrap_or("")
}

fn has_full_track_pcm(target: &DeckState) -> bool {
  let file_path = normalized_path(&target.file_path);
  !file_path.is_empty()
    && crate::file_path_comparison::same_file_path(
      normalized_path(&target.loaded_file_path),
      file_path,
    )
    && crate::file_path_comparison::same_file_path(
      normalized_path(&target.fully_decoded_file_path),
      file_path,
    )
    && target.pcm_start_sec <= 0.0001
    && !target.pcm_data.is_empty()
    && target.sample_rate > 0
    && target.channels > 0
}

fn decoded_pcm_frame_count(target: &DeckState) -> Option<usize> {
  if target.sample_rate == 0 || target.channels == 0 {
    return None;
  }
  let frame_count = target.pcm_data.len() / target.channels as usize;
  if frame_count == 0 {
    return None;
  }
  Some(frame_count)
}

fn decoded_pcm_end_timeline_sec(target: &DeckState) -> Option<f64> {
  let frame_count = decoded_pcm_frame_count(target)?;
  let audio_end_sec = target.pcm_start_sec + frame_count as f64 / target.sample_rate as f64;
  let timeline_end_sec =
    super::HorizontalBrowseTransportEngine::audio_sec_to_timeline_sec(target, audio_end_sec);
  timeline_end_sec.is_finite().then_some(timeline_end_sec)
}

fn master_tempo_source_exhausted(target: &DeckState) -> bool {
  let Some(frame_count) = decoded_pcm_frame_count(target) else {
    return false;
  };
  target.master_tempo_state.flushed
    && target.master_tempo_state.source_frame_cursor + 0.0001 >= frame_count as f64
}

fn finish_deck_at_decoded_pcm_end(target: &mut DeckState) -> bool {
  if !has_full_track_pcm(target) {
    return false;
  }
  let Some(decoded_end_sec) = decoded_pcm_end_timeline_sec(target) else {
    return false;
  };
  let stop_sec = if target.duration_sec.is_finite() && target.duration_sec > 0.0 {
    decoded_end_sec.min(target.duration_sec)
  } else {
    decoded_end_sec
  };
  target.current_sec = stop_sec;
  target.last_observed_at_ms = -1.0;
  // Keep the user's play intent so seeking away from the tail resumes playback.
  target.scrub_preview.active = false;
  target.scrub_preview.rate = 0.0;
  clear_master_tempo_state(target);
  true
}

pub(super) fn reset_band_filter_state(target: &mut DeckState) {
  target.band_filter_state = Default::default();
}

fn one_pole_alpha(cutoff_hz: f64, output_sample_rate: f64) -> f32 {
  if !cutoff_hz.is_finite() || cutoff_hz <= 0.0 || output_sample_rate <= 0.0 {
    return 1.0;
  }
  (1.0 - (-std::f64::consts::TAU * cutoff_hz / output_sample_rate).exp()).clamp(0.0, 1.0) as f32
}

fn low_pass_sample(previous: &mut f32, input: f32, alpha: f32) -> f32 {
  *previous += alpha * (input - *previous);
  *previous
}

pub(super) fn apply_band_filter(
  target: &mut DeckState,
  left: f32,
  right: f32,
  output_sample_rate: f64,
) -> (f32, f32) {
  if !output_sample_rate.is_finite() || output_sample_rate <= 0.0 {
    return (left, right);
  }

  if !target.band_filter_state.initialized {
    target.band_filter_state.low_split.left = left;
    target.band_filter_state.low_split.right = right;
    target.band_filter_state.high_split.left = left;
    target.band_filter_state.high_split.right = right;
    target.band_filter_state.initialized = true;
  }

  if target.band_filter_state.cached_sample_rate != output_sample_rate {
    target.band_filter_state.low_alpha = one_pole_alpha(BAND_LOW_SPLIT_HZ, output_sample_rate);
    target.band_filter_state.high_alpha = one_pole_alpha(BAND_HIGH_SPLIT_HZ, output_sample_rate);
    target.band_filter_state.cached_sample_rate = output_sample_rate;
  }
  let low_alpha = target.band_filter_state.low_alpha;
  let high_alpha = target.band_filter_state.high_alpha;
  let low_left = low_pass_sample(
    &mut target.band_filter_state.low_split.left,
    left,
    low_alpha,
  );
  let low_right = low_pass_sample(
    &mut target.band_filter_state.low_split.right,
    right,
    low_alpha,
  );
  let low_mid_left = low_pass_sample(
    &mut target.band_filter_state.high_split.left,
    left,
    high_alpha,
  );
  let low_mid_right = low_pass_sample(
    &mut target.band_filter_state.high_split.right,
    right,
    high_alpha,
  );
  let mid_left = low_mid_left - low_left;
  let mid_right = low_mid_right - low_right;
  let high_left = left - low_mid_left;
  let high_right = right - low_mid_right;

  let low_gain = if target.band_state.low { 1.0 } else { 0.0 };
  let mid_gain = if target.band_state.mid {
    1.0
  } else {
    BAND_REDUCED_GAIN
  };
  let high_gain = if target.band_state.high {
    1.0
  } else {
    BAND_REDUCED_GAIN
  };
  (
    low_left * low_gain + mid_left * mid_gain + high_left * high_gain,
    low_right * low_gain + mid_right * mid_gain + high_right * high_gain,
  )
}

fn ensure_processor_configured(target: &mut DeckState, output_sample_rate: f64) {
  let channels = resolved_channels(target);
  let processor_sample_rate = resolved_output_sample_rate(output_sample_rate, target.sample_rate);
  let already_configured = target.master_tempo_state.processor.is_some()
    && (target.pitch_semitones == 0 || target.master_tempo_state.pitched)
    && target.master_tempo_state.channels == channels
    && target.master_tempo_state.processor_sample_rate == processor_sample_rate;
  if !already_configured {
    reset_master_tempo_state(target);
    configure_processor(target, output_sample_rate);
  }
}

fn read_source_sample(
  source_data: &[f32],
  frame_count: usize,
  source_channels: usize,
  source_frame: f64,
  channel: usize,
) -> f32 {
  if frame_count == 0 || source_channels == 0 {
    return 0.0;
  }
  let base_index = source_frame.floor().max(0.0) as usize;
  if base_index >= frame_count {
    return 0.0;
  }
  let next_index = (base_index + 1).min(frame_count - 1);
  let frac = (source_frame - base_index as f64).clamp(0.0, 1.0) as f32;
  let source_channel = channel.min(source_channels - 1);
  let left = source_data
    .get(base_index * source_channels + source_channel)
    .copied()
    .unwrap_or(0.0);
  let right = source_data
    .get(next_index * source_channels + source_channel)
    .copied()
    .unwrap_or(left);
  left + (right - left) * frac
}

fn sample_silent_lead_in(target: &mut DeckState, output_sample_rate: f64) -> bool {
  if !target.current_sec.is_finite() {
    target.current_sec = 0.0;
    return false;
  }
  let pcm_start_timeline_sec =
    super::HorizontalBrowseTransportEngine::audio_sec_to_timeline_sec(target, target.pcm_start_sec);
  if target.current_sec >= pcm_start_timeline_sec {
    return false;
  }
  target.current_sec += clamp_rate(target.playback_rate) / output_sample_rate.max(1.0);
  target.last_observed_at_ms = -1.0;
  if target.current_sec >= pcm_start_timeline_sec {
    reset_master_tempo_state(target);
  }
  true
}

pub(super) fn is_scrub_preview_rendering(target: &DeckState) -> bool {
  (target.scrub_preview.active && target.scrub_preview.rate.abs() >= SCRUB_MIN_RATE)
    || target.scrub_preview.level > 0.0001
}

fn append_source_chunk(target: &mut DeckState, output_sample_rate: f64) -> bool {
  let frames_required = target
    .master_tempo_state
    .processor
    .as_ref()
    .map(R3MasterTempoProcessor::input_frames_required)
    .unwrap_or(0);
  if frames_required == 0 {
    return false;
  }
  let channels = target.master_tempo_state.channels.max(1);
  let frame_count = target.pcm_data.len() / target.channels.max(1) as usize;
  let start_frame = target.master_tempo_state.source_frame_cursor.max(0.0);
  if start_frame >= frame_count as f64 {
    return false;
  }
  let source_step = target.sample_rate as f64 / output_sample_rate.max(1.0);
  let remaining_output_frames = ((frame_count as f64 - start_frame) / source_step.max(0.000001))
    .ceil()
    .max(0.0) as usize;
  let frames_to_feed = frames_required.min(remaining_output_frames);
  if frames_to_feed == 0 {
    return false;
  }
  target
    .master_tempo_state
    .staging_input
    .resize(frames_to_feed * channels, 0.0);

  let source_channels = target.channels.max(1) as usize;
  let pcm_data = target.pcm_data.as_ref().as_slice();
  for frame_offset in 0..frames_to_feed {
    let source_frame = start_frame + frame_offset as f64 * source_step;
    for channel in 0..channels {
      let sample = read_source_sample(
        pcm_data,
        frame_count,
        source_channels,
        source_frame,
        channel,
      );
      target.master_tempo_state.staging_input[frame_offset * channels + channel] = sample;
    }
  }

  if let Some(processor) = target.master_tempo_state.processor.as_mut() {
    processor.set_tempo(clamp_rate(target.playback_rate));
    if !processor.process_interleaved(&target.master_tempo_state.staging_input, frames_to_feed) {
      return false;
    }
  }
  target.master_tempo_state.source_frame_cursor =
    (start_frame + frames_to_feed as f64 * source_step).min(frame_count as f64);
  true
}

fn pull_processed_output(target: &mut DeckState) -> usize {
  let channels = target.master_tempo_state.channels.max(1);
  let scale = pitch_scale(target);
  let Some(processor) = target.master_tempo_state.processor.as_mut() else {
    return 0;
  };
  processor.set_tempo(clamp_rate(target.playback_rate));
  if scale != target.master_tempo_state.pitch_scale {
    processor.set_pitch(scale);
    target.master_tempo_state.pitch_scale = scale;
  }
  let received = processor.retrieve_interleaved(
    target.master_tempo_state.staging_output.as_mut_slice(),
    MASTER_TEMPO_PULL_FRAMES,
  );
  if received > 0 {
    target.master_tempo_state.buffered_rate = clamp_rate(target.playback_rate);
    let sample_count = received * channels;
    target
      .master_tempo_state
      .output_buffer
      .extend_from_slice(&target.master_tempo_state.staging_output[..sample_count]);
  }
  received
}

fn ensure_output_samples(target: &mut DeckState, output_sample_rate: f64) {
  let channels = target.master_tempo_state.channels.max(1);
  loop {
    let available_frames = (target.master_tempo_state.output_buffer.len()
      - target.master_tempo_state.output_offset)
      / channels;
    if available_frames > 0 {
      return;
    }

    if pull_processed_output(target) > 0 {
      continue;
    }

    if append_source_chunk(target, output_sample_rate) {
      continue;
    }

    if !target.master_tempo_state.flushed {
      if let Some(processor) = target.master_tempo_state.processor.as_mut() {
        processor.finish();
      }
      target.master_tempo_state.flushed = true;
      continue;
    }

    return;
  }
}

// A pause, seek, or BeatSync may already have prepared the first output block.
// Check the source position and format again before reusing it at play time.
fn has_primed_start(target: &DeckState, output_sample_rate: u32) -> bool {
  let state = &target.master_tempo_state;
  if !target.master_tempo_enabled
    || target.pitch_semitones != 0
    || target.audition_original_key
    || state.pitched
    || state.processor.is_none()
    || state.processor_sample_rate != output_sample_rate
    || state.channels != resolved_channels(target)
    || state.buffered_rate != clamp_rate(target.playback_rate)
    || state.output_offset != 0
    || state.output_buffer.is_empty()
    || state.flushed
  {
    return false;
  }
  let audio_sec =
    HorizontalBrowseTransportEngine::timeline_sec_to_audio_sec(target, target.current_sec);
  let source_frame = (audio_sec - target.pcm_start_sec) * target.sample_rate as f64;
  (state.playhead_source_frame - source_frame).abs() < 0.0001
}

pub(super) fn prime_master_tempo_state(target: &mut DeckState, output_sample_rate: f64) {
  if !should_use_master_tempo(target) {
    return;
  }
  ensure_processor_configured(target, output_sample_rate);
  if target.master_tempo_state.processor.is_none() {
    return;
  }
  ensure_output_samples(target, output_sample_rate);
}

fn wrap_playing_loop(target: &mut DeckState, step_sec: f64) {
  if !target.loop_active {
    return;
  }
  if target.loop_pending_entry {
    if target.current_sec < target.loop_start_sec {
      return;
    }
    target.loop_pending_entry = false;
  }
  let length = target.loop_end_sec - target.loop_start_sec;
  if length <= super::HORIZONTAL_BROWSE_LOOP_POSITION_EPSILON_SEC {
    return;
  }
  // A loop boundary can fall between two samples. Carry that fraction into the
  // next cycle instead of shortening every cycle by the transport seek tolerance.
  let overshoot = target.current_sec - target.loop_end_sec;
  if overshoot >= -1e-9 {
    let remainder = if overshoot <= step_sec + 1e-9 {
      overshoot.max(0.0) % length
    } else {
      // A seek outside the loop still returns to its start.
      0.0
    };
    target.current_sec = target.loop_start_sec + remainder;
  } else if target.current_sec
    < target.loop_start_sec - super::HORIZONTAL_BROWSE_LOOP_POSITION_EPSILON_SEC
  {
    target.current_sec = target.loop_start_sec;
  } else {
    return;
  }
  reset_master_tempo_state(target);
}

fn sample_deck_rate(target: &mut DeckState, output_sample_rate: f64) -> (f32, f32) {
  let frame_count = target.pcm_data.len() / target.channels as usize;
  if frame_count == 0 {
    return (0.0, 0.0);
  }
  let audio_current_sec =
    super::HorizontalBrowseTransportEngine::timeline_sec_to_audio_sec(target, target.current_sec);
  let source_frame =
    ((audio_current_sec - target.pcm_start_sec).max(0.0)) * target.sample_rate as f64;
  let base_index = source_frame.floor() as usize;
  if base_index >= frame_count {
    finish_deck_at_decoded_pcm_end(target);
    return (0.0, 0.0);
  }
  let frac = (source_frame - base_index as f64) as f32;
  let next_index = (base_index + 1).min(frame_count - 1);
  let channels = target.channels as usize;
  let read_sample = |frame_index: usize, channel: usize, data: &[f32]| -> f32 {
    data
      .get(frame_index * channels + channel.min(channels - 1))
      .copied()
      .unwrap_or(0.0)
  };
  let pcm_data = target.pcm_data.as_ref().as_slice();
  let l0 = read_sample(base_index, 0, pcm_data);
  let l1 = read_sample(next_index, 0, pcm_data);
  let r0 = read_sample(base_index, if channels > 1 { 1 } else { 0 }, pcm_data);
  let r1 = read_sample(next_index, if channels > 1 { 1 } else { 0 }, pcm_data);
  let left = l0 + (l1 - l0) * frac;
  let right = r0 + (r1 - r0) * frac;

  let step_sec = clamp_rate(target.playback_rate) / output_sample_rate;
  target.current_sec += step_sec;
  target.last_observed_at_ms = -1.0;
  wrap_playing_loop(target, step_sec);
  if let Some(decoded_end_sec) = decoded_pcm_end_timeline_sec(target) {
    if target.current_sec >= decoded_end_sec && finish_deck_at_decoded_pcm_end(target) {
      return (left, right);
    }
  }
  if target.duration_sec.is_finite() && target.current_sec >= target.duration_sec {
    target.current_sec = target.duration_sec;
    clear_master_tempo_state(target);
  }
  (left, right)
}

fn sample_deck_scrub_preview(target: &mut DeckState, output_sample_rate: f64) -> (f32, f32) {
  let output_sample_rate = output_sample_rate.max(1.0);
  if target.pcm_data.is_empty() || target.sample_rate == 0 || target.channels == 0 {
    target.scrub_preview.level = 0.0;
    target.scrub_preview.rate = 0.0;
    return (0.0, 0.0);
  }

  let target_level =
    if target.scrub_preview.active && target.scrub_preview.rate.abs() >= SCRUB_MIN_RATE {
      1.0
    } else {
      0.0
    };
  let step = (1.0 / (SCRUB_RAMP_SEC * output_sample_rate)) as f32;
  if target.scrub_preview.level < target_level {
    target.scrub_preview.level = (target.scrub_preview.level + step).min(target_level);
  } else if target.scrub_preview.level > target_level {
    target.scrub_preview.level = (target.scrub_preview.level - step).max(target_level);
  }

  if target.scrub_preview.level <= 0.0001 {
    return (0.0, 0.0);
  }

  if target.scrub_preview.current_sec < 0.0 {
    target.scrub_preview.current_sec +=
      clamp_scrub_rate(target.scrub_preview.rate) / output_sample_rate;
    return (0.0, 0.0);
  }

  let frame_count = target.pcm_data.len() / target.channels as usize;
  if frame_count == 0 {
    return (0.0, 0.0);
  }
  let audio_current_sec = super::HorizontalBrowseTransportEngine::timeline_sec_to_audio_sec(
    target,
    target.scrub_preview.current_sec,
  );
  let source_frame =
    ((audio_current_sec - target.pcm_start_sec).max(0.0)) * target.sample_rate as f64;
  let base_index = source_frame.floor() as usize;
  if base_index >= frame_count {
    target.scrub_preview.rate = 0.0;
    return (0.0, 0.0);
  }

  let frac = (source_frame - base_index as f64) as f32;
  let next_index = (base_index + 1).min(frame_count - 1);
  let channels = target.channels as usize;
  let pcm_data = target.pcm_data.as_ref().as_slice();
  let read_sample = |frame_index: usize, channel: usize| -> f32 {
    pcm_data
      .get(frame_index * channels + channel.min(channels - 1))
      .copied()
      .unwrap_or(0.0)
  };
  let l0 = read_sample(base_index, 0);
  let l1 = read_sample(next_index, 0);
  let r0 = read_sample(base_index, if channels > 1 { 1 } else { 0 });
  let r1 = read_sample(next_index, if channels > 1 { 1 } else { 0 });
  let left = l0 + (l1 - l0) * frac;
  let right = r0 + (r1 - r0) * frac;

  let rate = clamp_scrub_rate(target.scrub_preview.rate);
  target.scrub_preview.current_sec += rate / output_sample_rate;
  target.scrub_preview.current_sec = if target.duration_sec.is_finite() && target.duration_sec > 0.0
  {
    target.scrub_preview.current_sec.min(target.duration_sec)
  } else {
    target.scrub_preview.current_sec
  };

  let gain = target.scrub_preview.level;
  (left * gain, right * gain)
}

fn sample_deck_master_tempo(target: &mut DeckState, output_sample_rate: f64) -> (f32, f32) {
  if target.master_tempo_state.processor.is_none() {
    reset_master_tempo_state(target);
  }
  prime_master_tempo_state(target, output_sample_rate);

  let channels = target.master_tempo_state.channels.max(1);
  let available_frames = (target.master_tempo_state.output_buffer.len()
    - target.master_tempo_state.output_offset)
    / channels;
  if available_frames == 0 {
    if master_tempo_source_exhausted(target) {
      finish_deck_at_decoded_pcm_end(target);
    }
    return (0.0, 0.0);
  }

  let base = target.master_tempo_state.output_offset;
  let left = target
    .master_tempo_state
    .output_buffer
    .get(base)
    .copied()
    .unwrap_or(0.0);
  let right = target
    .master_tempo_state
    .output_buffer
    .get(base + if channels > 1 { 1 } else { 0 })
    .copied()
    .unwrap_or(left);
  target.master_tempo_state.output_offset += channels;
  if target.master_tempo_state.output_offset >= target.master_tempo_state.output_buffer.len() {
    target.master_tempo_state.output_buffer.clear();
    target.master_tempo_state.output_offset = 0;
  } else if target.master_tempo_state.output_offset > channels * MASTER_TEMPO_PULL_FRAMES {
    target
      .master_tempo_state
      .output_buffer
      .drain(..target.master_tempo_state.output_offset);
    target.master_tempo_state.output_offset = 0;
  }

  let step_sec = clamp_rate(target.playback_rate) / output_sample_rate.max(1.0);
  target.master_tempo_state.playhead_source_frame += step_sec * target.sample_rate as f64;
  let audio_sec = target.pcm_start_sec
    + target.master_tempo_state.playhead_source_frame / target.sample_rate as f64;
  target.current_sec =
    super::HorizontalBrowseTransportEngine::audio_sec_to_timeline_sec(target, audio_sec);
  target.last_observed_at_ms = -1.0;
  wrap_playing_loop(target, step_sec);

  if target.duration_sec.is_finite() && target.current_sec >= target.duration_sec {
    target.current_sec = target.duration_sec;
    clear_master_tempo_state(target);
  }

  (left, right)
}

pub(super) fn sample_deck(target: &mut DeckState, output_sample_rate: f64) -> (f32, f32) {
  if is_scrub_preview_rendering(target) {
    return sample_deck_scrub_preview(target, output_sample_rate);
  }
  if !target.playing
    || target.pcm_data.is_empty()
    || target.sample_rate == 0
    || target.channels == 0
  {
    return (0.0, 0.0);
  }
  if let Some(end_sec) = super::HorizontalBrowseTransportEngine::effective_track_end_sec(target) {
    if target.current_sec >= end_sec {
      target.current_sec = end_sec;
      target.last_observed_at_ms = -1.0;
      return (0.0, 0.0);
    }
  }
  if sample_silent_lead_in(target, output_sample_rate) {
    return (0.0, 0.0);
  }
  let mut sample = if should_use_master_tempo(target) {
    sample_deck_master_tempo(target, output_sample_rate)
  } else {
    sample_deck_rate(target, output_sample_rate)
  };
  let state = &mut target.master_tempo_state;
  if state.fade_left > 0 {
    let index = PITCH_FADE_FRAMES - state.fade_left;
    let old = state.fade_tail[index];
    let mix = (index + 1) as f32 / PITCH_FADE_FRAMES as f32;
    sample = (
      old.0 + (sample.0 - old.0) * mix,
      old.1 + (sample.1 - old.1) * mix,
    );
    state.fade_left -= 1;
  }
  state.previous_sample = sample;
  sample
}

#[cfg(test)]
mod pitch_tests {
  use super::*;
  use std::sync::Arc;

  fn install_tone(deck: &mut DeckState, path: &str, hz: f64) {
    deck.file_path = Some(path.to_owned());
    deck.loaded_file_path = deck.file_path.clone();
    deck.fully_decoded_file_path = deck.file_path.clone();
    deck.sample_rate = 48000;
    deck.channels = 1;
    deck.duration_sec = 12.0;
    deck.playback_rate = 1.0;
    deck.master_tempo_enabled = true;
    deck.playing = true;
    deck.pcm_data = Arc::new(
      (0..576000)
        .map(|i| (std::f64::consts::TAU * i as f64 * hz / 48000.0).sin() as f32 * 0.4)
        .collect(),
    );
  }

  fn assert_pitch(deck: &mut DeckState, expected: f64) {
    // Omit the stretcher's short transition after a live ratio change.
    for _ in 0..24000 {
      sample_deck(deck, 48000.0);
    }
    let mut previous = 0.0;
    let mut crossings = 0;
    for _ in 0..48000 {
      let sample = sample_deck(deck, 48000.0).0;
      if sample > 0.0 && previous <= 0.0 {
        crossings += 1;
      }
      previous = sample;
    }
    assert!(
      (crossings as f64 - expected).abs() < 2.0,
      "measured {crossings} Hz, expected {expected}"
    );
  }

  #[test]
  fn resume_reuses_only_a_matching_primed_master_tempo_block() {
    if std::env::var_os("FRKB_R3_STRETCH_LIBRARY").is_none() {
      return;
    }
    let mut engine = HorizontalBrowseTransportEngine::default();
    engine.output_sample_rate = 48000;
    install_tone(&mut engine.top, "a.wav", 440.0);
    engine.top.playback_rate = 1.05;
    engine.set_playing(DeckId::Top, 1000.0, false);
    assert!(has_primed_start(&engine.top, 48000));
    assert!(!has_primed_start(&engine.top, 44100));
    engine.top.current_sec += 0.1;
    assert!(!has_primed_start(&engine.top, 48000));
    engine.top.current_sec -= 0.1;
    engine.top.pitch_semitones = 1;
    assert!(!has_primed_start(&engine.top, 48000));
    engine.top.pitch_semitones = 0;

    // A reset refills the whole block. Retain a shorter prefix to detect a second prime.
    let block = &mut engine.top.master_tempo_state.output_buffer;
    assert!(block.len() > 4);
    block.truncate(4);
    engine.set_playing(DeckId::Top, 1100.0, true);
    assert_eq!(engine.top.master_tempo_state.output_buffer.len(), 4);
    engine.sample_deck(DeckId::Top);
    assert!(!has_primed_start(&engine.top, 48000));

    engine.set_playing(DeckId::Top, 1200.0, false);
    engine.set_playback_rate(DeckId::Top, 1300.0, 1.15);
    assert!(!has_primed_start(&engine.top, 48000));
    engine.set_playing(DeckId::Top, 1400.0, true);
    assert_eq!(engine.top.master_tempo_state.buffered_rate, 1.15);
  }

  #[test]
  fn independent_deck_pitch_original_hold_rate_and_seek() {
    if std::env::var_os("FRKB_R3_STRETCH_LIBRARY").is_none() {
      return;
    }
    let mut engine = HorizontalBrowseTransportEngine::default();
    engine.output_sample_rate = 48000;
    install_tone(&mut engine.top, "a.wav", 440.0);
    install_tone(&mut engine.bottom, "b.wav", 330.0);
    engine.set_pitch(DeckId::Top, "a.wav", -1, false);
    engine.set_pitch(DeckId::Bottom, "b.wav", 2, false);
    engine.set_pitch(DeckId::Top, "unloaded.wav", 10, false);
    assert_pitch(&mut engine.top, 415.305);
    assert_pitch(&mut engine.bottom, 370.415);
    assert!((engine.top.current_sec - 1.5).abs() < 0.001);
    engine.seek(DeckId::Top, 0.0, 4.0);
    assert_pitch(&mut engine.top, 415.305);
    assert!((engine.top.current_sec - 5.5).abs() < 0.001);
    engine.top.master_tempo_enabled = false;
    engine.top.playback_rate = 1.1;
    engine.set_pitch(DeckId::Top, "a.wav", -1, true);
    assert_pitch(&mut engine.top, 440.0);
    engine.set_pitch(DeckId::Top, "a.wav", -1, false);
    assert_pitch(&mut engine.top, 415.305 * 1.1);
    assert!((engine.top.current_sec - 8.8).abs() < 0.001);
  }
}
