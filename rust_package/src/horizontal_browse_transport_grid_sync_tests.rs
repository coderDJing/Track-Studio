use std::sync::Arc;

use super::*;

fn install_loaded_test_pcm(deck: &mut DeckState, seconds: usize) {
  deck.loaded_file_path = deck.file_path.clone();
  deck.sample_rate = 4;
  deck.channels = 1;
  deck.pcm_start_sec = 0.0;
  deck.pcm_data = Arc::new(vec![0.0; seconds.saturating_mul(4).max(1)]);
}

fn visual_grid_offset_sec(engine: &HorizontalBrowseTransportEngine, deck: DeckId) -> f64 {
  let grid = engine.original_beat_grid(deck).unwrap();
  HorizontalBrowseTransportEngine::nearest_grid_offset_sec(grid, engine.deck(deck).current_sec)
}

fn adjusted_grid_offset_sec(engine: &HorizontalBrowseTransportEngine, deck: DeckId) -> f64 {
  let grid = engine.beat_grid(deck).unwrap();
  HorizontalBrowseTransportEngine::nearest_grid_offset_sec(grid, engine.deck(deck).current_sec)
}

fn playback_scaled_grid_offset_sec(engine: &HorizontalBrowseTransportEngine, deck: DeckId) -> f64 {
  let rate =
    HorizontalBrowseTransportEngine::normalize_playback_rate(engine.deck(deck).playback_rate);
  adjusted_grid_offset_sec(engine, deck) / rate
}

fn sync_phase_beat(engine: &HorizontalBrowseTransportEngine, deck: DeckId) -> f64 {
  let current_sec =
    HorizontalBrowseTransportEngine::estimate_current_sec(engine.deck(deck), engine.last_now_ms);
  engine
    .sync_beat_distance_at_sec(deck, current_sec)
    .unwrap()
    .rem_euclid(1.0)
}

fn dynamic_grid(
  clips: Vec<(f64, f64, f64)>,
  duration_sec: f64,
) -> Vec<DynamicBeatGridClipSnapshot> {
  HorizontalBrowseTransportEngine::normalize_dynamic_beat_grid(
    Some(
      clips
        .into_iter()
        .map(
          |(start_sec, anchor_sec, bpm)| HorizontalBrowseTransportBeatGridClipInput {
            start_sec,
            anchor_sec,
            bpm,
            downbeat_beat_offset: 0.0,
          },
        )
        .collect(),
    ),
    duration_sec,
  )
}

#[test]
fn full_decode_extends_the_last_dynamic_grid_clip_through_the_fractional_tail() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  engine.top.file_path = Some("tail.wav".to_string());
  engine.top.duration_sec = 2.0;
  engine.top.time_basis_offset_ms = Some(25.0);
  engine.top.dynamic_beat_grid = dynamic_grid(vec![(0.0, 0.0, 110.0), (1.0, 1.0, 120.0)], 2.0);
  let pcm = prepare_decoded_audio(None, vec![0.1; 18], 4, 2, 0.0, true);
  assert!(engine.apply_prepared_decoded_audio(DeckId::Top, "tail.wav", 0, pcm, true));
  assert_eq!(engine.top.duration_sec, 2.275);
  assert_eq!(engine.original_beat_grid_at_sec(DeckId::Top, 2.2).unwrap().bpm, 120.0);
  assert_eq!(engine.top.dynamic_beat_grid[1].line_count, 3);
}

#[test]
fn dynamic_grid_rejects_an_invalid_downbeat_phase() {
  let grid = HorizontalBrowseTransportEngine::normalize_dynamic_beat_grid(
    Some(vec![
      HorizontalBrowseTransportBeatGridClipInput {
        start_sec: 0.0,
        anchor_sec: 0.0,
        bpm: 120.0,
        downbeat_beat_offset: 4.0,
      },
      HorizontalBrowseTransportBeatGridClipInput {
        start_sec: 5.0,
        anchor_sec: 5.0,
        bpm: 120.0,
        downbeat_beat_offset: 0.0,
      },
    ]),
    10.0,
  );

  assert!(grid.is_empty());
}

