// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));

import AudioPlayer from './AudioPlayer.svelte';

test('an audio file plays at the speed picked on its speed control', async () => {
  const { container } = render(AudioPlayer, {
    src: 'blob:song',
    label: 'song.mp3',
    filename: 'song.mp3',
  });
  const audio = container.querySelector('audio');

  await userEvent.click(screen.getByRole('button', { name: /timeline.voiceMessageSpeed/ }));

  expect(audio?.playbackRate).toBe(1.25);
});
