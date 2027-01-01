import { expect, test } from './fixtures/test';

declare global {
  interface Window {
    __e2eWindowFocused: boolean;
  }
}

test('a mention that arrived in the background is seen once the window is focused again', async ({
  page,
  app,
  timeline,
  admin,
  guest,
}) => {
  await page.addInitScript(() => {
    let focused = true;
    document.hasFocus = () => focused;
    window.addEventListener('test-window-focus', (event) => {
      focused = (event as CustomEvent<boolean>).detail;
    });
  });
  const roomId = await admin.createRoom({
    name: `Mentioned ${String(Date.now())}`,
    invite: [guest.userId],
  });
  await guest.join(roomId);
  await admin.sendMessage(roomId, 'Room opened');
  await app.openRoom(roomId);
  await timeline.expectRevealed();
  const control = page.getByRole('button', { name: /^Next unread mention/ });
  await expect(control).toBeHidden();

  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('test-window-focus', { detail: false }));
    window.dispatchEvent(new Event('blur'));
  });
  await guest.sendMessage(roomId, 'A ping for you', {
    'm.mentions': { user_ids: [admin.userId] },
  });
  await expect(timeline.message('A ping for you')).toBeInViewport();
  await expect(control).toBeVisible();

  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('test-window-focus', { detail: true }));
    window.dispatchEvent(new Event('focus'));
  });
  await expect(control).toBeHidden();
});