fn setup_full_sync_grid_shift_engine() -> HorizontalBrowseTransportEngine {
  let mut engine = HorizontalBrowseTransportEngine::default();
  engine.last_now_ms = 1000.0;
  {
    let top = engine.deck_mut(DeckId::Top);
    top.file_path = Some("leader.mp3".to_string());
    top.loaded_file_path = Some("leader.mp3".to_string());
    top.bpm = Some(128.0);
    top.first_beat_ms = Some(20.0);
    top.duration_sec = 120.0;
    top.current_sec = 10.25;
    top.last_observed_at_ms = 1000.0;
    top.playing = true;
    top.playback_rate = 1.0;
    install_loaded_test_pcm(top, 120);
  }
  {
    let bottom = engine.deck_mut(DeckId::Bottom);
    bottom.file_path = Some("follower.mp3".to_string());
    bottom.loaded_file_path = Some("follower.mp3".to_string());
    bottom.bpm = Some(128.0);
    bottom.first_beat_ms = Some(45.0);
    bottom.duration_sec = 120.0;
    bottom.current_sec = 4.0;
    bottom.last_observed_at_ms = 1000.0;
    bottom.playing = true;
    bottom.playback_rate = 1.0;
    install_loaded_test_pcm(bottom, 120);
  }
  engine.set_leader(Some(DeckId::Top));
  engine.beatsync(DeckId::Bottom);
  engine
}

#[test]
fn quantized_loop_just_ahead_does_not_skip_the_last_samples_before_the_beat() {
  for deck in [DeckId::Top, DeckId::Bottom] {
    for gap in [0.0011, 0.018, 0.21] {
      let mut engine = setup_full_sync_grid_shift_engine();
      let beat = 60.0 / 128.0;
      let top_start = 0.020 + beat * 22.0;
      let bottom_start = 0.045 + beat * 8.0;
      engine.top.current_sec = top_start - gap;
      engine.bottom.current_sec = bottom_start - gap;
      engine.top.master_tempo_enabled = false;
      engine.bottom.master_tempo_enabled = false;
      let start = if deck == DeckId::Top { top_start } else { bottom_start };
      engine.set_loop_from_range_command(deck, start, start + 2.0 * beat, false);
      for _ in 0..24 {
        engine.render_output_buffer(&mut [0.0_f32; 882], 2);
        let error = (engine.top.current_sec - top_start) - (engine.bottom.current_sec - bottom_start);
        assert!(error.abs() < 1e-9, "{deck:?}, gap={gap}, drift={error}");
      }
    }
  }
}

#[test]
fn interrupted_output_retains_master_and_positions_until_actual_playback_resumes() {
  let mut engine = setup_full_sync_grid_shift_engine();
  engine.top.master_tempo_enabled = false;
  engine.bottom.master_tempo_enabled = false;
  engine.render_output_buffer(&mut [0.0_f32; 882], 2);
  let before = engine.snapshot(1010.0);
  engine.set_output_interrupted(true);
  let suspended = engine.snapshot(2990.0);
  assert!(suspended.output_interrupted);
  assert!(suspended.top.playing && suspended.bottom.playing);
  assert!(!suspended.top.playing_audible && !suspended.bottom.playing_audible);
  assert_eq!(before.top.current_sec, suspended.top.current_sec);
  assert_eq!(before.bottom.current_sec, suspended.bottom.current_sec);
  engine.render_output_buffer(&mut [0.0_f32; 882], 2);
  let resumed = engine.snapshot(3000.0);
  assert!(!resumed.output_interrupted);
  assert!(resumed.top.playing_audible && resumed.bottom.playing_audible);
  assert_eq!(before.leader_deck, resumed.leader_deck);
  assert!((resumed.top.current_sec - before.top.current_sec - 0.01).abs() < 1e-9);
  assert!((resumed.bottom.current_sec - before.bottom.current_sec - 0.01).abs() < 1e-9);
}

#[test]
fn commands_between_audio_buffers_do_not_extrapolate_just_one_deck() {
  for sample_rate in [44100, 48000, 96000] {
    let mut engine = setup_full_sync_grid_shift_engine();
    engine.output_sample_rate = sample_rate;
    engine.top.master_tempo_enabled = false;
    engine.bottom.master_tempo_enabled = false;
    engine.bottom.bpm = Some(133.7);
    engine.set_sync_enabled(DeckId::Top, true);
    engine.beatsync(DeckId::Bottom);
    let mut buffer = vec![0.0_f32; (sample_rate / 100 * 2) as usize];
    for i in 0..100 {
      engine.render_output_buffer(&mut buffer, 2);
      let master = if i % 2 == 0 { DeckId::Bottom } else { DeckId::Top };
      let now = 1010.0 + i as f64 * 10.0;
      engine.observe_external_now_ms(now);
      engine.set_leader(Some(master));
      let after = engine.snapshot(now);
      for delta_ms in [0.5, 3.0, 9.9] {
        let pending = engine.snapshot(now + delta_ms);
        assert!((pending.top.current_sec - after.top.current_sec).abs() < 1e-9,
          "master={master:?}, top extrapolated before the next audio frame");
        assert!((pending.bottom.current_sec - after.bottom.current_sec).abs() < 1e-9,
          "master={master:?}, bottom extrapolated before the next audio frame");
      }
      engine.set_playback_rate(master, now + 3.0, 0.9 + (i % 6) as f64 * 0.03);
      engine.observe_external_now_ms(now + 6.0);
      engine.set_sync_enabled(master, true);
      let pending = engine.snapshot(now + 8.0);
      assert!((pending.top.current_sec - after.top.current_sec).abs() < 1e-9);
      assert!((pending.bottom.current_sec - after.bottom.current_sec).abs() < 1e-9);
    }
  }
}

