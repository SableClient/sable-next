import { expect, test, vi } from 'vitest';

import { addServer, isServerName, readAddedServers } from './explore-servers';

function fakeCommands(content: unknown) {
  return {
    data: vi.fn(() => Promise.resolve(content)),
    setData: vi.fn(() => Promise.resolve(null)),
  };
}

test('server names follow the Matrix grammar', () => {
  expect(isServerName('matrix.org')).toBe(true);
  expect(isServerName('localhost:8448')).toBe(true);
  expect(isServerName('[::1]:8448')).toBe(true);
  expect(isServerName('https://matrix.org')).toBe(false);
  expect(isServerName('matrix org')).toBe(false);
});

test('added servers are read from the v1 account data, ignoring junk', async () => {
  expect(await readAddedServers(fakeCommands({ servers: ['a.org', 3, 'b.org'] }))).toEqual([
    'a.org',
    'b.org',
  ]);
  expect(await readAddedServers(fakeCommands(null))).toEqual([]);
});

test('concurrent additions keep both servers', async () => {
  let content: unknown = { servers: ['a.org'] };
  const commands = {
    data: vi.fn(() => Promise.resolve(content)),
    setData: vi.fn(({ content: next }: { content: unknown }) => {
      content = next;
      return Promise.resolve(null);
    }),
  };

  await Promise.all([addServer(commands, 'b.org'), addServer(commands, 'c.org')]);

  expect(content).toEqual({ servers: ['a.org', 'b.org', 'c.org'] });
});
