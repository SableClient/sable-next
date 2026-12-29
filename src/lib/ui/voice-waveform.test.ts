import { describe, expect, it } from 'vitest';

import { downsampleWaveform } from './voice-waveform';

describe('downsampleWaveform', () => {
  it('returns all zeros for an empty input', () => {
    const result = downsampleWaveform([], 8);
    expect(result).toEqual(Array.from({ length: 8 }, () => 0));
  });

  it('normalises so the loudest bucket is 1', () => {
    const result = downsampleWaveform([0, 0.5, 1, 0.5, 0], 5);
    expect(Math.max(...result)).toBeCloseTo(1);
  });

  it('averages samples within a bucket rather than picking one', () => {
    const result = downsampleWaveform([0, 1], 1);
    expect(result).toEqual([1]);
  });
});
