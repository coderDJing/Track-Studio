use super::*;

fn loop_engine() -> HorizontalBrowseTransportEngine {
  let mut engine = HorizontalBrowseTransportEngine::default();
  let top = engine.deck_mut(DeckId::Top);
  top.bpm = Some(120.0);
  top.first_beat_ms = Some(0.0);
  top.duration_sec = 20.0;
  engine
}

fn memory_loop_payload() -> HorizontalBrowseTransportDeckInput {
  HorizontalBrowseTransportDeckInput {
    file_path: Some("memory.wav".into()),
    title: None,
    bpm: Some(120.0),
    first_beat_ms: Some(0.0),
    downbeat_beat_offset: None,
    beat_grid_clips: None,
    rekordbox_beat_grid_entries: None,
    time_basis_offset_ms: None,
    duration_sec: 2.0,
    current_sec: 0.8,
    last_observed_at_ms: -1.0,
    playing: true,
    playback_rate: 1.0,
    master_tempo_enabled: false,
    pitch_semitones: None,
    audition_original_key: None,
    cached_integrated_lufs: None,
    cached_peak_db: None,
    active_loop_start_sec: Some(0.912),
    active_loop_end_sec: Some(0.919),
    active_loop_beats: Some(1.0 / 64.0),
  }
}

fn memory_loop_player(master_tempo: bool) -> HorizontalBrowseTransportEngine {
  let mut engine = loop_engine();
  engine.output_sample_rate = 44_100;
  let mut payload = memory_loop_payload();
  payload.master_tempo_enabled = master_tempo;
  engine.apply_external_deck_state(DeckId::Top, 0.0, payload);
  let top = &mut engine.top;
  top.loaded_file_path = top.file_path.clone();
  top.sample_rate = 44_100;
  top.channels = 1;
  top.pcm_data = std::sync::Arc::new(vec![0.5; 2 * 44_100]);
  engine
}

#[test]
fn active_memory_loop_enters_on_audio_crossing_wraps_and_respects_exit() {
  for master_tempo in [false, true] {
    let mut engine = memory_loop_player(master_tempo);
    let deck = DeckId::Top;
    for _ in 0..4410 {
      engine.sample_deck(deck);
    }
    assert!(!engine.top.loop_active);
    assert!((engine.top.current_sec - 0.9).abs() < 1e-9);
    for _ in 0..4410 {
      engine.sample_deck(deck);
    }
    assert!(engine.top.loop_from_memory && engine.top.loop_active);
    assert!((engine.top.current_sec - 0.916).abs() < 1e-8);
    assert_eq!(engine.top.loop_beat_value, 1.0 / 64.0);
    engine.clear_loop(deck);
    for _ in 0..4410 {
      engine.sample_deck(deck);
    }
    assert!(!engine.top.loop_active);
    assert!((engine.top.current_sec - 1.016).abs() < 1e-8);
    engine.seek(deck, 1.0, 0.91);
    for _ in 0..200 {
      engine.sample_deck(deck);
    }
    assert!(engine.top.loop_from_memory && engine.top.loop_active);
  }
}

#[test]
fn exit_exactly_on_wrapped_in_point_stays_out_until_another_pass() {
  let deck = DeckId::Top;
  let mut engine = memory_loop_player(false);
  engine.top.bpm = None;
  engine.seek(deck, 1.0, 0.912);
  engine.sample_deck(deck);
  assert!(engine.top.loop_from_memory);
  engine.top.current_sec = 0.912;
  engine.clear_loop(deck);
  for _ in 0..500 {
    engine.sample_deck(deck);
  }
  assert!(!engine.top.loop_active && engine.top.current_sec > 0.919);
  engine.seek(deck, 2.0, 0.912);
  engine.sample_deck(deck);
  assert!(engine.top.loop_from_memory);
  assert!(engine.set_loop_from_range(deck, 0.912, 0.919, true));
  assert!(!engine.top.loop_from_memory);
  assert_eq!(engine.top.loop_beat_value, 1.0 / 64.0);
}

