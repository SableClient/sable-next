import { expect, test, vi } from 'vitest';

import type { CoreClient } from '#lib/core/client.svelte.js';

import { SenderDirectory } from './sender-directory.svelte.js';

function coreWithDirectory(searchUserDirectory: ReturnType<typeof vi.fn>): CoreClient {
  return {
    rpc: { account: { searchUserDirectory } },
    profile: vi.fn().mockReturnValue(null),
  } as unknown as CoreClient;
}

test('a name nobody has seen yet is looked up in the user directory', async () => {
  const searchUserDirectory = vi.fn().mockResolvedValue({
    limited: false,
    results: [{ user_id: '@bob:example.org', display_name: 'Bob', avatar_url: null }],
  });
  const senders = new SenderDirectory(coreWithDirectory(searchUserDirectory));

  expect(await senders.lookup('bob')).toBe(true);

  expect(searchUserDirectory).toHaveBeenCalledWith(expect.objectContaining({ term: 'bob' }));
  expect(senders.known()).toEqual([
    { userId: '@bob:example.org', displayName: 'Bob', avatarUrl: null },
  ]);
});

test('the same term is only looked up once, and a failure finds nobody', async () => {
  const searchUserDirectory = vi.fn().mockRejectedValue(new Error('offline'));
  const senders = new SenderDirectory(coreWithDirectory(searchUserDirectory));

  expect(await senders.lookup('bob')).toBe(false);
  expect(await senders.lookup('Bob ')).toBe(false);

  expect(searchUserDirectory).toHaveBeenCalledTimes(1);
  expect(senders.known()).toEqual([]);
});

test('a known profile takes over from the directory entry', async () => {
  const profile = vi.fn().mockReturnValue(null);
  const core = {
    rpc: {
      account: {
        searchUserDirectory: vi.fn().mockResolvedValue({
          limited: false,
          results: [{ user_id: '@bob:example.org', display_name: 'Bob', avatar_url: null }],
        }),
      },
    },
    profile,
  } as unknown as CoreClient;
  const senders = new SenderDirectory(core);
  await senders.lookup('bob');

  expect(senders.identity('@bob:example.org').displayName).toBe('Bob');
  profile.mockReturnValue({ display_name: 'Robert', avatar_url: 'mxc://pic' });
  expect(senders.identity('@bob:example.org')).toEqual({
    userId: '@bob:example.org',
    displayName: 'Robert',
    avatarUrl: 'mxc://pic',
  });
});
