// @vitest-environment happy-dom
import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { boundServerIdentity, currentServerUser } from '#lib/notifications/room-names.js';

import type { ShareInbox } from './share-inbox.svelte.js';
import { trackSharedContent } from './shared-content.svelte.js';

vi.mock('#lib/notifications/room-names.js', () => ({
  boundServerIdentity: vi.fn(),
  currentServerUser: vi.fn(),
}));
vi.mock('./share-inbox.svelte.js', () => ({ watchSharedContent: () => () => {} }));

const accept = vi.fn();
const worker = new EventTarget();
let stop: () => void;

function share(serverUserId: string | null): void {
  worker.dispatchEvent(
    new MessageEvent('message', {
      data: { type: 'sable:share', serverUserId, text: 'hello', files: [] },
    })
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, 'serviceWorker', { value: worker, configurable: true });
  vi.mocked(boundServerIdentity).mockReturnValue('one');
  stop = $effect.root(() => {
    trackSharedContent({ accept } as unknown as ShareInbox);
  });
  flushSync();
});

afterEach(() => {
  stop();
  vi.unstubAllEnvs();
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

test('shared content is taken as is without a hosting server', () => {
  vi.stubEnv('VITE_SABLE_SERVER_URL', '');
  share(null);
  expect(accept).toHaveBeenCalledExactlyOnceWith('hello', []);
});

test('a hosting server only takes content shared by the user it still serves', async () => {
  vi.stubEnv('VITE_SABLE_SERVER_URL', 'https://sable.example.org');
  vi.mocked(currentServerUser).mockResolvedValueOnce('two').mockResolvedValueOnce('one');

  share(null);
  share('two');
  expect(currentServerUser).not.toHaveBeenCalled();

  share('one');
  await new Promise((done) => setTimeout(done));
  expect(accept).not.toHaveBeenCalled();

  share('one');
  await vi.waitFor(() => {
    expect(accept).toHaveBeenCalledExactlyOnceWith('hello', []);
  });
});