#[test]
fn memory_loop_change_disarms_only_its_own_playback() {
  let deck = DeckId::Top;
  let mut engine = memory_loop_player(false);
  let mut payload = memory_loop_payload();
  payload.active_loop_start_sec = None;
  for _ in 0..6000 {
    engine.sample_deck(deck);
  }
  engine.apply_external_deck_state(deck, 1.0, payload);
  assert!(!engine.top.loop_active);
  engine.apply_external_deck_state(deck, 2.0, memory_loop_payload());
  engine.seek(deck, 3.0, 0.85);
  assert!(engine.set_loop_from_range(deck, 0.85, 1.35, true));
  for _ in 0..6000 {
    engine.sample_deck(deck);
  }
  assert_eq!(engine.top.loop_start_sec, 0.85);
  assert!(!engine.top.loop_from_memory);
  let mut payload = memory_loop_payload();
  payload.active_loop_end_sec = None;
  engine.apply_external_deck_state(deck, 4.0, payload);
  assert!(engine.top.loop_active);
  let mut replacement = memory_loop_payload();
  replacement.file_path = Some("other.wav".into());
  replacement.active_loop_end_sec = Some(0.7);
  engine.apply_external_deck_state(deck, 5.0, replacement);
  assert!(!engine.top.loop_active);
  assert!(engine.top.memory_loop.is_none());
}

#[test]
fn seeks_over_memory_loop_and_paused_frames_do_not_activate_it() {
  let mut engine = memory_loop_player(false);
  let deck = DeckId::Top;
  engine.seek(deck, 1.0, 0.914);
  engine.sample_deck(deck);
  assert!(!engine.top.loop_active);
  engine.top.playing = false;
  engine.seek(deck, 2.0, 0.912);
  engine.sample_deck(deck);
  assert!(!engine.top.loop_active);
  engine.top.playing = true;
  engine.top.bpm = None;
  engine.sample_deck(deck);
  assert!(engine.top.loop_active);
  assert_eq!(engine.top.loop_start_sec, 0.912);
}

#[test]
fn exact_loop_keeps_supplied_start_and_end_through_grid_refresh() {
  let mut engine = loop_engine();
  assert!(engine.set_loop_from_range(DeckId::Top, 1.23, 5.23, true));
  engine.top.first_beat_ms = Some(100.0);
  engine.top.bpm = Some(128.0);
  assert!(engine.sync_loop_range_for_deck(DeckId::Top));
  assert_eq!(engine.top.loop_start_sec, 1.23);
  assert_eq!(engine.top.loop_end_sec, 5.23);
}

#[test]
fn quantized_loop_keeps_existing_grid_alignment() {
  let mut engine = loop_engine();
  assert!(engine.set_loop_from_range(DeckId::Top, 1.23, 5.23, false));
  assert_eq!(engine.top.loop_start_sec, 1.0);
  assert_eq!(engine.top.loop_end_sec, 5.0);
  assert!(engine.top.loop_exact_beat_sec.is_none());
}

#[test]
fn solo_quantized_loop_plays_the_remainder_of_the_beat_before_wrapping() {
  let deck = DeckId::Top;
  let mut engine = loop_engine();
  engine.output_sample_rate = 44_100;
  let top = engine.deck_mut(deck);
  top.file_path = Some("solo.wav".to_string());
  top.loaded_file_path = top.file_path.clone();
  top.sample_rate = 44_100;
  top.channels = 1;
  top.pcm_data = std::sync::Arc::new(vec![0.5; 2 * 44_100]);
  top.master_tempo_enabled = false;
  top.current_sec = 0.9;
  top.last_observed_at_ms = -1.0;
  assert!(engine.set_loop_from_range(deck, 1.0, 1.5, false));
  assert!(!engine.top.loop_pending_entry);
  engine.deactivate_loop(deck);
  engine.top.playing = true;
  engine.set_loop_from_range_command(deck, 1.0, 1.5, false);
  for _ in 0..441 {
    engine.sample_deck(deck);
  }
  assert!((engine.top.current_sec - 0.91).abs() < 1e-8);
  assert!(engine.top.loop_pending_entry);
  for _ in 0..26_460 {
    engine.sample_deck(deck);
  }
  assert!((engine.top.current_sec - 1.01).abs() < 1e-8);
  assert!(!engine.top.loop_pending_entry);
  engine.seek(deck, 1000.0, 0.9);
  engine.set_loop_from_range_command(deck, 1.0, 1.5, false);
  assert!(engine.top.loop_pending_entry);
  engine.seek(deck, 1010.0, 0.5);
  assert!(!engine.top.loop_pending_entry);
  engine.sample_deck(deck);
  assert_eq!(engine.top.current_sec, 1.0);
}

