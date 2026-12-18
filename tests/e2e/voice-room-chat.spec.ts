import type { MatrixAdmin } from './fixtures/matrix';
import { expect, test, SIGNED_OUT } from './fixtures/test';

const VOICE_ROOM_TYPE = 'org.matrix.msc3417.call';

function createVoiceRoom(admin: MatrixAdmin): Promise<string> {
  return admin.createRoom({ name: `Voice chat ${String(Date.now())}`, roomType: VOICE_ROOM_TYPE });
}

test('a voice room keeps the lobby in view and opens its chat beside it', async ({
  page,
  app,
  admin,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await app.openRoom(await createVoiceRoom(admin), { settled: false });
  const toggle = page
    .getByRole('main', { name: 'Timeline' })
    .getByRole('button', { name: 'Show chat' });
  await expect(toggle).toBeVisible();
  await toggle.click();

  const chat = page.getByRole('complementary', { name: 'Chat' });
  await expect(chat).toBeVisible();
  await expect(chat.locator('.composer-dock')).toBeVisible();
  await expect(page.locator('.timeline .composer-dock')).toHaveCount(0);

  await page
    .getByRole('main', { name: 'Timeline' })
    .getByRole('button', { name: 'Hide chat' })
    .click();
  await expect(chat).toBeHidden();
});

test('mobile: a voice room swaps the lobby for its chat', async ({ page, app, admin }) => {
  await page.setViewportSize({ width: 412, height: 900 });
  await app.openRoom(await createVoiceRoom(admin), { settled: false });
  await page
    .getByRole('main', { name: 'Timeline' })
    .getByRole('button', { name: 'Show chat' })
    .click();

  await expect(page.locator('.timeline .composer-dock')).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Chat' })).toHaveCount(0);
});

test.describe('with the fake call backend', () => {
  test.use({ storageState: SIGNED_OUT });

  test('a double click on a voice room in the list joins its call', async ({
    page,
    app,
    core,
    installRoomCore,
  }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await installRoomCore('voice');
    await app.openRooms();
    const hangout = app.roomLink('Hangout');
    const joins = async () =>
      (await core.commands()).filter((command) => command === 'calls.join').length;

    await hangout.click();
    await expect(page).toHaveURL(/\/rooms\/!voice%3Aexample\.test$/);
    await expect(page.getByRole('button', { name: 'Show chat' })).toBeVisible();
    expect(await joins()).toBe(0);

    await app.roomLink('Random').click();
    await expect(page).toHaveURL(/\/rooms\/!second%3Aexample\.test$/);
    await hangout.dblclick();
    await expect(page).toHaveURL(/\/rooms\/!voice%3Aexample\.test$/);
    await expect.poll(joins).toBe(1);
  });
});
