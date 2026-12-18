// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { expect, test } from 'vitest';

import AudioTrack from './AudioTrack.svelte';

test('shows the track title, then artist and album', () => {
  render(AudioTrack, {
    metadata: {
      title: 'Moonwalker',
      artist: 'Jake Chudnow',
      album: 'The Moon',
      cover_art_blurhash: null,
    },
    fallbackTitle: 'Moonwalker.flac',
  });

  expect(screen.getByText('Moonwalker')).toBeInTheDocument();
  expect(screen.getByText('Jake Chudnow · The Moon')).toBeInTheDocument();
  expect(screen.queryByText('Moonwalker.flac')).not.toBeInTheDocument();
});

test('falls back to the file name when the track has no title', () => {
  render(AudioTrack, {
    metadata: { title: null, artist: 'Jake Chudnow', album: null, cover_art_blurhash: null },
    fallbackTitle: 'Moonwalker.flac',
  });

  expect(screen.getByText('Moonwalker.flac')).toBeInTheDocument();
  expect(screen.getByText('Jake Chudnow')).toBeInTheDocument();
});
