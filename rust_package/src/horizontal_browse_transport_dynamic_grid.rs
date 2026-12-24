use super::*;

impl HorizontalBrowseTransportEngine {
  pub(super) fn normalize_downbeat_beat_offset(value: f64) -> Option<f64> {
    if !value.is_finite() {
      return None;
    }
    let rounded = value.round();
    if (value - rounded).abs() > 0.000001 || !(0.0..4.0).contains(&rounded) {
      return None;
    }
    Some(rounded)
  }

  pub(super) fn deck_time_basis_offset_sec(deck_state: &DeckState) -> f64 {
    let raw = deck_state.time_basis_offset_ms.unwrap_or(0.0);
    if raw.is_finite() && raw > 0.0 {
      raw / 1000.0
    } else {
      0.0
    }
  }

  pub(super) fn timeline_sec_to_audio_sec(deck_state: &DeckState, timeline_sec: f64) -> f64 {
    (timeline_sec - Self::deck_time_basis_offset_sec(deck_state)).max(0.0)
  }

  pub(super) fn audio_sec_to_timeline_sec(deck_state: &DeckState, audio_sec: f64) -> f64 {
    (audio_sec + Self::deck_time_basis_offset_sec(deck_state)).max(0.0)
  }

  fn dynamic_grid_first_beat_index(start_sec: f64, anchor_sec: f64, beat_sec: f64) -> i64 {
    ((start_sec - anchor_sec - HORIZONTAL_BROWSE_DYNAMIC_GRID_EPSILON_SEC) / beat_sec).ceil() as i64
  }

  fn dynamic_grid_last_beat_index(end_sec: f64, anchor_sec: f64, beat_sec: f64) -> i64 {
    ((end_sec - anchor_sec - HORIZONTAL_BROWSE_DYNAMIC_GRID_EPSILON_SEC) / beat_sec).floor() as i64
  }

  pub(super) fn extend_last_dynamic_grid_clip(target: &mut DeckState) {
    if let Some(clip) = target.dynamic_beat_grid.last_mut() {
      clip.end_sec = target.duration_sec;
      let last = Self::dynamic_grid_last_beat_index(clip.end_sec, clip.anchor_sec, clip.beat_sec);
      clip.line_count = (last - clip.first_beat_index + 1).max(0);
    }
  }

  pub(super) fn normalize_dynamic_beat_grid(
    raw_clips: Option<Vec<HorizontalBrowseTransportBeatGridClipInput>>,
    duration_sec: f64,
  ) -> Vec<DynamicBeatGridClipSnapshot> {
    let Some(raw_clips) = raw_clips else {
      return Vec::new();
    };
    if !duration_sec.is_finite() || duration_sec <= 0.0 || raw_clips.len() < 2 {
      return Vec::new();
    }

    let mut normalized = Vec::new();
    for clip in raw_clips {
      if !clip.start_sec.is_finite()
        || clip.start_sec < 0.0
        || !clip.anchor_sec.is_finite()
        || !clip.bpm.is_finite()
        || clip.bpm <= 0.0
      {
        return Vec::new();
      }
      let Some(downbeat_beat_offset) =
        Self::normalize_downbeat_beat_offset(clip.downbeat_beat_offset)
      else {
        return Vec::new();
      };
      normalized.push((
        clip.start_sec.max(0.0),
        clip.anchor_sec,
        clip.bpm,
        downbeat_beat_offset,
      ));
    }
    normalized.sort_by(|left, right| {
      left
        .0
        .partial_cmp(&right.0)
        .unwrap_or(std::cmp::Ordering::Equal)
    });
    if normalized.is_empty() || normalized[0].0.abs() > HORIZONTAL_BROWSE_DYNAMIC_GRID_EPSILON_SEC {
      return Vec::new();
    }
    normalized[0].0 = 0.0;
    for index in 1..normalized.len() {
      if normalized[index].0 <= normalized[index - 1].0
        || normalized[index].0 <= 0.0
        || normalized[index].0 >= duration_sec
      {
        return Vec::new();
      }
    }

    let mut result = Vec::new();
    let mut first_beat_ordinal = 0_i64;
    for index in 0..normalized.len() {
      let (start_sec, anchor_sec, bpm, downbeat_beat_offset) = normalized[index];
      let end_sec = normalized
        .get(index + 1)
        .map(|clip| clip.0)
        .unwrap_or(duration_sec);
      let beat_sec = 60.0 / bpm;
      if !beat_sec.is_finite() || beat_sec <= 0.0 || end_sec <= start_sec {
        return Vec::new();
      }
      let first_beat_index = Self::dynamic_grid_first_beat_index(start_sec, anchor_sec, beat_sec);
      let last_beat_index = Self::dynamic_grid_last_beat_index(end_sec, anchor_sec, beat_sec);
      let line_count = (last_beat_index - first_beat_index + 1).max(0);
      result.push(DynamicBeatGridClipSnapshot {
        start_sec,
        end_sec,
        anchor_sec,
        bpm,
        beat_sec,
        downbeat_beat_offset,
        first_beat_index,
        first_beat_ordinal,
        line_count,
      });
      first_beat_ordinal += line_count;
    }
    if result.len() < 2 || first_beat_ordinal <= 0 {
      Vec::new()
    } else {
      result
    }
  }

