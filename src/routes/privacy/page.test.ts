import { expect, test, vi } from 'vitest';

import { load } from './+page';

vi.mock('#lib/deployment/links.js', () => ({ privacyUrl: () => 'https://acme.example/privacy' }));

test('the privacy page leads to the configured policy on another site', async () => {
  const event = {
    parent: () => Promise.resolve({}),
    route: { id: '/privacy' },
    url: new URL('https://sable.example/privacy'),
  } as unknown as Parameters<typeof load>[0];
  await expect(load(event)).rejects.toMatchObject({
    status: 307,
    location: 'https://acme.example/privacy',
  });
});
