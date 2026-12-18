import { expect, test, SIGNED_OUT } from './fixtures/test';

test.describe('as a new account', () => {
  test.use({ storageState: SIGNED_OUT });

  test('search sharing starts by default and can be turned off', async ({ page, freshLogin }) => {
    test.setTimeout(120_000);
    await freshLogin();
    await page.goto('/settings/search');
    const sharing = page.getByRole('switch', {
      name: 'Share the search index between devices',
      exact: true,
    });
    await expect(sharing).toBeChecked();
    const peers = page.getByText(
      'You have no other verified devices that were active in the last 90 days.'
    );
    await expect(peers).toBeVisible();

    await sharing.click();
    await expect(sharing).not.toBeChecked();
    await expect(peers).toBeHidden();

    await page.reload();
    await expect(sharing).not.toBeChecked();
    await expect(peers).toBeHidden();
  });
});

test.describe('without direct connections', () => {
  test.use({ storageState: SIGNED_OUT });

  test.beforeEach(async ({ installRoomCore }) => {
    await installRoomCore('ready');
  });

  test('unsupported browsers keep direct sharing unavailable without starting it', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'RTCPeerConnection', { value: undefined });
    });
    await page.goto('/settings/search');
    await expect(
      page.getByText('This browser cannot connect directly to your other devices.')
    ).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const calls = window.__e2eCalls.filter(
            (call) => call.method === 'session.set_search_options'
          );
          return calls.at(-1)?.params;
        })
      )
      .toMatchObject({ sharing: false });
    expect(await page.evaluate(() => window.__e2eCommands.includes('search.peer_start'))).toBe(
      false
    );
  });
});
