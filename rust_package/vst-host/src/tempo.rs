use serde::Deserialize;
use vst3_host::TransportPosition;

#[derive(Deserialize)]
pub struct Tempo {
  phase: f64,
  points: Vec<[f64; 2]>,
}

pub struct Clock {
  // Seconds, beats per minute, integrated quarter notes from the grid origin.
  anchors: Vec<[f64; 3]>,
}

impl Clock {
  pub fn new(tempo: &Tempo) -> Self {
    let mut anchors: Vec<[f64; 3]> = Vec::with_capacity(tempo.points.len());
    for &[time, bpm] in &tempo.points {
      let beats = if let Some(&[prev, rate, pos]) = anchors.last() {
        pos + (time - prev) * (rate + bpm) / 120.
      } else {
        0.
      };
      anchors.push([time, bpm, beats]);
    }
    let mut clock = Self { anchors };
    let origin = clock.at(tempo.phase).1;
    for anchor in &mut clock.anchors {
      anchor[2] -= origin;
    }
    clock
  }

  fn at(&self, time: f64) -> (f64, f64) {
    let i = self.anchors.partition_point(|p| p[0] <= time);
    let [start, rate, beats] = self.anchors[i.saturating_sub(1)];
    let elapsed = time - start;
    let current = if i > 0 && i < self.anchors.len() {
      let [end, next, _] = self.anchors[i];
      rate + (next - rate) * elapsed / (end - start)
    } else {
      rate
    };
    (current, beats + elapsed * (rate + current) / 120.)
  }

  pub fn transport(&self, time: f64, rate: f64) -> (f64, TransportPosition) {
    let (bpm, quarter_notes) = self.at(time);
    (
      bpm,
      TransportPosition {
        samples: (time * rate).round() as i64,
        quarter_notes,
      },
    )
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn tempo_ramps_and_seeks_use_project_beats() {
    let c = Clock::new(&Tempo {
      phase: 1.,
      points: vec![[0., 120.], [2., 180.], [3., 180.]],
    });
    assert_eq!(c.at(1.), (150., 0.));
    assert_eq!(c.at(2.), (180., 2.75));
    assert_eq!(c.at(4.), (180., 8.75));
    assert_eq!(c.at(-1.), (120., -4.25));
    assert_eq!(c.transport(1.5, 48000.).1.samples, 72000);
  }
}