#[test]
fn half_time_follower_can_take_master_and_hand_it_back_without_changing_speed() {
  let mut engine = setup_full_sync_grid_shift_engine();
  engine.bottom.bpm = Some(64.0);
  engine.set_sync_enabled(DeckId::Top, true);
  engine.beatsync(DeckId::Bottom);
  for master in [DeckId::Bottom, DeckId::Top] {
    engine.set_leader(Some(master));
    let snapshot = engine.snapshot(1000.0);
    assert_eq!(engine.leader, Some(master));
    assert_eq!(
      engine.bpm_multiplier[HorizontalBrowseTransportEngine::deck_index(master)],
      1.0
    );
    assert_eq!(snapshot.top.playback_rate, 1.0);
    assert_eq!(snapshot.bottom.playback_rate, 1.0);
    assert_eq!(snapshot.top.effective_bpm, snapshot.bottom.effective_bpm);
  }
}

#[test]
fn linked_tempo_survives_master_handover_loop_and_realign() {
  for bpm in [64.0, 128.0, 256.0] {
    for rate in [0.65, 1.5] {
      let mut engine = setup_full_sync_grid_shift_engine();
      engine.bottom.bpm = Some(bpm);
      engine.set_sync_enabled(DeckId::Top, true);
      engine.beatsync(DeckId::Bottom);
      engine.set_playback_rate(DeckId::Top, 1000.0, rate);
      for leader in [DeckId::Bottom, DeckId::Top] {
        engine.set_leader(Some(leader));
        let follower = leader.other();
        assert_eq!(
          engine.deck(follower).playback_rate,
          rate,
          "handover at {bpm} BPM"
        );
        engine.toggle_loop(leader, 1000.0);
        assert_eq!(
          engine.deck(follower).playback_rate,
          rate,
          "loop at {bpm} BPM"
        );
        engine.clear_loop(leader);
        engine.align_to_leader(follower, None, false);
        assert_eq!(
          engine.deck(follower).playback_rate,
          rate,
          "align at {bpm} BPM"
        );
      }
    }
  }
}

#[test]
fn dynamic_grid_nudge_moves_only_the_held_deck_until_release() {
  for deck in [DeckId::Top, DeckId::Bottom] {
    let mut engine = setup_full_sync_grid_shift_engine();
    engine.bottom.dynamic_beat_grid =
      dynamic_grid(vec![(0.0, 0.045, 128.0), (60.0, 60.0, 132.0)], 120.0);
    engine.top.master_tempo_enabled = false;
    engine.bottom.master_tempo_enabled = false;
    engine.set_tempo_nudge_playback_rate(deck, 1000.0, 1.04, true);
    engine.refresh();
    engine.render_output_buffer(&mut [0.0_f32; 2048], 2);
    assert!((engine.deck(deck).playback_rate - 1.04).abs() < 1e-8);
    assert!((engine.deck(deck.other()).playback_rate - 1.0).abs() < 1e-8);
    engine.set_tempo_nudge_playback_rate(deck, 1024.0, 1.0, false);
    engine.bottom.current_sec = 60.1;
    engine.render_output_buffer(&mut [0.0_f32; 2048], 2);
    assert!(engine.bottom.playback_rate < 1.0);
  }
}

#[test]
fn dynamic_grid_preserves_fractional_phase_through_odd_spans_and_empty_clips() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  let state = engine.deck_mut(DeckId::Top);
  state.duration_sec = 15.0;
  state.dynamic_beat_grid = dynamic_grid(
    vec![
      (0.0, 0.0, 120.0),
      (1.3, 1.5, 150.0),
      (2.6, 3.1, 150.0),
      (2.65, 2.7, 120.0),
    ],
    15.0,
  );
  type Engine = HorizontalBrowseTransportEngine;
  for scale in [0.5, 1.0, 2.0] {
    for (sec, ordinal) in [
      (-0.25, -0.5),
      (1.25, 2.5),
      (1.5, 3.0),
      (1.7, 3.5),
      (2.6, 5.75),
      (2.7, 6.0),
      (3.2, 7.0),
      (15.5, 31.6),
    ] {
      let distance =
        Engine::dynamic_beat_distance_at_sec_with_multiplier(state, sec, scale).unwrap();
      assert!((distance - ordinal * scale).abs() < 1e-8);
      let time =
        Engine::dynamic_sec_at_beat_distance_with_multiplier(state, distance, scale).unwrap();
      assert!((time - sec).abs() < 1e-8);
    }
  }
}