#[test]
fn exact_loop_steps_preserve_start_and_beat_duration() {
  let mut engine = loop_engine();
  assert!(engine.set_loop_from_range(DeckId::Top, 1.23, 5.23, true));
  engine.step_loop_beats(DeckId::Top, -1);
  assert_eq!(engine.top.loop_start_sec, 1.23);
  assert_eq!(engine.top.loop_end_sec, 3.23);
  engine.step_loop_beats(DeckId::Top, 1);
  assert_eq!(engine.top.loop_start_sec, 1.23);
  assert_eq!(engine.top.loop_end_sec, 5.23);
}

#[test]
fn repeated_loops_preserve_phase_at_fractional_sample_boundaries() {
  let output_rate = 44_100;
  let frames = 12_345;
  let start = 1.23;
  let duration = 0.03125;
  for master_tempo in [false, true] {
    let mut engine = loop_engine();
    engine.output_sample_rate = output_rate;
    let deck = if master_tempo {
      DeckId::Bottom
    } else {
      DeckId::Top
    };
    let target = engine.deck_mut(deck);
    target.file_path = Some("loop.wav".to_string());
    target.loaded_file_path = target.file_path.clone();
    target.bpm = Some(120.0);
    target.duration_sec = 20.0;
    target.sample_rate = output_rate;
    target.channels = 1;
    target.pcm_data = std::sync::Arc::new(vec![0.5; 20 * output_rate as usize]);
    target.master_tempo_enabled = master_tempo;
    target.playback_rate = 1.07;
    target.playing = true;
    target.current_sec = start;
    target.last_observed_at_ms = -1.0;
    assert!(engine.set_loop_from_range(deck, start, start + duration, true));
    for _ in 0..frames {
      engine.sample_deck(deck);
    }
    let expected = start + (frames as f64 * 1.07 / output_rate as f64) % duration;
    let rendered = engine.deck_snapshot(deck, 1000.0).rendered_playback_sec;
    assert!((rendered - frames as f64 / output_rate as f64).abs() < 1e-9);
    let actual = engine.deck(deck).current_sec;
    assert!(
      (actual - expected).abs() < 1e-8,
      "master_tempo={master_tempo}: {actual} vs {expected}"
    );
  }
}

#[test]
fn exact_loop_wraps_audio_to_the_unquantized_start() {
  for master_tempo in [false, true] {
    let mut engine = loop_engine();
    let top = engine.deck_mut(DeckId::Top);
    top.file_path = Some("loop.wav".to_string());
    top.loaded_file_path = top.file_path.clone();
    top.fully_decoded_file_path = top.file_path.clone();
    top.sample_rate = 44_100;
    top.channels = 1;
    top.pcm_data = std::sync::Arc::new(vec![0.5; 20 * 44_100]);
    top.master_tempo_enabled = master_tempo;
    top.playing = true;
    top.last_observed_at_ms = -1.0;
    assert!(engine.set_loop_from_range(DeckId::Top, 1.23, 5.23, true));
    engine.top.current_sec = 5.23;
    engine.reset_and_prime_master_tempo_state(DeckId::Top);
    for _ in 0..100 {
      engine.sample_deck(DeckId::Top);
    }
    assert!(engine.top.current_sec >= 1.23 && engine.top.current_sec < 1.24);
  }
}

