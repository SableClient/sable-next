import { createRawSnippet, type Component } from 'svelte';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { expect, test, vi } from 'vitest';

vi.mock('#lib/core/context.js');

import WithTooltips from '#lib/test-support/WithTooltips.test.svelte';
import RoomHeader from './RoomHeader.svelte';

const snippet = (html: string) => createRawSnippet(() => ({ render: () => html }));

function mountPhoneHeader(props: Record<string, unknown> = {}) {
  return render(WithTooltips, {
    props: {
      component: RoomHeader as Component<never>,
      props: {
        roomId: '!general:example.org',
        roomName: 'General discussion for the whole community',
        roomAvatar: null,
        isVoice: false,
        callParticipants: [],
        members: [],
        onBack: () => {},
        onMembers: () => {},
        onSearch: () => {},
        phone: true,
        pins: snippet('<button type="button">Pinned messages</button>'),
        menu: snippet('<button type="button">More options</button>'),
        ...props,
      },
    },
  });
}

test('the phone header keeps search beside a wide title that opens the room details', async () => {
  await page.viewport(375, 812);
  const onHeaderClick = vi.fn();
  const screen = await mountPhoneHeader({
    onHeaderClick,
    actions: snippet('<button type="button">Threads</button>'),
  });

  await expect
    .element(screen.getByRole('button', { name: 'Search messages', exact: true }))
    .toBeVisible();
  for (const name of ['Members', 'Threads', 'Pinned messages', 'More options']) {
    await expect.element(screen.getByRole('button', { name, exact: true })).not.toBeInTheDocument();
  }
  const title = screen.container.querySelector('h1');
  expect(title?.getBoundingClientRect().width).toBeGreaterThan(120);

  await screen.getByRole('button', { name: /^General discussion/ }).click();
  expect(onHeaderClick).toHaveBeenCalledOnce();
});

test('the phone header shows the thread actions it is asked to', async () => {
  await page.viewport(375, 812);
  const screen = await mountPhoneHeader({
    showMobileActions: true,
    actions: snippet('<button type="button">Threads, 2 unread threads</button>'),
  });

  await expect
    .element(screen.getByRole('button', { name: 'Threads, 2 unread threads' }))
    .toBeVisible();
  await expect
    .element(screen.getByRole('button', { name: 'More options', exact: true }))
    .not.toBeInTheDocument();
});

test('the phone header offers a call beside the thread actions and keeps the title wide', async () => {
  await page.viewport(375, 812);
  const onCall = vi.fn();
  const screen = await mountPhoneHeader({
    showMobileActions: true,
    onCall,
    actions: snippet(
      '<button type="button" aria-label="Threads, 2 unread threads" style="inline-size: var(--control-height-touch)">T</button>'
    ),
  });

  for (const [name, camera] of [
    ['Voice call', false],
    ['Video call', true],
  ] as const) {
    await screen.getByRole('button', { name: 'Start call', exact: true }).click();
    await page.getByRole('menuitem', { name }).click();
    expect(onCall).toHaveBeenLastCalledWith(camera);
  }
  await expect
    .element(screen.getByRole('button', { name: 'Threads, 2 unread threads' }))
    .toBeVisible();
  const title = screen.container.querySelector('h1');
  expect(title?.getBoundingClientRect().width).toBeGreaterThan(120);
});
