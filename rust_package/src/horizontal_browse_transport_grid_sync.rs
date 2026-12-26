use super::*;

impl HorizontalBrowseTransportEngine {
  pub(super) fn align_sync_play_start(&mut self, deck: DeckId, leader_at_press_sec: f64) {
    let index = Self::deck_index(deck);
    let leader = deck.other();
    if !leader_at_press_sec.is_finite()
      || !self.sync_enabled[index]
      || self.deck(deck).playing
      || self.deck(deck).loop_active
      || !self.deck(leader).playing
      || self.resolve_leader_candidate(deck) != Some(leader)
    {
      return;
    }
    self.set_sync_lock(deck, "full");
    self.refresh_sync_state(false);
    if self.leader != Some(leader) || self.sync_lock[index] != "full" {
      return;
    }

    let master = self.deck(leader);
    let master_sec = Self::estimate_current_sec(master, self.last_now_ms);
    let anchor_sec = self.deck(deck).current_sec;
    let (Some(press), Some(now), Some(anchor)) = (
      self.sync_beat_distance_at_sec(leader, leader_at_press_sec),
      self.sync_beat_distance_at_sec(leader, master_sec),
      self.sync_beat_distance_at_sec(deck, anchor_sec),
    ) else {
      return;
    };
    // Round once against the visible Master at button-down. Carry that whole-beat
    // offset to the audio callback's position, even across zero or a half-beat boundary.
    let mut offset = (anchor - press).round();
    if master.loop_active && master.loop_end_sec > master.loop_start_sec {
      // A wrap changes the Master's track position without a jump in output time.
      if let (Some(start), Some(end)) = (
        self.sync_beat_distance_at_sec(leader, master.loop_start_sec),
        self.sync_beat_distance_at_sec(leader, master.loop_end_sec),
      ) {
        let span = end - start;
        if span > 0.0 && master_sec < leader_at_press_sec && press - now > span * 0.5 {
          offset += span.round();
        }
      }
    }
    let Some(aligned_sec) = self.sync_sec_at_beat_distance(deck, now + offset, anchor_sec) else {
      return;
    };
    // Negative positions consume silence until the buffered first frame.
    if !aligned_sec.is_finite() || !self.has_loaded_segment_covering(deck, aligned_sec.max(0.0)) {
      return;
    }
    let target = self.deck_mut(deck);
    target.current_sec = aligned_sec;
    target.metronome_state.next_beat_index = None;
  }

  // A single clip is projected to its first visible beat. Keep the original anchor's
  // sign before normalization discards that clip, including on live grid edits.
  pub(super) fn grid_starts_before_zero(
    clips: Option<&[HorizontalBrowseTransportBeatGridClipInput]>,
  ) -> bool {
    clips.and_then(|clips| clips.first()).is_some_and(|clip| {
      clip.start_sec == 0.0 && clip.anchor_sec.is_finite() && clip.anchor_sec < 0.0
    })
  }

  pub(super) fn alignment_min_sec_for_anchor(
    &self,
    deck: DeckId,
    anchor_sec: f64,
    grid: BeatGridSnapshot,
  ) -> f64 {
    if !anchor_sec.is_finite() || !grid.beat_sec.is_finite() || grid.beat_sec <= 0.0 {
      return 0.0;
    }
    if anchor_sec < 0.0 {
      return anchor_sec - grid.beat_sec;
    }
    let target = self.deck(deck);
    if target.grid_starts_before_zero && !target.loop_active {
      // The nearest match can be up to half a beat into the silent lead-in.
      return -0.5 * grid.beat_sec;
    }
    0.0
  }

  fn grid_value_changed(current: Option<f64>, next: f64) -> bool {
    current
      .map(|value| (value - next).abs() > 0.000001)
      .unwrap_or(true)
  }

  fn set_grid_value(current: &mut Option<f64>, next: Option<f64>) -> bool {
    let Some(value) = next else {
      return false;
    };
    if !Self::grid_value_changed(*current, value) {
      return false;
    }
    *current = Some(value);
    true
  }

