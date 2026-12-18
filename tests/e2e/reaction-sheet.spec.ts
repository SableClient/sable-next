import { expect, test, SIGNED_OUT } from './fixtures/test';
import { timelineItem } from './fixtures/timeline-items';
import { quietFor, NEGATIVE_SETTLE_MS } from './fixtures/settle';

test.use({ storageState: SIGNED_OUT });

test.describe('touch', () => {
  test.use({ hasTouch: true, viewport: { width: 412, height: 915 } });

  test('mobile: the message sheet hands the reaction sheet its back entry', async ({
    app,
    page,
    timeline,
    core,
    installRoomCore,
  }) => {
    await installRoomCore('ready');
    await app.openRoom('!room:example.test');
    const subscription = await core.subscription();
    await core.emitTimelineDiff(subscription, [
      { op: 'reset', values: [timelineItem('react-1', 'Press me')] },
    ]);

    const row = timeline.itemById('react-1').locator('article.message');
    await expect(row).toBeVisible();
    const box = await row.boundingBox();
    if (!box) throw new Error('the message row has no box');
    await row.dispatchEvent('pointerdown', {
      pointerId: 1,
      pointerType: 'touch',
      isPrimary: true,
      clientX: box.x + 10,
      clientY: box.y + 10,
    });

    const actions = page.getByRole('dialog', { name: 'More actions' });
    await expect(actions).toBeVisible();
    await actions.getByRole('button', { name: 'Add reaction' }).click();

    const reactions = page.getByRole('dialog', { name: 'Add reaction' });
    await expect(reactions).toBeVisible();
    await quietFor(page, NEGATIVE_SETTLE_MS);
    await expect(reactions).toBeVisible();

    await page.goBack();
    await expect(reactions).toBeHidden();
    await expect(row).toBeVisible();
  });
});