#[test]
fn short_tempo_correction_smooths_sync_but_preserves_beat_time() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  let state = engine.deck_mut(DeckId::Top);
  state.duration_sec = 15.0;
  state.dynamic_beat_grid = dynamic_grid(
    vec![(0.0, 0.0, 120.0), (4.9, 5.0, 150.0), (5.3, 5.4, 120.0)],
    15.0,
  );
  let bpm = engine.effective_bpm_for_deck_at_sec(DeckId::Top, 5.1);
  assert!((bpm - 480.0 / 3.9).abs() < 1e-8);
  let phase = engine.sync_beat_distance_at_sec(DeckId::Top, 5.1).unwrap();
  assert!((phase - 10.25).abs() < 1e-8);
}

#[test]
fn dynamic_loop_uses_continuous_ordinals_and_preserves_exact_cue_ranges() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  let deck = DeckId::Top;
  let state = engine.deck_mut(deck);
  state.file_path = Some("continuous.mp3".into());
  state.duration_sec = 30.0;
  state.dynamic_beat_grid = dynamic_grid(vec![(0.0, 0.0, 120.0), (1.25, 1.5, 150.0)], 30.0);
  state.loop_beat_value = 4.0;
  install_loaded_test_pcm(state, 30);
  assert!(engine.activate_loop_from_anchor(deck, 1.1));
  assert!((engine.deck(deck).loop_start_sec - 1.0).abs() < 1e-8);
  assert!((engine.deck(deck).loop_end_sec - 2.7).abs() < 1e-8);
  engine.deck_mut(deck).current_sec = 1.8;
  engine.step_loop_beats(deck, -1);
  assert!((engine.deck(deck).loop_end_sec - 1.9).abs() < 1e-8);
  assert!(engine.set_loop_from_range(deck, 1.1, 2.55, true));
  assert!((engine.deck(deck).loop_start_sec - 1.1).abs() < 1e-8);
  assert!((engine.deck(deck).loop_end_sec - 2.55).abs() < 1e-8);
}

#[test]
fn dynamic_grid_output_preserves_the_synced_multiplier_after_tempo_changes() {
  let mut engine = setup_full_sync_grid_shift_engine();
  engine.bottom.dynamic_beat_grid = dynamic_grid(
    vec![
      (0.0, 0.045, 128.0),
      (60.0, 60.0, 132.0),
      (90.0, 90.0, 264.0),
    ],
    120.0,
  );
  engine.bottom.master_tempo_enabled = false;
  engine.top.master_tempo_enabled = false;
  engine.beatsync(DeckId::Bottom);
  engine.set_playback_rate(DeckId::Top, 1000.0, 0.65);
  let index = HorizontalBrowseTransportEngine::deck_index(DeckId::Bottom);
  assert_eq!(engine.bpm_multiplier[index], 1.0);
  engine.render_output_buffer(&mut [0.0_f32; 512], 2);
  assert_eq!(engine.bpm_multiplier[index], 1.0);
  assert!((engine.bottom.playback_rate - 0.65).abs() < 1e-8);
  engine.bottom.current_sec = 60.1;
  engine.render_output_buffer(&mut [0.0_f32; 2], 2);
  assert_eq!(engine.bpm_multiplier[index], 1.0);
  assert!(engine.bottom.playback_rate < 0.65);
  engine.bottom.current_sec = 90.1;
  engine.render_output_buffer(&mut [0.0_f32; 2], 2);
  assert_eq!(engine.bpm_multiplier[index], 0.5);
}

#[test]
fn disabling_then_reenabling_sync_matches_the_new_master_tempo() {
  let mut engine = setup_full_sync_grid_shift_engine();
  engine.set_playback_rate(DeckId::Top, 1000.0, 0.65);
  engine.set_sync_enabled(DeckId::Bottom, false);
  engine.beatsync(DeckId::Bottom);
  assert_eq!(engine.bottom.playback_rate, 1.3);
  assert_eq!(engine.bpm_multiplier[1], 0.5);
}

