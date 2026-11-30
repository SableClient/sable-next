// @vitest-environment happy-dom

import { expect, test, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));

import { subscribeSharedContent } from './share-target';

test('a share staged while the app is running is announced to the page', async () => {
  const onShare = vi.fn();
  const stop = await subscribeSharedContent(onShare);

  window.dispatchEvent(new Event('sable:share-received'));
  expect(onShare).toHaveBeenCalledOnce();

  stop();
  window.dispatchEvent(new Event('sable:share-received'));
  expect(onShare).toHaveBeenCalledOnce();
});
