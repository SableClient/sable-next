import { expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));

import WithTooltips from '#lib/test-support/WithTooltips.test.svelte';

import ComposerDoor from './ComposerDoor.svelte';

test('double-clicking the insert button on desktop goes straight to the file picker', async () => {
  const onPick = vi.fn();
  await render(WithTooltips, {
    props: { component: ComposerDoor, props: { desktop: true, onPick } },
  });

  await page.getByRole('button', { name: 'composer.insert' }).dblClick();

  await expect.poll(() => onPick.mock.calls).toEqual([['*']]);
  await expect.element(page.getByRole('menu')).not.toBeInTheDocument();
});