#[test]
fn dynamic_sync_beat_distance_interpolates_across_clip_boundary() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  engine.last_now_ms = 1000.0;
  {
    let top = engine.deck_mut(DeckId::Top);
    top.file_path = Some("dynamic.mp3".to_string());
    top.loaded_file_path = Some("dynamic.mp3".to_string());
    top.bpm = Some(120.0);
    top.first_beat_ms = Some(0.0);
    top.duration_sec = 30.0;
    top.current_sec = 10.0;
    top.last_observed_at_ms = 1000.0;
    top.dynamic_beat_grid = dynamic_grid(vec![(0.0, 0.0, 120.0), (10.0, 10.1, 180.0)], 30.0);
    install_loaded_test_pcm(top, 30);
  }

  let before = engine.sync_beat_distance_at_sec(DeckId::Top, 9.8).unwrap();
  let boundary = engine.sync_beat_distance_at_sec(DeckId::Top, 10.0).unwrap();
  let after = engine.sync_beat_distance_at_sec(DeckId::Top, 10.1).unwrap();

  assert!((before - 19.5).abs() < 0.0001);
  assert!((boundary - 19.833_333_333).abs() < 0.0001);
  assert!((after - 20.0).abs() < 0.0001);
  assert!(before < boundary && boundary < after);
}

#[test]
fn align_to_leader_uses_dynamic_phase_solver_near_clip_boundary() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  engine.last_now_ms = 1000.0;
  {
    let top = engine.deck_mut(DeckId::Top);
    top.file_path = Some("leader.mp3".to_string());
    top.loaded_file_path = Some("leader.mp3".to_string());
    top.bpm = Some(120.0);
    top.first_beat_ms = Some(0.0);
    top.duration_sec = 30.0;
    top.current_sec = 5.125;
    top.last_observed_at_ms = 1000.0;
    top.playing = true;
    top.playback_rate = 1.0;
    install_loaded_test_pcm(top, 30);
  }
  {
    let bottom = engine.deck_mut(DeckId::Bottom);
    bottom.file_path = Some("dynamic-follower.mp3".to_string());
    bottom.loaded_file_path = Some("dynamic-follower.mp3".to_string());
    bottom.bpm = Some(120.0);
    bottom.first_beat_ms = Some(0.0);
    bottom.duration_sec = 30.0;
    bottom.current_sec = 10.0;
    bottom.last_observed_at_ms = 1000.0;
    bottom.playing = false;
    bottom.playback_rate = 1.0;
    bottom.dynamic_beat_grid = dynamic_grid(vec![(0.0, 0.0, 120.0), (10.0, 10.1, 120.0)], 30.0);
    install_loaded_test_pcm(bottom, 30);
  }

  engine.set_leader(Some(DeckId::Top));
  engine.align_to_leader(DeckId::Bottom, Some(10.0), false);

  let leader_phase = sync_phase_beat(&engine, DeckId::Top);
  let follower_phase = sync_phase_beat(&engine, DeckId::Bottom);
  assert!((leader_phase - follower_phase).abs() < 0.0001);
  assert!((engine.deck(DeckId::Bottom).current_sec - 10.225).abs() < 0.0001);
}

#[test]
fn refresh_sync_state_keeps_dynamic_master_phase_across_clip_boundary() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  engine.last_now_ms = 1000.0;
  {
    let top = engine.deck_mut(DeckId::Top);
    top.file_path = Some("dynamic-leader.mp3".to_string());
    top.loaded_file_path = Some("dynamic-leader.mp3".to_string());
    top.bpm = Some(120.0);
    top.first_beat_ms = Some(0.0);
    top.duration_sec = 30.0;
    top.current_sec = 10.2;
    top.last_observed_at_ms = 1000.0;
    top.playing = true;
    top.playback_rate = 1.0;
    top.dynamic_beat_grid = dynamic_grid(vec![(0.0, 0.0, 120.0), (10.0, 10.0, 180.0)], 30.0);
    install_loaded_test_pcm(top, 30);
  }
  {
    let bottom = engine.deck_mut(DeckId::Bottom);
    bottom.file_path = Some("fixed-follower.mp3".to_string());
    bottom.loaded_file_path = Some("fixed-follower.mp3".to_string());
    bottom.bpm = Some(180.0);
    bottom.first_beat_ms = Some(0.0);
    bottom.duration_sec = 30.0;
    bottom.current_sec = 4.0;
    bottom.last_observed_at_ms = 1000.0;
    bottom.playing = true;
    bottom.playback_rate = 1.0;
    install_loaded_test_pcm(bottom, 30);
  }

  engine.set_leader(Some(DeckId::Top));
  engine.set_sync_enabled(DeckId::Bottom, true);
  engine.set_sync_lock(DeckId::Bottom, "full");
  engine.refresh_sync_state(true);

  let leader_phase = sync_phase_beat(&engine, DeckId::Top);
  let follower_phase = sync_phase_beat(&engine, DeckId::Bottom);
  assert!((leader_phase - follower_phase).abs() < 0.0001);
  assert_eq!(
    engine.sync_lock[HorizontalBrowseTransportEngine::deck_index(DeckId::Bottom)],
    "full"
  );
}

