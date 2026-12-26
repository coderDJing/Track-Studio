use std::sync::Arc;

use super::*;

fn loaded_engine(master_tempo: bool, duration_sec: f64) -> HorizontalBrowseTransportEngine {
  let mut engine = HorizontalBrowseTransportEngine::default();
  engine.output_sample_rate = 44_100;
  let top = engine.deck_mut(DeckId::Top);
  top.file_path = Some("track-end.mp3".to_string());
  top.loaded_file_path = top.file_path.clone();
  top.fully_decoded_file_path = top.file_path.clone();
  top.duration_sec = duration_sec;
  top.last_observed_at_ms = -1.0;
  top.playing = true;
  top.playback_rate = 1.25;
  top.master_tempo_enabled = master_tempo;
  top.sample_rate = 44_100;
  top.channels = 1;
  top.pcm_data = Arc::new(vec![0.5; 44_100]);
  engine.reset_and_prime_master_tempo_state(DeckId::Top);
  engine
}

#[test]
fn track_end_stays_playing_and_silent_until_seek_for_both_audio_modes() {
  for master_tempo in [false, true] {
    // Cover both a metadata end inside PCM and PCM ending before metadata.
    for duration_sec in [0.75, 1.25] {
      let mut engine = loaded_engine(master_tempo, duration_sec);
      let end_sec = duration_sec.min(1.0);
      for _ in 0..88_200 {
        engine.sample_deck(DeckId::Top);
      }
      let snapshot = engine.snapshot(1000.0).top;
      assert!(snapshot.playing);
      assert!(snapshot.play_requested);
      assert!(!snapshot.playing_audible);
      assert!((snapshot.current_sec - end_sec).abs() < 0.0001);
      for _ in 0..100 {
        assert_eq!(engine.sample_deck(DeckId::Top).0, (0.0, 0.0));
      }
      assert_eq!(engine.deck(DeckId::Top).current_sec, end_sec);

      // Waveform drag pauses temporarily, then seeks and restores the captured play intent.
      engine.set_playing(DeckId::Top, 1000.0, false);
      engine.seek(DeckId::Top, 1000.0, 0.25);
      assert_eq!(engine.sample_deck(DeckId::Top).0, (0.0, 0.0));
      engine.set_playing(DeckId::Top, 1000.0, true);
      let mut heard_audio = false;
      for _ in 0..10_000 {
        let (sample, _) = engine.sample_deck(DeckId::Top);
        heard_audio |= sample.0.abs() > 0.01;
      }
      assert!(heard_audio);
      assert!(engine.snapshot(1000.0).top.playing_audible);
    }
  }
}

#[test]
fn explicit_pause_at_track_end_keeps_seek_paused() {
  let mut engine = loaded_engine(false, 1.0);
  engine.seek(DeckId::Top, 1000.0, 1.0);
  engine.sample_deck(DeckId::Top);
  assert!(engine.snapshot(1000.0).top.playing);
  engine.set_playing(DeckId::Top, 1000.0, false);
  engine.seek(DeckId::Top, 1000.0, 0.25);
  assert_eq!(engine.sample_deck(DeckId::Top).0, (0.0, 0.0));
  assert!(!engine.snapshot(1000.0).top.playing);
}

#[test]
fn loop_at_track_end_keeps_wrapping() {
  let mut engine = loaded_engine(false, 1.0);
  let top = engine.deck_mut(DeckId::Top);
  top.loop_active = true;
  top.loop_start_sec = 0.5;
  top.loop_end_sec = 1.0;
  top.current_sec = 0.9999;
  for _ in 0..100 {
    engine.sample_deck(DeckId::Top);
  }
  let snapshot = engine.snapshot(1000.0).top;
  assert!(snapshot.playing_audible);
  assert!(snapshot.current_sec >= 0.5 && snapshot.current_sec < 0.51);
}

// Feed separate channels so an active deck cannot mask a dropout on the other.
#[test]
fn opposite_deck_output_is_continuous_across_transport_changes() {
  for output_rate in [44_100, 48_000, 96_000] {
    for active in [DeckId::Top, DeckId::Bottom] {
      let mut engine = HorizontalBrowseTransportEngine::default();
      engine.output_sample_rate = output_rate;
      let changed = if active == DeckId::Top {
        DeckId::Bottom
      } else {
        DeckId::Top
      };
      for deck in [active, changed] {
        let target = engine.deck_mut(deck);
        target.file_path = Some(format!("{deck:?}.wav"));
        target.loaded_file_path = target.file_path.clone();
        target.fully_decoded_file_path = target.file_path.clone();
        target.duration_sec = if deck == active { 2.0 } else { 0.22 };
        target.playing = true;
        target.last_observed_at_ms = -1.0;
        target.sample_rate = 44_100;
        target.channels = 2;
        target.master_tempo_enabled = false;
        target.pcm_data = Arc::new(
          (0..88_200)
            .flat_map(|i| {
              let x = 0.2 * (i as f32 * 0.062).sin();
              if deck == DeckId::Top {
                [x, 0.0]
              } else {
                [0.0, x]
              }
            })
            .collect(),
        );
      }
      let mut last = 0.0_f32;
      let mut max_step = 0.0_f32;
      let mut heard_changed = false;
      let channel = usize::from(active == DeckId::Bottom);
      for block in 0..128 {
        let now = 1000.0 * block as f64 * 256.0 / output_rate as f64;
        match block {
          12 => {
            engine.set_playing(changed, now, false);
          }
          18 => {
            engine.seek(changed, now, 0.02);
          }
          24 => {
            engine.set_playing(changed, now, true);
          }
          36 => {
            engine.seek(changed, now, 0.18);
          }
          _ => {}
        }
        let mut buffer = [0.0_f32; 512];
        engine.render_output_buffer(&mut buffer, 2);
        let mut power = 0.0;
        for frame in buffer.chunks_exact(2) {
          assert!(frame.iter().all(|v| v.is_finite() && v.abs() <= 1.0));
          heard_changed |= frame[1 - channel].abs() > 0.005;
          let x = frame[channel];
          power += x * x;
          if block > 2 {
            max_step = max_step.max((x - last).abs());
          }
          last = x;
        }
        if block > 2 {
          assert!(
            power > 0.001,
            "silent at {output_rate} {active:?} block {block}"
          );
        }
      }
      assert!(heard_changed);
      assert!(
        max_step < 0.04,
        "discontinuity {max_step} at {output_rate} {active:?}"
      );
    }
  }
}
