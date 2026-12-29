// @vitest-environment happy-dom

import { fireEvent, render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import CallControlsHarness from './CallControlsHarness.test.svelte';

const button = (name: string) => screen.getByRole('button', { name });

test('keeps a muted mic legible and focusable while media is not ready', async () => {
  const onToggleMicrophone = vi.fn();
  render(CallControlsHarness, {
    props: {
      microphoneEnabled: false,
      cameraEnabled: false,
      screenShareEnabled: false,
      deafened: false,
      ready: false,
      canScreenShare: false,
      onToggleMicrophone,
      onToggleCamera: vi.fn(),
      onToggleScreenShare: vi.fn(),
      onToggleDeafen: vi.fn(),
      onHangUp: vi.fn(),
    },
  });

  const mic = button('Unmute microphone');
  expect(mic).toHaveClass('btn-danger');
  expect(mic).not.toHaveAttribute('disabled');
  expect(mic).toHaveAttribute('aria-disabled', 'true');
  await userEvent.click(mic);
  expect(onToggleMicrophone).not.toHaveBeenCalled();
});

test('holding the talk button by touch survives the long-press menu and ends on cancel', async () => {
  const onPushToTalk = vi.fn<(held: boolean, source: string) => void>();
  render(CallControlsHarness, {
    props: {
      microphoneEnabled: true,
      cameraEnabled: false,
      screenShareEnabled: false,
      deafened: false,
      ready: true,
      canScreenShare: false,
      pushToTalk: true,
      onPushToTalk,
      onToggleMicrophone: vi.fn(),
      onToggleCamera: vi.fn(),
      onToggleScreenShare: vi.fn(),
      onHangUp: vi.fn(),
    },
  });
  const talk = button('Hold to talk');

  await fireEvent.pointerDown(talk, { button: 0, pointerId: 1, pointerType: 'touch' });
  const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  talk.dispatchEvent(menu);
  expect(menu.defaultPrevented).toBe(true);
  await fireEvent.pointerCancel(talk, { pointerId: 1, pointerType: 'touch' });

  expect(onPushToTalk.mock.calls.map(([held]) => held)).toEqual([true, false]);
});
