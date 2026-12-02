"""Summarize a measure_song_kick_intensity.py event file on a supplied beat grid.

The grid JSON is an array of beat times in seconds, including the final end
boundary. Each beat is represented by its on-beat and halfway points. A hit
belongs to its nearest point (ties go to the earlier one). The outer cells
extend a quarter beat from the first and last points. This assigns slightly
early kicks to the following beat. For mix measurements, the intensity includes
other instruments sounding at the detected kick times.
"""

import argparse
import json
from pathlib import Path

import numpy as np


# Median positive low-band amplitude per recording, pooled across 32 calibration tracks.
LOW_DRUM_SCALE = 1.2726161777973175


def summarize_beats(boundaries, times, amplitudes):
    grid = np.asarray(boundaries, dtype=float)
    times = np.asarray(times, dtype=float)
    amplitudes = np.asarray(amplitudes, dtype=float)
    if grid.ndim != 1 or len(grid) < 2 or not np.isfinite(grid).all():
        raise ValueError('Expected at least two finite beat boundaries in seconds')
    periods = np.diff(grid)
    if np.any(periods <= 0):
        raise ValueError('Beat boundaries must be strictly increasing')
    if times.ndim != 1 or times.shape != amplitudes.shape:
        raise ValueError('Expected one low drum amplitude per kick')
    if not np.isfinite(times).all() or not np.isfinite(amplitudes).all():
        raise ValueError('Kick times and amplitudes must be finite')
    if np.any(times < 0) or np.any(amplitudes < 0):
        raise ValueError('Kick times and amplitudes must be nonnegative')

    slots = np.column_stack((grid[:-1], grid[:-1] + periods / 2)).ravel()
    included = (times >= slots[0] - periods[0] / 4) & (times <= slots[-1] + periods[-1] / 4)
    cells = np.searchsorted((slots[:-1] + slots[1:]) / 2, times[included], side='left')
    strongest = np.zeros(len(slots))
    np.maximum.at(strongest, cells, amplitudes[included])
    scores = (100 * (strongest / (LOW_DRUM_SCALE + strongest))).reshape(-1, 2).mean(axis=1)
    counts = np.bincount(cells // 2, minlength=len(periods))
    return [
        dict(timeSeconds=float(start), kickCount=int(count), kickIntensity=float(score))
        for start, count, score in zip(grid[:-1], counts, scores, strict=True)
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('events', type=Path, help='Output of measure_song_kick_intensity.py')
    parser.add_argument('beat_grid', type=Path, help='JSON beat boundaries, including the final end')
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    recording = json.loads(args.events.read_text(encoding='utf-8-sig'))
    if recording['lowBandHz'] != [20, 150] or recording['normalization'] != 'mixture RMS':
        parser.error('Expected 20-150 Hz amplitudes normalized to mixture RMS')
    hits = recording['hits']
    # Earlier event files always measured drum amplitude, even when the detector
    # used the mixture. Preserve the original meaning when reading saved results.
    amplitude_source = recording.get('amplitudeSource', 'drums')
    amplitude_fields = {'mixture': 'lowMixtureAmplitude', 'drums': 'lowDrumAmplitude'}
    if amplitude_source not in amplitude_fields:
        parser.error('Unknown amplitude source in event file')
    field = amplitude_fields[amplitude_source]
    grid = json.loads(args.beat_grid.read_text(encoding='utf-8-sig'))
    beats = summarize_beats(grid, [h['timeSeconds'] for h in hits],
                            [h[field] for h in hits])
    result = dict(lowBandHz=recording['lowBandHz'], normalization=recording['normalization'],
                  amplitudeSource=amplitude_source, lowDrumScale=LOW_DRUM_SCALE, beats=beats)
    if 'detectionSource' in recording:
        result['detectionSource'] = recording['detectionSource']
    args.output.write_text(json.dumps(result, allow_nan=False) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
