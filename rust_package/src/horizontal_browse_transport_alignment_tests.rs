use super::*;

fn setup_start_alignment(leader_sec: f64, negative_anchor: bool) -> HorizontalBrowseTransportEngine {
  let mut engine = HorizontalBrowseTransportEngine::default();
  engine.last_now_ms = 1000.0;
  for deck in [DeckId::Top, DeckId::Bottom] {
    let target = engine.deck_mut(deck);
    target.file_path = Some(format!("{deck:?}.wav"));
    target.duration_sec = 15.0;
    target.bpm = Some(120.0);
    target.first_beat_ms = Some(0.0);
    target.current_sec = if deck == DeckId::Top { leader_sec } else { 0.0 };
    target.last_observed_at_ms = 1000.0;
    install_loaded_test_pcm(target, 15);
  }
  // Both anchors project to the same first visible line, but only one starts before zero.
  let offset = if negative_anchor { 3.0 } else { 0.0 };
  engine.set_beat_grid(
    DeckId::Bottom,
    Some(120.0),
    Some(300.0),
    Some(offset),
    Some(vec![HorizontalBrowseTransportBeatGridClipInput {
      start_sec: 0.0,
      anchor_sec: if negative_anchor { -0.2 } else { 0.3 },
      bpm: 120.0,
      downbeat_beat_offset: 0.0,
    }]),
    None,
    None,
  );
  engine.set_leader(Some(DeckId::Top));
  engine
}

#[test]
fn sync_and_link_choose_the_nearest_lead_in_beat_across_zero() {
  for linked in [false, true] {
    for anchor in [-0.001, 0.0, 0.001] {
      let mut engine = setup_start_alignment(10.0, true);
      engine.bottom.current_sec = anchor;
      if linked {
        engine.set_sync_enabled(DeckId::Top, true);
        engine.set_sync_enabled(DeckId::Bottom, true);
        engine.align_to_leader(DeckId::Bottom, Some(anchor), false);
      } else {
        engine.beatsync(DeckId::Bottom);
      }
      assert!((engine.bottom.current_sec + 0.2).abs() < 1e-9);
      engine.set_playing(DeckId::Bottom, 1000.0, true);
      assert!((engine.bottom.current_sec + 0.2).abs() < 1e-9);
      assert_eq!(engine.snapshot(1000.0).bottom.sync_lock, "full");
    }
  }
}

#[test]
fn play_uses_the_visible_master_beat_even_when_the_nearest_match_is_before_zero() {
  for (cue, pressed, rendered, expected) in [
    // The first line is at +30 ms. Master is still 90 ms away from the upcoming beat.
    (0.03, 9.91, 9.91, -0.06),
    (0.0, 9.91, 9.93, -0.04),
    (-0.47, 9.91, 9.93, -0.54),
    // Master crosses the midpoint during the request. The chosen beat must not change.
    (0.03, 10.24, 10.27, 0.30),
    (0.03, 10.26, 10.27, -0.20),
    // A delayed startup can even cross the next beat.
    (0.03, 9.94, 10.28, 0.31),
    (-0.47, 9.94, 10.28, -0.19),
  ] {
    let mut engine = setup_start_alignment(rendered, false);
    engine.top.playing = true;
    engine.top.output_clock_active = true;
    engine.bottom.current_sec = cue;
    engine.bottom.first_beat_ms = Some(30.0);
    engine.bottom.pending_full_decode_file_path = engine.bottom.file_path.clone();
    engine.set_sync_enabled(DeckId::Bottom, true);
    engine.align_sync_play_start(DeckId::Bottom, pressed);
    engine.set_playing(DeckId::Bottom, 1000.0, true);
    assert!(
      (engine.bottom.current_sec - expected).abs() < 1e-9,
      "cue {cue}, press {pressed}, rendered {rendered}, got {}",
      engine.bottom.current_sec
    );
    assert_eq!(engine.top.current_sec, rendered);
    assert_eq!(engine.sync_lock[1], "full");
    let snapshot = engine.snapshot(1000.0).bottom;
    assert!(snapshot.playing && snapshot.full_decoding && !snapshot.fully_decoded);
    assert_eq!(snapshot.playing_audible, expected >= 0.0);
  }
}

