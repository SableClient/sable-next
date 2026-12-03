import { expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';

vi.mock('#lib/core/context.js', async () => {
  const mock = await import('#lib/core/__mocks__/context.js');
  return { useCoreClient: () => mock.core, provideCoreClient: vi.fn() };
});

import { core } from '#lib/core/__mocks__/context.js';
import WidgetsPanelHarness from './WidgetsPanelHarness.test.svelte';

core.session = { account_id: 'a', user_id: '@kris:example.org', device_id: 'DEV' };

test('an open widget fills the panel below its header', async () => {
  const screen = await render(WidgetsPanelHarness, {
    widgets: [
      {
        id: 'widget-1',
        type: 'm.custom',
        url: `${location.origin}/`,
        name: 'Stats',
        data: {},
      },
    ],
  });
  await screen.getByRole('button', { name: 'Stats' }).click();

  const panel = screen.getByRole('complementary', { name: 'Widgets' }).element();
  const frame = screen.getByTitle('Stats').element();
  await expect
    .poll(() => panel.getBoundingClientRect().bottom - frame.getBoundingClientRect().bottom)
    .toBeLessThan(1);
});
