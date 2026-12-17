import { expect, test, vi } from 'vitest';

const landed = vi.hoisted((): unknown[] => []);

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true,
  addPluginListener: vi.fn(),
  invoke: vi.fn(async (_command: string, args: { roomId: string | null }) => {
    await new Promise((resolve) => setTimeout(resolve, args.roomId === null ? 20 : 0));
    landed.push(args.roomId);
  }),
}));
const platform = vi.hoisted(() => ({ android: true, ios: false }));
vi.mock('./os.js', () => ({ isAndroid: () => platform.android, isIos: () => platform.ios }));

import { setNativeOpenConversation } from './native-notifications';

test('leaving one room never lands after opening the next', async () => {
  void setNativeOpenConversation(null, null);
  await setNativeOpenConversation('@me:example.org', '!next:example.org');

  expect(landed).toEqual([null, '!next:example.org']);
});

test('iOS publishes the open room for Handoff', async () => {
  landed.length = 0;
  platform.android = false;
  platform.ios = true;
  await setNativeOpenConversation('@me:example.org', '!room:example.org');

  expect(landed).toEqual(['!room:example.org']);
});

test('other platforms have no conversation to publish', async () => {
  landed.length = 0;
  platform.ios = false;
  await setNativeOpenConversation('@me:example.org', '!room:example.org');

  expect(landed).toEqual([]);
});
