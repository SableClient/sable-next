// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, expect, onTestFinished, test, vi } from 'vitest';

import type { TimelineItemView } from '#src/generated/protocol';

vi.mock('#lib/core/context.js');

vi.mock('#lib/rooms/room-list.svelte.js', () => ({
  useRoomList: () => ({ rooms: [] }),
}));

vi.mock('#lib/personas/personas.svelte.js', () => ({
  usePersonaStore: () => ({ personas: [], load: () => Promise.resolve() }),
}));

vi.mock('#lib/rooms/presence.svelte.js', async () => {
  const actual = await vi.importActual<typeof import('#lib/rooms/presence.svelte.js')>(
    '#lib/rooms/presence.svelte.js'
  );
  return { ...actual, usePresenceStore: () => ({ get: () => null, peek: () => null }) };
});

import { guardTouchClicks } from '#lib/ui/trailing-click.js';

import TimelineItemHarness from './TimelineItemHarness.test.svelte';
import {
  core,
  user,
  resetTimelineItemTest,
  item,
  imageItem,
  openMenu,
  menuItem,
} from './timeline-item-fixtures';
import { withRowFields } from './row-fixtures.js';

afterEach(resetTimelineItemTest);

test('a message waiting for the server shows a sending status until it is sent', async () => {
  const onCancelSend = vi.fn();
  const sending: TimelineItemView = {
    ...item(false),
    event_id: null,
    transaction_id: 'txn-text',
    is_own: true,
    send_state: { status: 'sending', progress: null },
  };
  const view = render(TimelineItemHarness, {
    props: { core, item: { item: sending, collapsed: false, onCancelSend } },
  });
  await tick();

  expect(screen.getByRole('status')).toHaveTextContent('Sending…');
  await openMenu(document.querySelector('.message'));
  await user.click(menuItem('Cancel sending'));
  expect(onCancelSend).toHaveBeenCalledWith('txn-text');

  await view.rerender({
    core,
    item: { item: { ...sending, event_id: '$sent', send_state: null }, collapsed: false },
  });
  await tick();

  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.queryByRole('menuitem', { name: 'Cancel sending' })).toBeNull();
});

function failedEcho(recoverable: boolean): TimelineItemView {
  return {
    ...item(false),
    event_id: null,
    transaction_id: 'txn-text',
    is_own: true,
    send_state: { status: 'failed', error: 'connection reset', recoverable, blocked: null },
  };
}

function lockAccount(): void {
  Object.assign(core, { accountLocked: true });
  onTestFinished(() => {
    Object.assign(core, { accountLocked: false });
  });
}

test('a recoverable failure the core will retry shows a retrying status and can be cancelled', async () => {
  const onCancelSend = vi.fn();
  render(TimelineItemHarness, {
    props: { core, item: { item: failedEcho(true), collapsed: false, onCancelSend } },
  });
  await tick();

  expect(screen.getByRole('status')).toHaveTextContent('Retrying…');
  expect(screen.queryByText('Failed to send')).toBeNull();
  await openMenu(document.querySelector('.message'));
  await user.click(menuItem('Cancel sending'));
  expect(onCancelSend).toHaveBeenCalledWith('txn-text');
});

test('a recoverable failure offers retry while the account is locked', async () => {
  lockAccount();
  render(TimelineItemHarness, {
    props: { core, item: { item: failedEcho(true), collapsed: false } },
  });
  await tick();

  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByText('Failed to send')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
});