  pub(super) fn set_beat_grid(
    &mut self,
    deck: DeckId,
    bpm: Option<f64>,
    first_beat_ms: Option<f64>,
    downbeat_beat_offset: Option<f64>,
    beat_grid_clips: Option<Vec<HorizontalBrowseTransportBeatGridClipInput>>,
    rekordbox_beat_grid_entries: Option<Vec<HorizontalBrowseTransportRekordboxBeatGridEntryInput>>,
    time_basis_offset_ms: Option<f64>,
  ) {
    let sync_reference = self.resolve_grid_change_sync_reference(deck);
    let previous_current_sec = Self::estimate_current_sec(self.deck(deck), self.last_now_ms);
    let mut grid_changed = false;
    let audio_timeline_mapping_changed;
    let next_bpm = bpm.filter(|value| value.is_finite() && *value > 0.0);
    let next_first_beat_ms = first_beat_ms.filter(|value| value.is_finite() && *value >= 0.0);
    let next_downbeat_beat_offset = downbeat_beat_offset
      .filter(|value| value.is_finite())
      .and_then(Self::normalize_downbeat_beat_offset);
    let beat_grid_clips_supplied = beat_grid_clips.is_some();
    let starts_before_zero = Self::grid_starts_before_zero(beat_grid_clips.as_deref());
    let next_dynamic_beat_grid =
      Self::normalize_dynamic_beat_grid(beat_grid_clips, self.deck(deck).duration_sec);
    let next_rekordbox_beat_grid_entries =
      Self::normalize_rekordbox_beat_grid_entries(rekordbox_beat_grid_entries);
    let next_time_basis_offset_ms =
      time_basis_offset_ms.filter(|value| value.is_finite() && *value >= 0.0);
    {
      let target = self.deck_mut(deck);
      grid_changed |= Self::set_grid_value(&mut target.bpm, next_bpm);
      grid_changed |= Self::set_grid_value(&mut target.first_beat_ms, next_first_beat_ms);
      if beat_grid_clips_supplied || next_first_beat_ms.is_some() {
        grid_changed |= target.grid_starts_before_zero != starts_before_zero;
        target.grid_starts_before_zero = starts_before_zero;
      }
      grid_changed |=
        Self::set_grid_value(&mut target.downbeat_beat_offset, next_downbeat_beat_offset);
      if target.dynamic_beat_grid != next_dynamic_beat_grid {
        target.dynamic_beat_grid = next_dynamic_beat_grid;
        grid_changed = true;
      }
      if target.rekordbox_beat_grid_entries != next_rekordbox_beat_grid_entries {
        target.rekordbox_beat_grid_entries = next_rekordbox_beat_grid_entries;
        grid_changed = true;
      }
      audio_timeline_mapping_changed =
        Self::set_grid_value(&mut target.time_basis_offset_ms, next_time_basis_offset_ms);
      grid_changed |= audio_timeline_mapping_changed;
      if grid_changed {
        target.metronome_state.next_beat_index = None;
      }
    }
    if !grid_changed {
      return;
    }
    self.mark_state_changed();
    let kept_full_sync = sync_reference
      .map(|reference| self.apply_grid_change_sync_compensation(deck, reference))
      .unwrap_or(false);
    if !kept_full_sync {
      self.relax_sync_lock_after_grid_change(deck);
    }
    let next_current_sec = self.deck(deck).current_sec;
    let playback_position_changed = (next_current_sec - previous_current_sec).abs()
      > HORIZONTAL_BROWSE_LOOP_POSITION_EPSILON_SEC
      || audio_timeline_mapping_changed;
    if playback_position_changed {
      {
        let target = self.deck_mut(deck);
        target.scrub_preview.active = false;
        target.scrub_preview.rate = 0.0;
        horizontal_browse_transport_audio::reset_band_filter_state(target);
      }
      self.reset_and_prime_master_tempo_state(deck);
    }
    self.refresh_sync_state(false);
    self.sync_loop_range_for_deck(DeckId::Top);
    self.sync_loop_range_for_deck(DeckId::Bottom);
  }

  pub(super) fn resolve_grid_change_sync_reference(&self, updated_deck: DeckId) -> Option<DeckId> {
    let leader = self.leader?;
    let now_ms = self.last_now_ms;
    let updated_grid_ready = self.original_beat_grid(updated_deck).is_some();
    if !self.is_sync_ready(updated_deck, now_ms) || !updated_grid_ready {
      return None;
    }

    if updated_deck == leader {
      for candidate in [DeckId::Top, DeckId::Bottom] {
        let candidate_index = Self::deck_index(candidate);
        if candidate == updated_deck
          || !self.sync_enabled[candidate_index]
          || self.sync_lock[candidate_index] != "full"
          || !self.is_sync_ready(candidate, now_ms)
          || self.original_beat_grid(candidate).is_none()
        {
          continue;
        }
        return Some(candidate);
      }
      return None;
    }

    let updated_index = Self::deck_index(updated_deck);
    if !self.sync_enabled[updated_index]
      || self.sync_lock[updated_index] != "full"
      || !self.is_sync_ready(leader, now_ms)
      || self.original_beat_grid(leader).is_none()
    {
      return None;
    }
    Some(leader)
  }

  pub(super) fn apply_grid_change_sync_compensation(
    &mut self,
    updated_deck: DeckId,
    reference_deck: DeckId,
  ) -> bool {
    let now_ms = self.last_now_ms;
    if !self.is_sync_ready(updated_deck, now_ms) || !self.is_sync_ready(reference_deck, now_ms) {
      return false;
    }
    let Some(target_grid) = self.beat_grid(updated_deck) else {
      return false;
    };
    if self.original_beat_grid(reference_deck).is_none() {
      return false;
    }
    let reference_current_sec = Self::estimate_current_sec(self.deck(reference_deck), now_ms);
    let updated_current_sec = Self::estimate_current_sec(self.deck(updated_deck), now_ms);
    let duration_sec = self.deck(updated_deck).duration_sec;
    let max_sec = if duration_sec.is_finite() && duration_sec > 0.0 {
      duration_sec
    } else {
      updated_current_sec.max(0.0)
    };
    let Some(mut aligned_sec) = self.nearest_valid_sec_matching_sync_phase(
      updated_deck,
      updated_current_sec,
      reference_deck,
      reference_current_sec,
      self.alignment_min_sec_for_anchor(updated_deck, updated_current_sec, target_grid),
      max_sec,
    ) else {
      return false;
    };
    if duration_sec.is_finite() && duration_sec > 0.0 {
      aligned_sec = aligned_sec.min(duration_sec);
    }
    if !aligned_sec.is_finite() {
      return false;
    }

    let target = self.deck_mut(updated_deck);
    target.current_sec = aligned_sec;
    target.last_observed_at_ms = now_ms;
    target.metronome_state.next_beat_index = None;
    true
  }
}