#[test]
fn refresh_sync_state_reprime_master_tempo_after_phase_alignment() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  engine.last_now_ms = 1000.0;
  {
    let top = engine.deck_mut(DeckId::Top);
    top.file_path = Some("leader.mp3".to_string());
    top.loaded_file_path = Some("leader.mp3".to_string());
    top.bpm = Some(134.0);
    top.first_beat_ms = Some(25.0);
    top.duration_sec = 120.0;
    top.current_sec = 10.105;
    top.last_observed_at_ms = 1000.0;
    top.playing = true;
    top.playback_rate = 1.0;
    install_loaded_test_pcm(top, 120);
  }
  {
    let bottom = engine.deck_mut(DeckId::Bottom);
    bottom.file_path = Some("follower.mp3".to_string());
    bottom.loaded_file_path = Some("follower.mp3".to_string());
    bottom.bpm = Some(131.0);
    bottom.first_beat_ms = Some(56.0);
    bottom.duration_sec = 120.0;
    bottom.current_sec = 0.127;
    bottom.last_observed_at_ms = 1000.0;
    bottom.playing = true;
    bottom.playback_rate = 134.0 / 131.0;
    bottom.master_tempo_enabled = true;
    install_loaded_test_pcm(bottom, 120);
  }
  engine.leader = Some(DeckId::Top);
  engine.sync_enabled = [true, true];
  engine.sync_lock = ["full", "full"];

  engine.reset_and_prime_master_tempo_state(DeckId::Bottom);
  engine.refresh_sync_state(true);
  let aligned_sec = engine.deck(DeckId::Bottom).current_sec;
  assert!(aligned_sec - 0.127 > 0.005);

  let _ = engine.sample_deck(DeckId::Bottom);
  let after_sample_sec = engine.deck(DeckId::Bottom).current_sec;
  assert!(after_sample_sec >= aligned_sec);
  assert!(after_sample_sec - aligned_sec < 0.001);
}

#[test]
fn set_beat_grid_preserves_follower_full_sync_with_phase_compensation() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  engine.last_now_ms = 1000.0;
  {
    let top = engine.deck_mut(DeckId::Top);
    top.file_path = Some("leader.mp3".to_string());
    top.loaded_file_path = Some("leader.mp3".to_string());
    top.bpm = Some(128.0);
    top.first_beat_ms = Some(20.0);
    top.duration_sec = 120.0;
    top.current_sec = 10.25;
    top.last_observed_at_ms = 1000.0;
    top.playing = true;
    top.playback_rate = 1.0;
    install_loaded_test_pcm(top, 120);
  }
  {
    let bottom = engine.deck_mut(DeckId::Bottom);
    bottom.file_path = Some("follower.mp3".to_string());
    bottom.loaded_file_path = Some("follower.mp3".to_string());
    bottom.bpm = Some(128.0);
    bottom.first_beat_ms = Some(45.0);
    bottom.duration_sec = 120.0;
    bottom.current_sec = 4.0;
    bottom.last_observed_at_ms = 1000.0;
    bottom.playing = true;
    bottom.playback_rate = 1.0;
    install_loaded_test_pcm(bottom, 120);
  }

  engine.set_leader(Some(DeckId::Top));
  engine.beatsync(DeckId::Bottom);
  let previous_current_sec = engine.deck(DeckId::Bottom).current_sec;
  let previous_first_beat_ms = engine.deck(DeckId::Bottom).first_beat_ms.unwrap();

  engine.set_beat_grid(
    DeckId::Bottom,
    None,
    Some(previous_first_beat_ms + 5.0),
    None,
    None,
    None,
    None,
  );

  let snapshot = engine.snapshot(1000.0);
  let leader_offset = playback_scaled_grid_offset_sec(&engine, DeckId::Top);
  let follower_offset = playback_scaled_grid_offset_sec(&engine, DeckId::Bottom);
  assert!(snapshot.bottom.sync_enabled);
  assert_eq!(snapshot.bottom.sync_lock, "full");
  assert!((leader_offset - follower_offset).abs() < 0.0001);
  assert!((engine.deck(DeckId::Bottom).current_sec - previous_current_sec - 0.005).abs() < 0.0001);
}