#[test]
fn loop_clamps_to_the_real_end_before_and_after_full_decode() {
  for exact in [true, false] {
    for decode_first in [true, false] {
      let mut engine = loop_engine();
      let deck = DeckId::Top;
      engine.top.file_path = Some("short.wav".to_string());
      engine.top.pending_full_decode_file_path = engine.top.file_path.clone();
      engine.top.full_decode_request_id = 1;
      if !decode_first {
        assert!(engine.set_loop_from_range(deck, 19.0, 20.0, exact));
      }
      let prepared = prepare_decoded_audio(None, vec![0.5; 78], 4, 1, 0.0, true);
      assert!(engine.apply_prepared_decoded_audio(deck, "short.wav", 1, prepared, true));
      if decode_first {
        assert!(engine.set_loop_from_range(deck, 19.0, 20.0, exact));
      }
      assert_eq!(engine.top.loop_end_sec, 19.5);
      engine.top.playing = true;
      engine.top.current_sec = 19.4999;
      engine.top.last_observed_at_ms = -1.0;
      for _ in 0..20 {
        engine.sample_deck(deck);
      }
      assert!(engine.top.current_sec >= 19.0 && engine.top.current_sec < 19.01);
      assert!(engine.snapshot(1000.0).top.playing_audible);
    }
  }
}

#[test]
fn exact_loop_clamps_at_track_end_and_rejects_invalid_ranges() {
  let mut engine = loop_engine();
  assert!(engine.set_loop_from_range(DeckId::Top, 19.23, 23.23, true));
  assert_eq!(engine.top.loop_start_sec, 19.23);
  assert_eq!(engine.top.loop_end_sec, 20.0);
  for (start, end) in [(f64::NAN, 5.0), (1.0, f64::INFINITY), (5.0, 1.0), (20.0, 24.0)] {
    assert!(!engine.set_loop_from_range(DeckId::Top, start, end, true));
    assert!(!engine.top.loop_active);
    assert!(engine.top.loop_exact_beat_sec.is_none());
  }
}

#[test]
fn exact_loop_does_not_snap_playback_phase_in_beatsync() {
  let mut engine = loop_engine();
  for deck in [DeckId::Top, DeckId::Bottom] {
    let target = engine.deck_mut(deck);
    target.file_path = Some(format!("{deck:?}.wav"));
    target.loaded_file_path = target.file_path.clone();
    target.bpm = Some(120.0);
    target.first_beat_ms = Some(0.0);
    target.duration_sec = 20.0;
    target.sample_rate = 44_100;
    target.channels = 1;
    target.pcm_data = std::sync::Arc::new(vec![0.5; 20 * 44_100]);
    target.playing = true;
    target.current_sec = 1.0;
    target.last_observed_at_ms = 0.0;
  }
  engine.leader = Some(DeckId::Top);
  engine.sync_enabled = [true, true];
  engine.sync_lock = ["full", "full"];
  engine.bottom.current_sec = 1.23;
  engine.set_loop_from_range_command(DeckId::Bottom, 1.23, 5.23, true);
  assert_eq!(engine.bottom.current_sec, 1.23);
  assert_eq!(engine.bottom.loop_start_sec, 1.23);
  engine.refresh();
  assert_eq!(engine.bottom.current_sec, 1.23);
}

#[test]
fn clearing_exact_loop_restores_quantized_activation() {
  let mut engine = loop_engine();
  assert!(engine.set_loop_from_range(DeckId::Top, 1.23, 5.23, true));
  engine.deactivate_loop(DeckId::Top);
  assert!(engine.top.loop_exact_beat_sec.is_none());
  assert!(engine.activate_loop_from_anchor(DeckId::Top, 1.23));
  assert_eq!(engine.top.loop_start_sec, 1.0);
  assert_eq!(engine.top.loop_end_sec, 5.0);
}
