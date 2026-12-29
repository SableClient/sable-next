import { expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import type {
  CoreEvent,
  RoomListItemView,
  SearchCoverageView,
  SearchHitView,
} from '#src/generated/protocol';

import { roomView } from '#lib/test-support/room-views.js';
import { reactiveToggle } from '#lib/test-support/toggle.svelte.js';

const core = vi.hoisted((): Record<string, unknown> => ({}));

vi.mock('#lib/core/context.js', () => ({
  useCoreClient: () => core,
  provideCoreClient: vi.fn(),
}));
vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));
vi.mock('$app/navigation', () => import('#lib/test-support/app-navigation.js'));
vi.mock('$app/state', () => import('#lib/test-support/app-state.js'));
vi.mock('../room/messages/event-items.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../room/messages/event-items.svelte.js')>()),
  useEventItems: () => ({ get: () => null }),
}));
vi.mock('#lib/rooms/room-list.svelte.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#lib/rooms/room-list.svelte.js')>()),
  useRoomList: () => ({
    get rooms() {
      return allRooms.on ? rooms : rooms.slice(0, 1);
    },
    byId: (roomId: string) => rooms.find((room) => room.room_id === roomId),
    labelFor: (roomId: string) => rooms.find((room) => room.room_id === roomId)?.name ?? roomId,
  }),
}));

import SearchView from './SearchView.svelte';

function room(overrides: Partial<RoomListItemView>): RoomListItemView {
  return roomView({ room_id: '!id:example.org', encrypted: false, ...overrides });
}

const allRooms = reactiveToggle();
const rooms = [
  room({ room_id: '!general:example.org', name: 'General' }),
  room({ room_id: '!random:example.org', name: 'Random' }),
];

async function mount() {
  allRooms.on = true;
  let onEvent: ((event: CoreEvent) => void) | undefined;
  const messages = vi.fn().mockResolvedValue({ hits: [] });
  Object.assign(core, {
    session: { user_id: '@me:example.org' },
    searchCoverageUnavailable: false,
    searchCoverage: null,
    refreshSearchCoverage: vi.fn().mockResolvedValue(undefined),
    subscribeEvents: vi.fn((listener: (event: CoreEvent) => void) => {
      onEvent = listener;
      return () => {
        onEvent = undefined;
      };
    }),
    profile: vi.fn(() => ({ display_name: 'Alice', avatar_url: null })),
    rpc: {
      account: { searchUserDirectory: vi.fn().mockResolvedValue([]) },
      search: { messages },
    },
  });
  const screen = await render(SearchView);
  const field = screen.getByRole('combobox', { name: 'common.searchMessages' });
  const listbox = screen.getByRole('listbox', { name: 'search.suggestions' });
  const chips = screen.getByRole('list', { name: 'search.activeFilters' }).getByRole('listitem');
  return {
    screen,
    field,
    listbox,
    chips,
    messages,
    emitCoverage: (coverage: SearchCoverageView) =>
      onEvent?.({ type: 'search_coverage', coverage }),
  };
}

function hit(eventId: string): SearchHitView {
  return {
    room_id: '!general:example.org',
    event_id: eventId,
    body: 'deploy complete',
    sender: '@alice:example.org',
    origin_server_ts: 1700000000000,
    score: 1,
    matched: [],
    context_before: [],
    context_after: [],
  };
}

test('typing an operator prefix offers completions and Tab accepts one', async () => {
  const { field, listbox } = await mount();

  await userEvent.fill(field.element(), 'fr');
  await expect.element(listbox.getByRole('option', { name: /^from:/ })).toBeVisible();

  await userEvent.keyboard('{Tab}');
  await expect.element(field).toHaveValue('from:');
});

test('Enter searches a word that merely starts an operator', async () => {
  const { screen, field } = await mount();

  await userEvent.fill(field.element(), 'turn on');
  await expect.element(screen.getByRole('option', { name: /^on:/ })).toBeVisible();

  await userEvent.keyboard('{Enter}');
  await expect.element(field).toHaveValue('turn on');
  await expect.element(screen.getByRole('listbox')).not.toBeInTheDocument();
});

test('escape dismisses the suggestions without clearing the query', async () => {
  const { screen, field } = await mount();

  await userEvent.fill(field.element(), 'has:');
  await expect.element(screen.getByRole('option', { name: 'image' })).toBeVisible();

  await userEvent.keyboard('{Escape}');

  await expect.element(screen.getByRole('listbox')).not.toBeInTheDocument();
  await expect.element(field).toHaveValue('has:');
});

test('escape clears the field only once the suggestions are closed', async () => {
  const { screen, field } = await mount();

  await userEvent.fill(field.element(), 'has:im');
  await expect.element(screen.getByRole('listbox')).toBeVisible();

  await userEvent.keyboard('{Escape}');
  await expect.element(screen.getByRole('listbox')).not.toBeInTheDocument();
  await expect.element(field).toHaveValue('has:im');

  await userEvent.keyboard('{Escape}');
  await expect.element(field).toHaveValue('');
});

test('an operator under the caret stays as text until it is committed', async () => {
  const { field, chips } = await mount();

  await userEvent.fill(field.element(), 'message in:Random');
  await expect.element(chips).not.toBeInTheDocument();
  await expect.element(field).toHaveValue('message in:Random');

  await userEvent.keyboard('{End} ');

  await expect.element(chips).toHaveTextContent('in: Random');
  await expect.element(field).toHaveValue('message ');
});

