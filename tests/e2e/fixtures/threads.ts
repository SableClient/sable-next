import type { Page } from '@playwright/test';

import en from '../../../src/locales/en.json' with { type: 'json' };
import { expect } from './test';

export const FORUM_ROOM_TYPE = 'pl.chrome.forum';
export const FORUM_TITLE = 'moe.sable.forum.title';

export function threadRelation(rootId: string) {
  return {
    'm.relates_to': {
      rel_type: 'm.thread',
      event_id: rootId,
      is_falling_back: true,
      'm.in_reply_to': { event_id: rootId },
    },
  };
}

export function threadRegion(page: Page) {
  return page.getByRole('region', { name: en.timeline.thread, exact: true });
}

export async function chooseThreadPresentation(page: Page, label: string): Promise<void> {
  await page.goto('/settings/timeline');
  const option = page
    .getByRole('radiogroup', { name: en.settings.threadPresentation })
    .getByRole('radio', { name: label });
  await option.click();
  await expect(option).toBeChecked();
}