#[test]
fn sync_play_start_keeps_the_chosen_beat_across_a_master_loop_wrap() {
  let mut engine = setup_start_alignment(8.025, false);
  engine.top.playing = true;
  engine.top.loop_active = true;
  engine.top.loop_start_sec = 8.0;
  engine.top.loop_end_sec = 10.0;
  engine.bottom.current_sec = 0.3;
  engine.set_sync_enabled(DeckId::Bottom, true);
  engine.align_sync_play_start(DeckId::Bottom, 9.95);
  engine.set_playing(DeckId::Bottom, 1000.0, true);
  assert!((engine.bottom.current_sec - 0.325).abs() < 1e-9);
}

#[test]
fn sync_play_start_uses_the_followers_beat_length_and_respects_sync_off() {
  let mut engine = setup_start_alignment(10.28, false);
  engine.top.playing = true;
  engine.bottom.bpm = Some(125.0);
  engine.bottom.current_sec = 0.3;
  engine.align_sync_play_start(DeckId::Bottom, 10.22);
  assert_eq!(engine.bottom.current_sec, 0.3);
  engine.set_sync_enabled(DeckId::Bottom, true);
  engine.align_sync_play_start(DeckId::Bottom, 10.22);
  engine.set_playing(DeckId::Bottom, 1000.0, true);
  assert!((engine.bottom.playback_rate - 0.96).abs() < 1e-9);
  assert!((engine.bottom.current_sec - (0.3 + 0.28 * 0.96)).abs() < 1e-9);
}

#[test]
fn sync_start_tracks_frames_rendered_between_beatsync_and_play() {
  check_sync_start(false);
  if std::env::var_os("FRKB_R3_STRETCH_LIBRARY").is_some() {
    check_sync_start(true);
  }
}

fn check_sync_start(master_tempo: bool) {
  for anchor in [-0.1_f64, -0.01, 0.1] {
    let mut engine = setup_start_alignment(10.0, true);
    engine.output_sample_rate = 48_000;
    engine.top.bpm = Some(128.0);
    engine.top.current_sec = 20.0 * 60.0 / 128.0;
    engine.top.playback_rate = 130.01 / 128.0;
    engine.top.playing = true;
    engine.bottom.bpm = Some(129.0);
    engine.bottom.first_beat_ms = Some(anchor.rem_euclid(60.0 / 129.0) * 1000.0);
    for deck in [DeckId::Top, DeckId::Bottom] {
      let target = engine.deck_mut(deck);
      target.master_tempo_enabled = master_tempo;
      target.sample_rate = 48_000;
      target.pcm_data = Arc::new(vec![0.0; 15 * 48_000]);
    }
    engine.set_sync_enabled(DeckId::Top, true);
    engine.beatsync(DeckId::Bottom);
    assert!((engine.bottom.current_sec - anchor).abs() < 1e-9);

    // 35 ms elapsed between IPC calls, but Master only rendered 20 ms of audio.
    let mut buffer = [0.0_f32; 960 * 2];
    engine.render_output_buffer(&mut buffer, 2);
    let master_start = engine.top.current_sec;
    engine.set_playing(DeckId::Bottom, 1035.0, true);
    assert_eq!(engine.top.current_sec, master_start);
    assert_eq!(engine.sync_lock, ["full", "full"]);
    let expected = anchor + 0.020 * 130.01 / 129.0;
    assert!(
      (engine.bottom.current_sec - expected).abs() < 1e-9,
      "anchor {anchor}, expected {expected}, got {}",
      engine.bottom.current_sec
    );
    for _ in 0..10 {
      engine.render_output_buffer(&mut buffer, 2);
    }
    assert!(engine.bottom.current_sec > 0.0);
    let skew = playback_scaled_grid_offset_sec(&engine, DeckId::Top)
      - playback_scaled_grid_offset_sec(&engine, DeckId::Bottom);
    assert!(skew.abs() < 1.0 / 48_000.0, "phase error: {skew} s");
  }
}

#[test]
fn sync_does_not_advance_an_already_aligned_zero_by_one_beat() {
  for negative_anchor in [false, true] {
    for leader_sec in [0.2, 1.2, 10.2] {
      let mut engine = setup_start_alignment(leader_sec, negative_anchor);
      engine.beatsync(DeckId::Bottom);
      assert_eq!(engine.bottom.current_sec, 0.0);
      engine.align_to_leader(DeckId::Bottom, Some(0.0), false);
      assert_eq!(engine.bottom.current_sec, 0.0);
    }
  }
}

#[test]
fn sync_preserves_a_real_phase_difference_and_the_positive_grid_boundary() {
  for (negative_anchor, leader_sec, expected) in [
    (false, 10.0, 0.3),
    (true, 10.199, -0.001),
    (true, 10.201, 0.001),
  ] {
    let mut engine = setup_start_alignment(leader_sec, negative_anchor);
    engine.beatsync(DeckId::Bottom);
    assert!((engine.bottom.current_sec - expected).abs() < 1e-9);
  }
}

