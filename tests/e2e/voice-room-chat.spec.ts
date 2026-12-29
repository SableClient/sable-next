import { expect, test, SIGNED_OUT } from './fixtures/test';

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
