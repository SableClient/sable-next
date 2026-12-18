import { expect, test as base } from './fixtures/test';

type Palette = { firstName: string; secondName: string };

const test = base.extend<{ palette: Palette }>({
  palette: async ({ app }, use) => {
    const stamp = String(Date.now());
    const firstName = `Palette alpha ${stamp}`;
    const secondName = `Palette omega ${stamp}`;
    await app.createRoom(firstName);
    await app.createRoom(secondName);
    await app.openRooms();
    await expect(app.primaryNavigation).toBeVisible();
    await use({ firstName, secondName });
  },
});

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
});

test.describe('the jump-to-room palette', () => {
  test('Mod+K opens the palette and filters rooms as you type', async ({ page, palette }) => {
    await page.keyboard.press('ControlOrMeta+k');

    const dialog = page.getByRole('dialog', { name: 'Jump to room' });
    await expect(dialog).toBeVisible();

    const list = dialog.getByRole('listbox');
    await expect(list.getByRole('option', { name: palette.firstName })).toBeVisible();
    await expect(list.getByRole('option', { name: palette.secondName })).toBeVisible();

    await dialog.getByRole('combobox').fill(palette.secondName);
    await expect(list.getByRole('option', { name: palette.secondName })).toBeVisible();
    await expect(list.getByRole('option', { name: palette.firstName })).toHaveCount(0);
  });

  test('Escape closes the palette and restores focus', async ({ page, app, palette }) => {
    void palette;
    const railLink = app.landingLink();
    await railLink.focus();
    await expect(railLink).toBeFocused();

    await page.keyboard.press('ControlOrMeta+k');
    const dialog = page.getByRole('dialog', { name: 'Jump to room' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('combobox')).toBeFocused();

    await page.keyboard.press('Escape');

    await expect(dialog).toHaveCount(0);
    await expect(railLink).toBeFocused();
  });
});
