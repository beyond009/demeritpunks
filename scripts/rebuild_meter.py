"""Rebuild analyze_music.py --meter inputs from the Beat This! results already
stored in each score (beats and decoded bar starts), so the score can be
re-analysed without the model. Prints whether bars decode identically.

Example: python scripts/rebuild_meter.py --output work/meter
"""
import argparse
import json
from pathlib import Path

import numpy as np

from audio_tracks import catalog_tracks
from meter_score import decode_meter


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    for slug, audio in catalog_tracks().items():
        cues = json.loads(audio.with_suffix('.json').read_text())
        fps = 50
        probability = np.full(int(np.ceil(cues['duration'] * fps)) + 1, .03)
        for time in cues['downbeats']:
            probability[int(round(time * fps))] = .97
        decoded = decode_meter(cues['beats'], probability, fps)
        meter = cues['analysis']['meter']
        (args.output / f'{slug}.json').write_text(json.dumps({
            'model': meter['model'], 'checkpointSha256': meter.get('checkpointSha256'), 'fps': fps,
            'sourceSha256': cues['analysis']['sourceSha256'], 'duration': cues['duration'],
            'beats': cues['beats'], 'downbeatProbability': probability.round(3).tolist()}))
        print(f"{slug}: bars identical {decoded['barstarts'] == cues['downbeats']}")


if __name__ == '__main__':
    main()
