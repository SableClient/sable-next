import { expect, test, vi } from 'vitest';

import { waitForTrayHost } from './tray-host';

test('waits until the desktop has a tray', async () => {
  const check = vi
    .fn<() => Promise<boolean | null>>()
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(false)
    .mockResolvedValue(true);
  await waitForTrayHost('linux', check, 30, 0);
  expect(check).toHaveBeenCalledTimes(3);
});

test('gives up after its attempts so the tray is still tried', async () => {
  const check = vi.fn<() => Promise<boolean | null>>().mockResolvedValue(false);
  await waitForTrayHost('linux', check, 3, 0);
  expect(check).toHaveBeenCalledTimes(3);
});