test('removing a chip searches again without its filter', async () => {
  const { screen, field, messages } = await mount();
  const searchedRooms = () =>
    (messages.mock.lastCall?.[0] as { filter: { rooms: string[] } } | undefined)?.filter.rooms;
  await userEvent.fill(field.element(), 'message in:Random ');
  await expect.poll(searchedRooms).toEqual(['!random:example.org']);

  await userEvent.click(screen.getByRole('button', { name: 'search.removeFilter:in:Random' }));

  await expect.poll(searchedRooms).toEqual([]);
});

test('a sender that matches nobody is named instead of silently matching everything', async () => {
  const { screen, field } = await mount();

  await userEvent.fill(field.element(), 'message from:nobody');

  await expect.element(screen.getByText('search.unresolved:from:nobody')).toBeVisible();
});

test('an unresolved room offers the nearest match', async () => {
  const { screen, field, chips } = await mount();

  await userEvent.fill(field.element(), 'welcome in:gener ');
  await userEvent.click(screen.getByRole('button', { name: /^search\.didYouMean/ }));

  await expect.element(chips).toHaveTextContent('in: General');
});

test('a submitted search is offered again from an empty field and can be cleared', async () => {
  const { screen, field } = await mount();
  await userEvent.fill(field.element(), 'rollback plan');
  await userEvent.keyboard('{Enter}');

  await userEvent.fill(field.element(), '');
  await userEvent.click(screen.getByRole('option', { name: 'rollback plan' }));
  await expect.element(field).toHaveValue('rollback plan ');

  await userEvent.fill(field.element(), '');
  await userEvent.click(screen.getByRole('option', { name: 'search.clearRecent' }));
  await userEvent.fill(field.element(), '');
  await expect
    .element(screen.getByRole('option', { name: 'rollback plan' }))
    .not.toBeInTheDocument();
});

test('backspace on an empty draft edits the last chip', async () => {
  const { field, chips } = await mount();

  await userEvent.fill(field.element(), 'in:Random in:General ');
  await expect.element(chips).toHaveLength(2);

  await userEvent.keyboard('{Backspace}');

  await expect.element(chips).toHaveLength(1);
  await expect.element(chips).toHaveTextContent('in: Random');
  await expect.element(field).toHaveValue('in:General');
  const input = field.element() as HTMLInputElement;
  expect(input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0)).toBe('General');
});

test('Shift+Tab leaves suggestions without accepting one', async () => {
  const { field, chips } = await mount();
  await userEvent.fill(field.element(), 'has:');
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
  await expect.element(field).toHaveValue('has:');
  await expect.element(chips).not.toBeInTheDocument();
  await expect.element(field).not.toHaveFocus();
});

test('clicking a filter selects its value and keeps the search text', async () => {
  const { screen, field, chips } = await mount();
  await userEvent.fill(field.element(), 'message in:Random ');
  await userEvent.click(screen.getByRole('button', { name: 'search.editFilter:in:Random' }));
  await expect.element(field).toHaveValue('message in:Random');
  const input = field.element() as HTMLInputElement;
  expect(input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0)).toBe('Random');
  await userEvent.keyboard('General ');
  await expect.element(chips).toHaveTextContent('in: General');
  await expect.element(field).toHaveValue('message ');
});

test('a pagination error keeps results visible and retries the failed page', async () => {
  const { screen, field, messages } = await mount();
  messages
    .mockResolvedValueOnce({
      hits: Array.from({ length: 30 }, (_, index) => hit(`$first${index}`)),
    })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ hits: [hit('$next')] });
  await userEvent.fill(field.element(), 'deploy');
  const rows = screen.getByRole('group', { name: /^search\.openResultFrom/ });
  await expect.element(rows).toHaveLength(30);
  (screen.getByRole('button', { name: 'search.loadMore' }).element() as HTMLButtonElement).click();
  await expect.element(screen.getByText('search.loadFailed', { exact: true })).toBeVisible();
  await expect.element(rows).toHaveLength(30);
  await userEvent.click(screen.getByRole('button', { name: 'common.tryAgain' }));
  await expect.element(rows).toHaveLength(31);
  expect(messages).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 30 }));
});

test('typing in the middle of the draft keeps the space and the caret', async () => {
  const { field, chips } = await mount();

  await userEvent.fill(field.element(), 'in:Random ');
  await userEvent.keyboard('deploy');
  (field.element() as HTMLInputElement).setSelectionRange(0, 0);
  await userEvent.keyboard(' X');

  await expect.element(field).toHaveValue(' Xdeploy');
  await expect.element(chips).toHaveLength(1);
});

test('Enter accepts a shown suggestion after the arrowed one drops out of the list', async () => {
  const { field, chips } = await mount();

  await userEvent.fill(field.element(), 'in:');
  await userEvent.keyboard('{ArrowUp}');
  await expect
    .element(field)
    .toHaveAttribute('aria-activedescendant', expect.stringMatching(/-1$/));
  allRooms.on = false;
  await expect
    .element(field)
    .toHaveAttribute('aria-activedescendant', expect.stringMatching(/-0$/));

  await userEvent.keyboard('{Enter}');
  await expect.element(chips).toHaveTextContent('in: General');
});
