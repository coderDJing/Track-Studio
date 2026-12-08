use std::sync::Arc;

use super::*;

fn install_auto_gain_test_deck(
  engine: &mut HorizontalBrowseTransportEngine,
  deck: DeckId,
  file_path: &str,
  integrated_db: f64,
  peak_db: f64,
) {
  let target = engine.deck_mut(deck);
  target.file_path = Some(file_path.to_string());
  target.loaded_file_path = Some(file_path.to_string());
  target.fully_decoded_file_path = Some(file_path.to_string());
  target.duration_sec = 10.0;
  target.sample_rate = 4;
  target.channels = 1;
  target.pcm_start_sec = 0.0;
  target.pcm_data = Arc::new(vec![0.1; 40]);
  target.loudness_analysis = Some(LoudnessAnalysis {
    integrated_db,
    peak_db,
  });
  target.loudness_failed = false;
  target.auto_gain.enabled = true;
  target.auto_gain.current_linear = 1.0;
  target.auto_gain.target_linear = 1.0;
}

fn linear_to_db(value: f32) -> f64 {
  20.0 * (value as f64).max(1e-9).log10()
}

#[test]
fn loudness_analysis_reuses_shared_r128_measurement() {
  let sr = 48000_u32;
  let amplitude = 10f32.powf(-20.0 / 20.0);
  let mono: Vec<f32> = (0..sr as usize * 5)
    .map(|i| amplitude * (2.0 * std::f32::consts::PI * 1000.0 * i as f32 / sr as f32).sin())
    .collect();
  let stereo: Vec<f32> = mono.iter().flat_map(|value| [*value, *value]).collect();
  let analysis =
    horizontal_browse_transport_auto_gain::analyze_loudness(&stereo, sr, 2).unwrap();
  let shared = crate::mixtape_loudness::measure_pcm_loudness(&stereo, sr, 2).unwrap();
  assert!((analysis.integrated_db - f64::from(shared.integrated_lufs)).abs() < 1e-6);
  assert!((analysis.peak_db - f64::from(shared.peak_db)).abs() < 1e-6);
  assert!((analysis.integrated_db + 20.0).abs() < 0.25);
}

#[test]
fn auto_gain_matches_fixed_target_lufs_independently_on_both_decks() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  install_auto_gain_test_deck(&mut engine, DeckId::Top, "loud.wav", -7.0, -0.2);
  install_auto_gain_test_deck(&mut engine, DeckId::Bottom, "quiet.wav", -16.0, -3.0);

  engine.refresh_auto_gain();

  let top = engine.deck(DeckId::Top);
  let bottom = engine.deck(DeckId::Bottom);
  assert_eq!(top.auto_gain.status, "active");
  assert!((linear_to_db(top.auto_gain.target_linear) - (-3.0)).abs() < 0.0001);
  assert_eq!(bottom.auto_gain.status, "active");
  assert!((linear_to_db(bottom.auto_gain.target_linear) - 6.0).abs() < 0.0001);
}

#[test]
fn auto_gain_clamps_adjustment_to_plus_minus_12_db() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  install_auto_gain_test_deck(&mut engine, DeckId::Top, "very-quiet.wav", -30.0, -10.0);
  install_auto_gain_test_deck(&mut engine, DeckId::Bottom, "very-loud.wav", 5.0, 0.0);

  engine.refresh_auto_gain();

  assert!((linear_to_db(engine.deck(DeckId::Top).auto_gain.target_linear) - 12.0).abs() < 0.0001);
  assert!(
    (linear_to_db(engine.deck(DeckId::Bottom).auto_gain.target_linear) - (-12.0)).abs() < 0.0001
  );
}

#[test]
fn auto_gain_does_not_cut_quiet_track_with_high_peak() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  install_auto_gain_test_deck(&mut engine, DeckId::Top, "dynamic.wav", -11.0, 0.0);

  engine.refresh_auto_gain();

  let top = engine.deck(DeckId::Top);
  assert_eq!(top.auto_gain.status, "active");
  assert!((linear_to_db(top.auto_gain.target_linear) - 1.0).abs() < 0.0001);
}

#[test]
fn auto_gain_is_unaffected_by_leader_switches() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  install_auto_gain_test_deck(&mut engine, DeckId::Top, "top.wav", -8.0, 0.0);
  install_auto_gain_test_deck(&mut engine, DeckId::Bottom, "bottom.wav", -14.0, -0.5);

  engine.set_leader(Some(DeckId::Top));
  engine.refresh_auto_gain();
  let top_gain_initial = engine.deck(DeckId::Top).auto_gain.target_linear;
  let bottom_gain_initial = engine.deck(DeckId::Bottom).auto_gain.target_linear;
  assert!((linear_to_db(top_gain_initial) - (-2.0)).abs() < 0.0001);
  assert!((linear_to_db(bottom_gain_initial) - 4.0).abs() < 0.0001);

  for next_leader in [Some(DeckId::Bottom), Some(DeckId::Top), None] {
    engine.set_leader(next_leader);
    engine.refresh_auto_gain();
    assert_eq!(engine.deck(DeckId::Top).auto_gain.status, "active");
    assert_eq!(engine.deck(DeckId::Bottom).auto_gain.status, "active");
    assert!(
      (engine.deck(DeckId::Top).auto_gain.target_linear - top_gain_initial).abs() < 0.00001
    );
    assert!(
      (engine.deck(DeckId::Bottom).auto_gain.target_linear - bottom_gain_initial).abs() < 0.00001
    );
  }
}

#[test]
fn seed_deck_loudness_snaps_playing_deck_immediately_on_file_change() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  install_auto_gain_test_deck(&mut engine, DeckId::Top, "cached.wav", -10.0, -1.0);
  engine.deck_mut(DeckId::Top).playing = true;
  engine.reset_deck_auto_gain_for_file_change(DeckId::Top);
  engine.seed_deck_loudness(DeckId::Top, -14.0, -0.5, true);
  engine.refresh_auto_gain();

  let top = engine.deck(DeckId::Top);
  assert_eq!(top.auto_gain.status, "active");
  assert!((linear_to_db(top.auto_gain.target_linear) - 4.0).abs() < 0.0001);
  assert!((top.auto_gain.current_linear - top.auto_gain.target_linear).abs() < 0.00001);
}

#[test]
fn toggling_auto_gain_only_affects_target_deck() {
  let mut engine = HorizontalBrowseTransportEngine::default();
  install_auto_gain_test_deck(&mut engine, DeckId::Top, "top.wav", -8.0, 0.0);
  install_auto_gain_test_deck(&mut engine, DeckId::Bottom, "bottom.wav", -14.0, -1.0);
  engine.refresh_auto_gain();

  engine.set_auto_gain_enabled(DeckId::Top, false);

  assert_eq!(engine.deck(DeckId::Top).auto_gain.status, "off");
  assert!((engine.deck(DeckId::Top).auto_gain.target_linear - 1.0).abs() < 0.00001);
  assert_eq!(engine.deck(DeckId::Bottom).auto_gain.status, "active");
  assert!((linear_to_db(engine.deck(DeckId::Bottom).auto_gain.target_linear) - 4.0).abs() < 0.0001);
}
