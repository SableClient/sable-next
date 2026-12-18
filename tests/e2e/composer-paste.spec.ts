import type { MatrixAdmin } from './fixtures/matrix';
import { expect, SIGNED_OUT, test } from './fixtures/test';

const ARTICLE = 'https://example.test/article';

const PREVIEW = {
  'og:url': ARTICLE,
  'og:title': 'The Example Article',
  'og:description': 'A short description of the article.',
  'og:site_name': 'Example',
};

async function sentContent(account: MatrixAdmin, roomId: string): Promise<string> {
  const { chunk } = await account.request<{
    chunk: { type: string; content: { body?: string } }[];
  }>('GET', `client/v3/rooms/${encodeURIComponent(roomId)}/messages?dir=b&limit=20`);
  const sent = chunk.find(
    ({ type, content }) => type === 'm.room.message' && content.body === ARTICLE
  );
  return sent ? JSON.stringify(sent.content) : '';
}

test('Ctrl+V pastes into the composer while nothing is focused', async ({
  page,
  context,
  app,
  scratchRoom,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'clipboard permissions are Chromium-only');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await app.openRoom(scratchRoom.roomId);
  await page.evaluate(() => navigator.clipboard.writeText('pasted from nowhere'));
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(app.composer).not.toBeFocused();
  await page.keyboard.press('ControlOrMeta+V');
  await expect(app.composer).toBeFocused();

  await expect.poll(() => app.composer.innerText()).toBe('pasted from nowhere');
});

test.describe('pasting a URL', () => {
  test.use({ storageState: SIGNED_OUT });

  for (const slow of [false, true]) {
    test(`into the plain composer ${slow ? 'sends despite a slow preview' : 'bundles the preview'}`, async ({
      page,
      context,
      app,
      homeserverProxy,
      proxiedLogin,
      browserName,
    }) => {
      test.skip(browserName !== 'chromium', 'clipboard permissions are Chromium-only');
      test.setTimeout(90_000);
      await page.addInitScript(() => {
        localStorage.setItem(
          'sable-preferences',
          JSON.stringify({
            urlPreviews: true,
            encryptedUrlPreviews: true,
            richTextComposer: false,
          })
        );
      });
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      const previewRequest = /GET \/_matrix\/(media|client)\/[^ ]*preview_url/;
      if (slow) homeserverProxy.delay(previewRequest, 10_000, { times: 10 });
      homeserverProxy.respond(previewRequest, PREVIEW, { times: 10 });
      const account = await proxiedLogin();
      const roomId = await account.createRoom({ name: `Paste URL ${String(Date.now())}` });
      await app.openRoom(roomId);
      await app.composer.focus();
      await page.evaluate((text) => navigator.clipboard.writeText(text), ARTICLE);
      await page.keyboard.press('ControlOrMeta+V');

      const loading = page.getByText('Loading link preview…', { exact: true });
      const send = page.getByRole('button', { name: 'Send message' });
      await expect(page.locator('.preview-url')).toBeVisible();
      await expect.poll(() => homeserverProxy.count(previewRequest)).toBe(1);
      if (slow) {
        await expect(loading).toBeVisible();
        await expect(send).toBeEnabled();
      }
      await app.composer.press('Enter');
      if (slow) {
        await expect(send).toHaveAttribute('aria-busy', 'true');
        await expect(loading).toBeHidden();
      }
      await expect.poll(() => sentContent(account, roomId)).not.toBe('');
      const sent = await sentContent(account, roomId);
      if (slow) expect(sent).not.toContain('The Example Article');
      else expect(sent).toContain('The Example Article');
      await expect(send).not.toHaveAttribute('aria-busy', 'true');
      expect(homeserverProxy.count(previewRequest)).toBe(1);
    });
  }
});