test('an unrecoverable failure offers retry', async () => {
  render(TimelineItemHarness, {
    props: { core, item: { item: failedEcho(false), collapsed: false } },
  });
  await tick();

  expect(screen.getByText('Failed to send')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
});

test('a message the server accepted shows a sent check beside its time', async () => {
  const sent: TimelineItemView = {
    ...item(false),
    event_id: '$sent',
    transaction_id: 'txn-text',
    is_own: true,
    send_state: { status: 'sent' },
  };
  render(TimelineItemHarness, { props: { core, item: { item: sent, collapsed: false } } });
  await tick();

  expect(screen.queryByRole('status')).toBeNull();
  expect(document.querySelector('time')?.querySelector('[aria-label="Sent"]')).not.toBeNull();
});

test('a message still sending can be edited', async () => {
  const onEdit = vi.fn();
  const sending: TimelineItemView = {
    ...item(false),
    event_id: null,
    transaction_id: 'txn-text',
    is_own: true,
    send_state: { status: 'sending', progress: null },
  };
  render(TimelineItemHarness, {
    props: { core, item: { item: sending, collapsed: false, onEdit, onCancelSend: vi.fn() } },
  });
  await tick();

  await openMenu(document.querySelector('.message'));
  await user.click(menuItem('Edit message'));

  expect(onEdit).toHaveBeenCalledWith('txn-text', 'waves', 'waves', false);
});

test('shows an indeterminate upload bar until the core reports progress', async () => {
  const upload: TimelineItemView = {
    ...imageItem(),
    event_id: null,
    is_own: true,
    send_state: { status: 'sending', progress: null },
  };
  render(TimelineItemHarness, {
    props: { core, item: { item: upload, collapsed: false } },
  });
  await tick();

  expect(screen.getByRole('progressbar')).toHaveAttribute('data-indeterminate');
});

test('a right click on a message still sending does not open the browser menu', async () => {
  const sending: TimelineItemView = {
    ...item(false),
    event_id: null,
    transaction_id: 'txn-text',
    is_own: true,
    send_state: { status: 'sending', progress: null },
  };
  render(TimelineItemHarness, { props: { core, item: { item: sending, collapsed: false } } });
  await tick();

  const native = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  document.querySelector('article')?.dispatchEvent(native);

  expect(native.defaultPrevented).toBe(true);
});

test('a touch context menu can cancel a pending message', async () => {
  const onCancelSend = vi.fn();
  const sending: TimelineItemView = {
    ...item(false),
    event_id: null,
    transaction_id: 'txn-text',
    is_own: true,
    send_state: { status: 'sending', progress: null },
  };
  render(TimelineItemHarness, {
    props: { core, item: { item: sending, collapsed: false, onCancelSend } },
  });
  await tick();

  document
    .querySelector('article.message')
    ?.dispatchEvent(
      new PointerEvent('contextmenu', { pointerType: 'touch', bubbles: true, cancelable: true })
    );
  await tick();
  const unguard = guardTouchClicks();
  await user.click(screen.getByRole('button', { name: 'Cancel sending' }));
  unguard();

  expect(onCancelSend).toHaveBeenCalledWith('txn-text');
});

test('cancels an upload that is still sending', async () => {
  const onCancelSend = vi.fn();
  const upload: TimelineItemView = {
    ...imageItem(),
    event_id: null,
    transaction_id: 'txn-upload',
    is_own: true,
    send_state: { status: 'sending', progress: { index: 0, current: 10, total: 100 } },
  };
  render(TimelineItemHarness, {
    props: { core, item: { item: upload, collapsed: false, onCancelSend } },
  });
  await tick();
  const unguard = guardTouchClicks();

  await user.click(screen.getByRole('button', { name: 'Cancel' }));

  unguard();
  expect(onCancelSend).toHaveBeenCalledWith('txn-upload');
});

test('fills one bar across a gallery and names the item uploading', async () => {
  const gallery: TimelineItemView = withRowFields({
    ...item(false),
    event_id: null,
    is_own: true,
    send_state: { status: 'sending', progress: { index: 1, current: 50, total: 100 } },
    content: {
      kind: 'gallery',
      body: '',
      html: '',
      items: ['a', 'b', 'c', 'd'].map((name) => ({
        kind: 'file' as const,
        filename: `${name}.zip`,
        caption: null,
        source: `mxc://example.org/${name}`,
        mime: null,
        size: null,
      })),
    },
  });
  render(TimelineItemHarness, {
    props: { core, item: { item: gallery, collapsed: false } },
  });
  await tick();

  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '37.5');
  expect(document.querySelector('.transfer-count')?.textContent.trim()).toBe('2 of 4');
});