#[test]
fn align_to_leader_with_multiplier_aligns_rendered_grid() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  engine.last_now_ms = 1000.0;
  {
    let top = engine.deck_mut(DeckId::Top);
    top.file_path = Some("leader.mp3".to_string());
    top.loaded_file_path = Some("leader.mp3".to_string());
    top.bpm = Some(120.0);
    top.first_beat_ms = Some(0.0);
    top.duration_sec = 60.0;
    top.current_sec = 10.1;
    top.last_observed_at_ms = 1000.0;
    top.playing = true;
    top.playback_rate = 1.0;
    install_loaded_test_pcm(top, 60);
  }
  {
    let bottom = engine.deck_mut(DeckId::Bottom);
    bottom.file_path = Some("follower.mp3".to_string());
    bottom.loaded_file_path = Some("follower.mp3".to_string());
    bottom.bpm = Some(60.0);
    bottom.first_beat_ms = Some(0.0);
    bottom.duration_sec = 60.0;
    bottom.current_sec = -1.2;
    bottom.last_observed_at_ms = 1000.0;
    bottom.playing = false;
    bottom.playback_rate = 1.0;
    install_loaded_test_pcm(bottom, 60);
  }

  engine.set_leader(Some(DeckId::Top));
  engine.set_sync_enabled(DeckId::Top, true);
  engine.set_sync_enabled(DeckId::Bottom, true);
  engine.align_to_leader(DeckId::Bottom, Some(-1.2), false);

  let follower_grid = engine.beat_grid(DeckId::Bottom).unwrap();
  let leader_offset = adjusted_grid_offset_sec(&engine, DeckId::Top);
  let follower_offset = adjusted_grid_offset_sec(&engine, DeckId::Bottom);
  let nearest_delta_sec = (engine.deck(DeckId::Bottom).current_sec - (-1.2)).abs();

  assert!(
    (engine.bpm_multiplier[HorizontalBrowseTransportEngine::deck_index(DeckId::Bottom)] - 2.0)
      .abs()
      < 0.0001
  );
  assert!(engine.deck(DeckId::Bottom).current_sec < 0.0);
  assert!((leader_offset - follower_offset).abs() < 0.0001);
  assert!(nearest_delta_sec <= follower_grid.beat_sec * 0.5 + 0.0001);
}

#[test]
fn align_to_leader_skip_grid_snap_preserves_position_and_sets_rate() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  engine.last_now_ms = 1000.0;
  {
    let top = engine.deck_mut(DeckId::Top);
    top.file_path = Some("leader.mp3".to_string());
    top.loaded_file_path = Some("leader.mp3".to_string());
    top.bpm = Some(140.0);
    top.first_beat_ms = Some(20.0);
    top.downbeat_beat_offset = Some(0.0);
    top.duration_sec = 240.0;
    top.current_sec = 15.36;
    top.last_observed_at_ms = 1000.0;
    top.playing = true;
    top.playback_rate = 1.0;
    install_loaded_test_pcm(top, 240);
  }
  {
    let bottom = engine.deck_mut(DeckId::Bottom);
    bottom.file_path = Some("follower.mp3".to_string());
    bottom.loaded_file_path = Some("follower.mp3".to_string());
    bottom.bpm = Some(70.0);
    bottom.first_beat_ms = Some(110.0);
    bottom.downbeat_beat_offset = Some(0.0);
    bottom.duration_sec = 382.0;
    bottom.current_sec = 142.867;
    bottom.last_observed_at_ms = 1000.0;
    bottom.playing = false;
    bottom.playback_rate = 1.0;
    install_loaded_test_pcm(bottom, 382);
  }

  engine.set_leader(Some(DeckId::Top));
  let position_before = engine.deck(DeckId::Bottom).current_sec;
  engine.align_to_leader(DeckId::Bottom, Some(position_before), true);

  let snap = engine.snapshot(1000.0);
  assert!((engine.deck(DeckId::Bottom).current_sec - position_before).abs() < 0.0001);
  assert!(snap.bottom.sync_enabled, "sync should be enabled");
  assert!(
    (snap.bottom.playback_rate - 1.0).abs() < 0.001,
    "expected playback_rate ~1.0 (BPM already matched via multiplier), got {}",
    snap.bottom.playback_rate
  );
}
