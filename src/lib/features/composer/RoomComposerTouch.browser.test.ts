import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { createCoreStub } from '#lib/core/__mocks__/context.js';
import { setPreference } from '#lib/settings/preferences.svelte.js';

import Harness from './RoomComposerHarness.test.svelte';

const platform = vi.hoisted(() => ({ android: false }));
vi.mock('#lib/platform/os.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/platform/os.js')>()),
  isAndroid: () => platform.android,
}));

afterEach(() => {
  platform.android = false;
  document.documentElement.style.removeProperty('--keyboard-height');
  delete document.documentElement.dataset.tauriOs;
  document.body.removeAttribute('style');
  setPreference('composerForm', 'tall');
  setPreference('richTextComposer', true);
});

async function mountComposer(roomId = '!touch:example.org') {
  const core = createCoreStub({
    commands: {
      roomMembers: () => Promise.resolve([]),
      fetchMedia: () => Promise.resolve(new Uint8Array()),
    },
    rpc: {
      messages: {
        mediaConfig: () => Promise.resolve({ upload_size: 100 * 1024 * 1024 }),
        frequentReactions: () => Promise.resolve([]),
        rememberEmoji: () => Promise.resolve(null),
        recentStickers: () => Promise.resolve([]),
        rememberSticker: () => Promise.resolve(null),
      },
      room_state: { botCommands: () => Promise.resolve([]) },
      personas: { list: () => Promise.resolve({ personas: [], selections: [] }) },
      packs: { subscribe: () => Promise.resolve({ subscription: 1, packs: [], state: 'loaded' }) },
      timeline: { unsubscribe: () => Promise.resolve(null) },
    },
  }) as unknown as CoreClient;
  return render(Harness, {
    core,
    rooms: [],
    composer: {
      roomId,
      onSend: () => Promise.resolve(),
      onSendAttachment: () => Promise.resolve(),
      onTyping: () => Promise.resolve(),
    },
  });
}

let autocompleteRooms = 0;

async function openAutocomplete() {
  autocompleteRooms += 1;
  const screen = await mountComposer(`!autocomplete${String(autocompleteRooms)}:example.org`);
  const composer = screen.getByRole('combobox');
  await userEvent.click(composer);
  await userEvent.keyboard(':smi');
  await expect.element(screen.getByRole('option').first()).toBeVisible();
  const panel = document.querySelector<HTMLElement>('.autocomplete');
  if (!panel) throw new Error('the autocomplete is not rendered');
  return { screen, composer, panel };
}

test('picking an emote suggestion keeps the editor focused', async () => {
  await page.viewport(390, 844);
  document.documentElement.style.setProperty('--keyboard-height', '300px');
  Object.assign(document.body.style, {
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'flex-end',
    minHeight: '100vh',
  });
  const { screen, composer } = await openAutocomplete();
  const editor = document.querySelector<HTMLElement>('.ProseMirror');
  if (!editor) throw new Error('the editor is not rendered');
  let blurred = false;
  editor.addEventListener('blur', () => {
    blurred = true;
  });

  await userEvent.click(screen.getByRole('option').first());

  await expect.poll(() => editor.textContent).not.toContain(':smi');
  await expect.element(composer).toHaveFocus();
  expect(blurred).toBe(false);
});