  pub(super) fn normalize_rekordbox_beat_grid_entries(
    raw_entries: Option<Vec<HorizontalBrowseTransportRekordboxBeatGridEntryInput>>,
  ) -> Vec<RekordboxBeatGridEntrySnapshot> {
    let Some(raw_entries) = raw_entries else {
      return Vec::new();
    };
    if raw_entries.len() < 2 {
      return Vec::new();
    }
    let mut entries = Vec::with_capacity(raw_entries.len());
    for entry in raw_entries {
      if !entry.time_ms.is_finite()
        || entry.time_ms < 0.0
        || !entry.bpm.is_finite()
        || entry.bpm <= 0.0
        || !(1..=4).contains(&entry.beat_number)
      {
        return Vec::new();
      }
      entries.push(RekordboxBeatGridEntrySnapshot {
        sec: entry.time_ms / 1000.0,
        bpm: entry.bpm,
        beat_number: entry.beat_number,
      });
    }
    entries.sort_by(|left, right| left.sec.total_cmp(&right.sec));
    if entries.windows(2).any(|pair| pair[1].sec <= pair[0].sec) {
      return Vec::new();
    }
    entries
  }

  pub(super) fn rekordbox_grid_as_fixed_snapshot_at_sec(
    deck_state: &DeckState,
    sec: f64,
  ) -> Option<BeatGridSnapshot> {
    let first = *deck_state.rekordbox_beat_grid_entries.first()?;
    let safe_sec = if sec.is_finite() { sec } else { first.sec };
    let mut entry = first;
    for candidate in &deck_state.rekordbox_beat_grid_entries {
      if candidate.sec > safe_sec {
        break;
      }
      entry = *candidate;
    }
    Some(BeatGridSnapshot {
      bpm: entry.bpm,
      beat_sec: 60.0 / entry.bpm,
      first_beat_sec: entry.sec,
      downbeat_beat_offset: (5 - entry.beat_number).rem_euclid(4) as f64,
    })
  }

  fn raw_rekordbox_beat_distance_at_sec(
    entries: &[RekordboxBeatGridEntrySnapshot],
    sec: f64,
  ) -> Option<f64> {
    let first = *entries.first()?;
    let last = *entries.last()?;
    if !sec.is_finite() {
      return None;
    }
    if sec <= first.sec {
      return Some((sec - first.sec) / (60.0 / first.bpm));
    }
    if sec >= last.sec {
      return Some((entries.len() as f64 - 1.0) + (sec - last.sec) / (60.0 / last.bpm));
    }
    for (index, pair) in entries.windows(2).enumerate() {
      let left = pair[0];
      let right = pair[1];
      if sec < left.sec || sec > right.sec {
        continue;
      }
      let span_sec = right.sec - left.sec;
      if span_sec <= HORIZONTAL_BROWSE_DYNAMIC_GRID_EPSILON_SEC {
        return Some(index as f64);
      }
      return Some(index as f64 + (sec - left.sec) / span_sec);
    }
    None
  }

  pub(super) fn rekordbox_beat_distance_at_sec_with_multiplier(
    deck_state: &DeckState,
    sec: f64,
    multiplier: f64,
  ) -> Option<f64> {
    let normalized_multiplier = Self::normalized_bpm_multiplier(multiplier);
    Self::raw_rekordbox_beat_distance_at_sec(&deck_state.rekordbox_beat_grid_entries, sec)
      .map(|distance| distance * normalized_multiplier)
  }