#[test]
fn set_beat_grid_preserves_leader_full_sync_with_phase_compensation() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  engine.last_now_ms = 1000.0;
  {
    let top = engine.deck_mut(DeckId::Top);
    top.file_path = Some("leader.mp3".to_string());
    top.loaded_file_path = Some("leader.mp3".to_string());
    top.bpm = Some(128.0);
    top.first_beat_ms = Some(20.0);
    top.duration_sec = 120.0;
    top.current_sec = 10.25;
    top.last_observed_at_ms = 1000.0;
    top.playing = true;
    top.playback_rate = 1.0;
    install_loaded_test_pcm(top, 120);
  }
  {
    let bottom = engine.deck_mut(DeckId::Bottom);
    bottom.file_path = Some("follower.mp3".to_string());
    bottom.loaded_file_path = Some("follower.mp3".to_string());
    bottom.bpm = Some(128.0);
    bottom.first_beat_ms = Some(45.0);
    bottom.duration_sec = 120.0;
    bottom.current_sec = 4.0;
    bottom.last_observed_at_ms = 1000.0;
    bottom.playing = true;
    bottom.playback_rate = 1.0;
    install_loaded_test_pcm(bottom, 120);
  }

  engine.set_leader(Some(DeckId::Top));
  engine.beatsync(DeckId::Bottom);
  let previous_leader_current_sec = engine.deck(DeckId::Top).current_sec;
  let previous_follower_current_sec = engine.deck(DeckId::Bottom).current_sec;
  let previous_first_beat_ms = engine.deck(DeckId::Top).first_beat_ms.unwrap();

  engine.set_beat_grid(
    DeckId::Top,
    None,
    Some(previous_first_beat_ms + 20.0),
    None,
    None,
    None,
    None,
  );

  let snapshot = engine.snapshot(1000.0);
  let leader_offset = visual_grid_offset_sec(&engine, DeckId::Top);
  let follower_offset = visual_grid_offset_sec(&engine, DeckId::Bottom);
  assert!(snapshot.bottom.sync_enabled);
  assert_eq!(snapshot.bottom.sync_lock, "full");
  assert!((leader_offset - follower_offset).abs() < 0.0001);
  assert!(
    (engine.deck(DeckId::Top).current_sec - previous_leader_current_sec - 0.020).abs() < 0.0001
  );
  assert!((engine.deck(DeckId::Bottom).current_sec - previous_follower_current_sec).abs() < 0.0001);
}

#[test]
fn set_beat_grid_preserves_link_button_sync_with_phase_compensation() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  engine.last_now_ms = 1000.0;
  {
    let top = engine.deck_mut(DeckId::Top);
    top.file_path = Some("leader.mp3".to_string());
    top.loaded_file_path = Some("leader.mp3".to_string());
    top.bpm = Some(128.0);
    top.first_beat_ms = Some(20.0);
    top.duration_sec = 120.0;
    top.current_sec = 10.25;
    top.last_observed_at_ms = 1000.0;
    top.playing = true;
    top.playback_rate = 1.0;
    install_loaded_test_pcm(top, 120);
  }
  {
    let bottom = engine.deck_mut(DeckId::Bottom);
    bottom.file_path = Some("follower.mp3".to_string());
    bottom.loaded_file_path = Some("follower.mp3".to_string());
    bottom.bpm = Some(128.0);
    bottom.first_beat_ms = Some(45.0);
    bottom.duration_sec = 120.0;
    bottom.current_sec = 4.0;
    bottom.last_observed_at_ms = 1000.0;
    bottom.playing = true;
    bottom.playback_rate = 1.0;
    install_loaded_test_pcm(bottom, 120);
  }

  engine.set_leader(Some(DeckId::Top));
  engine.set_sync_enabled(DeckId::Top, true);
  engine.set_sync_enabled(DeckId::Bottom, true);
  engine.align_to_leader(DeckId::Bottom, Some(4.0), false);
  let previous_current_sec = engine.deck(DeckId::Bottom).current_sec;
  let previous_first_beat_ms = engine.deck(DeckId::Bottom).first_beat_ms.unwrap();

  engine.set_beat_grid(
    DeckId::Bottom,
    None,
    Some(previous_first_beat_ms + 5.0),
    None,
    None,
    None,
    None,
  );

  let snapshot = engine.snapshot(1000.0);
  let leader_offset = visual_grid_offset_sec(&engine, DeckId::Top);
  let follower_offset = visual_grid_offset_sec(&engine, DeckId::Bottom);
  assert!(snapshot.top.sync_enabled);
  assert!(snapshot.bottom.sync_enabled);
  assert_eq!(snapshot.bottom.sync_lock, "full");
  assert!((leader_offset - follower_offset).abs() < 0.0001);
  assert!((engine.deck(DeckId::Bottom).current_sec - previous_current_sec - 0.005).abs() < 0.0001);
}

