// @vitest-environment happy-dom

import { screen, within } from '@testing-library/svelte';
import { renderWithTooltips } from '#lib/test-support/render-with-tooltips.js';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import type { CalendarView } from '#src/generated/protocol';

import { core as baseCore } from '#lib/core/__mocks__/context.js';
import { setPreference } from '#lib/settings/preferences.svelte.js';

import CalendarPage from './CalendarPage.svelte';

vi.mock('#lib/core/context.js');

vi.mock('#lib/rooms/room-list.svelte.js', () => ({
  useRoomList: () => ({ rooms: [] }),
  findRoomByPathId: () => undefined,
}));

vi.mock('#lib/features/room/room-navigation.js', () => ({
  backToRoomList: vi.fn(),
  trackRoomEntry: vi.fn(),
}));

vi.useFakeTimers({ toFake: ['Date'] });
vi.setSystemTime(new Date(2026, 5, 15, 12, 0));
setPreference('clockFormat', '12');
setPreference('weekStartDay', 'sunday');

function local(at: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(at.getFullYear())}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T20:00:00`;
}

const soon = new Date(Date.now() + 2 * 86_400_000);

type Listener = (event: { type: string; room_id?: string }) => void;
const listeners = new Set<Listener>();
const emit: Listener = (event) => {
  for (const listener of listeners) listener(event);
};

const core = Object.assign(baseCore, {
  subscribeEvents: vi.fn((onEvent: Listener) => {
    listeners.add(onEvent);
    return () => {
      listeners.delete(onEvent);
    };
  }),
});
Object.assign(baseCore.rpc.calendar, {
  entries: vi.fn((): Promise<CalendarView> =>
    Promise.resolve({
      entries: [
        {
          event_id: '$raid',
          sender: '@ana:x',
          timestamp: 1,
          event: {
            uid: 'raid',
            title: 'Raid',
            start: local(soon),
            duration: 'PT2H',
            description: 'Details at https://example.org/raid',
          },
        },
      ],
      rsvps: [
        {
          sender: '@alice:x',
          calendar_event_id: '$raid',
          uid: 'raid',
          recurrence_id: null,
          status: 'accepted',
          timestamp: 1,
        },
        {
          sender: '@carol:x',
          calendar_event_id: '$raid',
          uid: 'raid',
          recurrence_id: null,
          status: 'accepted',
          timestamp: 2,
        },
        {
          sender: '@bob:x',
          calendar_event_id: '$raid',
          uid: 'raid',
          recurrence_id: null,
          status: 'tentative',
          timestamp: 3,
        },
      ],
    })
  ),
  answerEvent: vi.fn(() => Promise.resolve()),
});
Object.assign(baseCore.rpc.members, {
  subscribe: vi.fn(() =>
    Promise.resolve({
      subscription: 1,
      members: [
        { user_id: '@alice:x', display_name: 'Alice' },
        { user_id: '@carol:x', display_name: 'Carol' },
      ],
    })
  ),
});

test('offers room settings and members from the calendar header', async () => {
  const user = userEvent.setup();
  renderWithTooltips(CalendarPage, { roomId: '!cal:x' });

  await user.click(screen.getByRole('button', { name: 'More options' }));
  expect(screen.getByRole('menuitem', { name: 'Settings' })).toBeInTheDocument();
  expect(screen.getByRole('menuitem', { name: 'Members' })).toBeInTheDocument();
});

test('links addresses in an event description', async () => {
  renderWithTooltips(CalendarPage, { roomId: '!cal:x' });

  const link = await screen.findByRole('link', { name: 'https://example.org/raid' });
  expect(link.getAttribute('href')).toBe('https://example.org/raid');
});

test('lists who answered each event, by name', async () => {
  renderWithTooltips(CalendarPage, { roomId: '!cal:x' });

  await vi.waitFor(() => {
    expect(screen.getAllByRole('definition').map((answer) => answer.textContent)).toEqual([
      'Alice and Carol',
      '@bob:x',
    ]);
  });
  expect(screen.getAllByRole('term').map((term) => term.textContent)).toEqual(['Going', 'Maybe']);
  expect(core.rpc.members.subscribe).toHaveBeenCalledWith({ room_id: '!cal:x' });
});

test("another calendar never shows the previous one's events", async () => {
  const props = $state({ roomId: '!cal:x' });
  renderWithTooltips(CalendarPage, props);
  expect(await screen.findByRole('heading', { name: 'Raid' })).toBeInTheDocument();

  core.rpc.calendar.entries.mockRejectedValueOnce(new Error('offline'));
  props.roomId = '!other:x';

  expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Raid' })).not.toBeInTheDocument();
});

test('reloads when the core reports a change in this calendar, and only this one', async () => {
  renderWithTooltips(CalendarPage, { roomId: '!cal:x' });
  expect(await screen.findByRole('heading', { name: 'Raid' })).toBeInTheDocument();
  core.rpc.calendar.entries.mockClear();

  emit({ type: 'calendar_changed', room_id: '!other:x' });
  emit({ type: 'typing', room_id: '!cal:x' });
  expect(core.rpc.calendar.entries).not.toHaveBeenCalled();

  emit({ type: 'calendar_changed', room_id: '!cal:x' });
  expect(core.rpc.calendar.entries).toHaveBeenCalledWith({ room_id: '!cal:x' });
});

test('answers and counts each occurrence of a recurring event on its own', async () => {
  const next = new Date(soon.getTime() + 7 * 86_400_000);
  core.rpc.calendar.entries.mockImplementation(() =>
    Promise.resolve({
      entries: [
        {
          event_id: '$weekly',
          sender: '@ana:x',
          timestamp: 1,
          event: {
            uid: 'weekly',
            title: 'Weekly',
            start: local(soon),
            duration: 'PT1H',
            recurrenceRules: [{ '@type': 'RecurrenceRule', frequency: 'weekly', count: 2 }],
          },
        },
      ],
      rsvps: [
        {
          sender: '@bob:x',
          calendar_event_id: '$weekly',
          uid: 'weekly',
          recurrence_id: local(next),
          status: 'tentative',
          timestamp: 1,
        },
      ],
    })
  );
  const user = userEvent.setup();
  renderWithTooltips(CalendarPage, { roomId: '!cal:x' });
  await vi.waitFor(() => {
    expect(screen.getAllByRole('heading', { name: 'Weekly' })).toHaveLength(2);
  });
  const [first, second] = screen
    .getAllByRole('heading', { name: 'Weekly' })
    .map((heading) => within(heading.closest('li') ?? document.body));

  await vi.waitFor(() => {
    expect(second.getByRole('definition')).toHaveTextContent('@bob:x');
  });
  expect(first.queryByRole('definition')).not.toBeInTheDocument();

  await user.click(first.getByRole('button', { name: /^Going/ }));
  expect(core.rpc.calendar.answerEvent).toHaveBeenCalledWith({
    room_id: '!cal:x',
    calendar_event_id: '$weekly',
    uid: 'weekly',
    recurrence_id: local(soon),
    status: 'accepted',
  });
});

test("the month view lists the selected day's events", async () => {
  core.rpc.calendar.entries.mockImplementation(() =>
    Promise.resolve({
      entries: [
        {
          event_id: '$raid',
          sender: '@ana:x',
          timestamp: 1,
          event: { uid: 'raid', title: 'Raid', start: local(soon), duration: 'PT2H' },
        },
      ],
      rsvps: [],
    })
  );
  const user = userEvent.setup();
  renderWithTooltips(CalendarPage, { roomId: '!cal:x' });
  await user.click(await screen.findByRole('button', { name: 'Month' }));
  const date = soon.toLocaleDateString(undefined, { dateStyle: 'full' });
  const cell = await screen.findByRole('gridcell', { name: `${date}, 1 event` });
  expect(cell).toHaveAttribute('aria-selected', 'false');
  expect(within(cell).getByText('Raid')).toBeTruthy();
  await user.click(cell);
  expect(await screen.findByRole('heading', { name: 'Raid', level: 3 })).toBeTruthy();
});

test('arrow keys move the selected day and Enter opens a new event on it', async () => {
  const user = userEvent.setup();
  renderWithTooltips(CalendarPage, { roomId: '!cal:x' });
  await user.click(await screen.findByRole('button', { name: 'Month' }));
  const date = soon.toLocaleDateString(undefined, { dateStyle: 'full' });
  const cell = await screen.findByRole('gridcell', { name: `${date}, 1 event` });
  await user.click(cell);
  cell.focus();
  await user.keyboard('{ArrowRight}');
  const next = new Date(soon.getFullYear(), soon.getMonth(), soon.getDate() + 1);
  const moved = await screen.findByRole('gridcell', {
    name: next.toLocaleDateString(undefined, { dateStyle: 'full' }),
  });
  expect(moved).toHaveAttribute('aria-selected', 'true');
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
});