  pub(super) fn rekordbox_sec_at_beat_distance_with_multiplier(
    deck_state: &DeckState,
    beat_distance: f64,
    multiplier: f64,
  ) -> Option<f64> {
    if !beat_distance.is_finite() {
      return None;
    }
    let entries = &deck_state.rekordbox_beat_grid_entries;
    let first = *entries.first()?;
    let last = *entries.last()?;
    let raw_distance = beat_distance / Self::normalized_bpm_multiplier(multiplier);
    if raw_distance <= 0.0 {
      return Some(first.sec + raw_distance * (60.0 / first.bpm));
    }
    let final_ordinal = entries.len() as f64 - 1.0;
    if raw_distance >= final_ordinal {
      return Some(last.sec + (raw_distance - final_ordinal) * (60.0 / last.bpm));
    }
    let left_index = raw_distance.floor() as usize;
    let right_index = left_index + 1;
    let left = entries.get(left_index)?;
    let right = entries.get(right_index)?;
    Some(left.sec + (right.sec - left.sec) * (raw_distance - left_index as f64))
  }

  pub(super) fn dynamic_grid_clip_at_sec(
    deck_state: &DeckState,
    sec: f64,
  ) -> Option<DynamicBeatGridClipSnapshot> {
    if deck_state.dynamic_beat_grid.is_empty() {
      return None;
    }
    let safe_sec = if sec.is_finite() { sec.max(0.0) } else { 0.0 };
    let clips = &deck_state.dynamic_beat_grid;
    let index = clips
      .partition_point(|c| c.start_sec <= safe_sec + HORIZONTAL_BROWSE_DYNAMIC_GRID_EPSILON_SEC);
    let answer = clips[index.saturating_sub(1)];
    if safe_sec <= answer.end_sec + HORIZONTAL_BROWSE_DYNAMIC_GRID_EPSILON_SEC {
      Some(answer)
    } else {
      None
    }
  }

  fn dynamic_grid_first_line_sec(clip: DynamicBeatGridClipSnapshot) -> f64 {
    clip.anchor_sec + clip.first_beat_index as f64 * clip.beat_sec
  }

  pub(super) fn dynamic_grid_as_fixed_snapshot(
    clip: DynamicBeatGridClipSnapshot,
  ) -> BeatGridSnapshot {
    BeatGridSnapshot {
      bpm: clip.bpm,
      beat_sec: clip.beat_sec,
      first_beat_sec: Self::dynamic_grid_first_line_sec(clip),
      downbeat_beat_offset: clip.downbeat_beat_offset,
    }
  }

  // Short correction spans locate beats accurately but can cause rate spikes.
  // Only the sync rate uses this average. Seeking and phase use the exact grid.
  pub(super) fn dynamic_sync_bpm_at_sec(state: &DeckState, sec: f64) -> Option<f64> {
    let clip = Self::dynamic_grid_clip_at_sec(state, sec)?;
    let clips = &state.dynamic_beat_grid;
    let last = clips.last()?;
    let end = last.first_beat_ordinal + last.line_count - 1;
    if clip.line_count >= 8 || end < 8 {
      return Some(clip.bpm);
    }
    let beat = Self::dynamic_beat_distance_at_sec_with_multiplier(state, sec, 1.0)?;
    let start = ((beat.ceil() as i64) - 4).clamp(0, end - 8);
    let left = Self::dynamic_grid_line_sec(clips, start)?;
    let right = Self::dynamic_grid_line_sec(clips, start + 8)?;
    (right > left).then_some(480.0 / (right - left))
  }