#[test]
fn set_beat_grid_same_values_does_not_reapply_phase_compensation() {
  let mut engine = setup_full_sync_grid_shift_engine();
  let previous_current_sec = engine.deck(DeckId::Bottom).current_sec;
  let next_first_beat_ms = engine.deck(DeckId::Bottom).first_beat_ms.unwrap() + 5.0;

  engine.set_beat_grid(
    DeckId::Bottom,
    None,
    Some(next_first_beat_ms),
    None,
    None,
    None,
    None,
  );
  let shifted_current_sec = engine.deck(DeckId::Bottom).current_sec;
  engine.set_beat_grid(
    DeckId::Bottom,
    None,
    Some(next_first_beat_ms),
    None,
    None,
    None,
    None,
  );

  assert!((shifted_current_sec - previous_current_sec - 0.005).abs() < 0.0001);
  assert!((engine.deck(DeckId::Bottom).current_sec - shifted_current_sec).abs() < 0.0001);
}

#[test]
fn set_beat_grid_phase_compensation_resets_audio_owned_playhead() {
  let mut engine = setup_full_sync_grid_shift_engine();
  {
    let bottom = engine.deck_mut(DeckId::Bottom);
    bottom.master_tempo_enabled = true;
    bottom.playback_rate = 1.1;
  }
  let _ = engine.sample_deck(DeckId::Bottom);
  let next_first_beat_ms = engine.deck(DeckId::Bottom).first_beat_ms.unwrap() + 5.0;

  engine.set_beat_grid(
    DeckId::Bottom,
    None,
    Some(next_first_beat_ms),
    None,
    None,
    None,
    None,
  );
  let shifted_current_sec = engine.deck(DeckId::Bottom).current_sec;
  let _ = engine.sample_deck(DeckId::Bottom);

  let advanced_sec = engine.deck(DeckId::Bottom).current_sec - shifted_current_sec;
  assert!(advanced_sec >= 0.0);
  assert!(advanced_sec < 0.001);
}

#[test]
fn beatsync_near_track_start_keeps_nearest_valid_grid_line() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  engine.last_now_ms = 1000.0;
  {
    let top = engine.deck_mut(DeckId::Top);
    top.file_path = Some("leader.mp3".to_string());
    top.bpm = Some(135.0);
    top.first_beat_ms = Some(75.465);
    top.duration_sec = 60.0;
    top.current_sec = 4.85;
    top.last_observed_at_ms = 1000.0;
    top.playing = true;
    top.playback_rate = 1.0;
    install_loaded_test_pcm(top, 60);
  }
  {
    let bottom = engine.deck_mut(DeckId::Bottom);
    bottom.file_path = Some("follower.mp3".to_string());
    bottom.bpm = Some(142.0);
    bottom.first_beat_ms = Some(63.855);
    bottom.duration_sec = 60.0;
    bottom.current_sec = 0.063855;
    bottom.last_observed_at_ms = 1000.0;
    bottom.playing = false;
    bottom.playback_rate = 0.950704;
  }

  engine.set_leader(Some(DeckId::Top));
  engine.bpm_multiplier[HorizontalBrowseTransportEngine::deck_index(DeckId::Bottom)] = 1.0;
  engine.beatsync(DeckId::Bottom);

  let leader_offset = playback_scaled_grid_offset_sec(&engine, DeckId::Top);
  let follower_offset = playback_scaled_grid_offset_sec(&engine, DeckId::Bottom);

  assert!((leader_offset - follower_offset).abs() < 0.0001);
  assert!(engine.deck(DeckId::Bottom).current_sec >= 0.0);
  assert!(engine.deck(DeckId::Bottom).current_sec > 0.05);
}

#[test]
fn bpm_multiplier_picks_closest_half_double() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  {
    let top = engine.deck_mut(DeckId::Top);
    top.file_path = Some("a.mp3".to_string());
    top.bpm = Some(140.0);
    top.first_beat_ms = Some(0.0);
  }
  {
    let bottom = engine.deck_mut(DeckId::Bottom);
    bottom.file_path = Some("b.mp3".to_string());
    bottom.bpm = Some(70.0);
    bottom.first_beat_ms = Some(0.0);
  }
  engine.leader = Some(DeckId::Top);
  engine.update_multipliers();
  assert!(
    (engine.bpm_multiplier[HorizontalBrowseTransportEngine::deck_index(DeckId::Bottom)] - 2.0)
      .abs()
      < 0.0001
  );
}
