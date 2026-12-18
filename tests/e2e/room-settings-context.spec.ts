import { expect, test } from './fixtures/test';

test('room settings open from the rooms list without a space', async ({
  app,
  page,
  scratchRoom,
}) => {
  await app.openRooms();
  await app.roomLink(scratchRoom.name).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();

  const settings = page.getByRole('dialog', { name: scratchRoom.name });
  await expect(
    settings.getByRole('heading', { name: 'General', exact: true }).last()
  ).toBeVisible();
});