  pub(super) fn smooth_dynamic_sync_playback_rate(
    &mut self,
    deck: DeckId,
    output_sample_rate: f64,
  ) {
    let Some(leader) = self.leader else {
      return;
    };
    if deck == leader || self.top.tempo_nudge_active || self.bottom.tempo_nudge_active {
      return;
    }
    let deck_index = Self::deck_index(deck);
    if !self.sync_enabled[deck_index] || self.sync_lock[deck_index] == "off" {
      return;
    }
    if self.deck(deck).dynamic_beat_grid.is_empty()
      && self.deck(leader).dynamic_beat_grid.is_empty()
    {
      return;
    }

    let now_ms = self.last_now_ms;
    let leader_sec = Self::estimate_current_sec(self.deck(leader), now_ms);
    let target_sec = Self::estimate_current_sec(self.deck(deck), now_ms);
    let Some(leader_bpm) = self.sync_base_bpm_at_sec(leader, leader_sec) else {
      return;
    };
    let leader_effective_bpm =
      leader_bpm * Self::normalize_playback_rate(self.deck(leader).playback_rate);
    if !leader_effective_bpm.is_finite() || leader_effective_bpm <= 0.0 {
      return;
    }
    let Some(target_bpm) = self.sync_base_bpm_at_sec(deck, target_sec) else {
      return;
    };
    // Preserve the chosen half/double relationship during tempo control. Only
    // a change of grid BPM during playback requires a new multiplier here.
    let bpms = match leader {
      DeckId::Top => (leader_bpm, target_bpm),
      DeckId::Bottom => (target_bpm, leader_bpm),
    };
    if self.synced_grid_bpms != Some(bpms) {
      self.update_multipliers();
    }
    let multiplier = self.bpm_multiplier[deck_index];
    let adjusted_target_bpm = target_bpm
      * if multiplier.is_finite() && multiplier > 0.0 {
        multiplier
      } else {
        1.0
      };
    if !adjusted_target_bpm.is_finite() || adjusted_target_bpm <= 0.0 {
      return;
    }
    let desired_rate = (leader_effective_bpm / adjusted_target_bpm).clamp(0.25, 4.0);
    let current_rate = Self::normalize_playback_rate(self.deck(deck).playback_rate);
    let diff = desired_rate - current_rate;
    if diff.abs() <= 0.000001 {
      return;
    }
    let smoothing_sec = 0.08;
    let alpha = (1.0 / (output_sample_rate.max(1.0) * smoothing_sec)).clamp(0.0, 1.0);
    let next_rate = if diff.abs() <= 0.00001 {
      desired_rate
    } else {
      current_rate + diff * alpha
    };
    self.deck_mut(deck).playback_rate = Self::normalize_playback_rate(next_rate);
  }

  pub(super) fn normalized_bpm_multiplier(value: f64) -> f64 {
    if value.is_finite() && value > 0.0 {
      value
    } else {
      1.0
    }
  }

  // Locate the two surrounding beats on the unscaled timeline. A clip can
  // have zero lines. Its ordinal is then shared by the next nonempty clip.
  fn dynamic_grid_line_sec(clips: &[DynamicBeatGridClipSnapshot], ordinal: i64) -> Option<f64> {
    let index = clips.partition_point(|c| c.first_beat_ordinal + c.line_count <= ordinal);
    let clip = clips.get(index)?;
    let offset = ordinal - clip.first_beat_ordinal;
    Some(clip.anchor_sec + (clip.first_beat_index + offset) as f64 * clip.beat_sec)
  }

  fn dynamic_grid_interval(
    clips: &[DynamicBeatGridClipSnapshot],
    ordinal: i64,
  ) -> Option<(f64, f64, f64)> {
    let last = clips.last()?;
    let end = last.first_beat_ordinal + last.line_count - 1;
    if end < 0 {
      return None;
    }
    let base = ordinal.clamp(0, end);
    let start_sec = Self::dynamic_grid_line_sec(clips, base)?;
    let period = if ordinal < 0 {
      clips.first()?.beat_sec
    } else if ordinal >= end {
      last.beat_sec
    } else {
      Self::dynamic_grid_line_sec(clips, base + 1)? - start_sec
    };
    (period.is_finite() && period > 0.0).then_some((base as f64, start_sec, period))
  }

  pub(super) fn dynamic_beat_distance_at_sec_with_multiplier(
    deck_state: &DeckState,
    sec: f64,
    multiplier: f64,
  ) -> Option<f64> {
    let clips = &deck_state.dynamic_beat_grid;
    let sec = if sec.is_finite() { sec } else { 0.0 };
    let index = clips
      .partition_point(|c| c.start_sec <= sec)
      .saturating_sub(1);
    let clip = clips.get(index)?;
    let local = ((sec - Self::dynamic_grid_first_line_sec(*clip)) / clip.beat_sec).floor() as i64;
    let ordinal = clip.first_beat_ordinal + local.clamp(-1, clip.line_count - 1);
    let (base, start, period) = Self::dynamic_grid_interval(clips, ordinal)?;
    // Scale the continuous beat position once. Restarting a half-time grid
    // at every tempo marker adds a phantom half beat after each odd span.
    Some((base + (sec - start) / period) * Self::normalized_bpm_multiplier(multiplier))
  }

  pub(super) fn dynamic_sec_at_beat_distance_with_multiplier(
    deck_state: &DeckState,
    beat_distance: f64,
    multiplier: f64,
  ) -> Option<f64> {
    let distance = beat_distance / Self::normalized_bpm_multiplier(multiplier);
    if !distance.is_finite() {
      return None;
    }
    let (base, start, period) =
      Self::dynamic_grid_interval(&deck_state.dynamic_beat_grid, distance.floor() as i64)?;
    Some(start + (distance - base) * period)
  }
}
