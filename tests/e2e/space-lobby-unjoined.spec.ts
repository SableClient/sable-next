import { expect, test } from './fixtures/test';
import { COLD_BOOT_TIMEOUT } from './pages/AppShell';

test('the lobby of a space we are not in offers to join instead of loading forever', async ({
  page,
  guest,
}) => {
  const spaceId = await guest.createRoom({
    name: `Elsewhere ${String(Date.now())}`,
    isSpace: true,
    preset: 'public_chat',
  });

  await page.goto(`/space/${encodeURIComponent(spaceId)}/lobby`);

  await expect(page.getByRole('button', { name: 'Join', exact: true })).toBeVisible({
    timeout: COLD_BOOT_TIMEOUT,
  });
  await expect(page.getByRole('region', { name: 'Lobby' })).toHaveCount(0);
});
