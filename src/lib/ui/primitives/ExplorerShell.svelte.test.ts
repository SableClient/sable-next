// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { createRawSnippet } from 'svelte';
import { expect, test } from 'vitest';

import ExplorerShell from './ExplorerShell.svelte';

function props() {
  return {
    label: 'State',
    groups: [
      {
        id: 'im.vector.modular.widgets',
        label: 'im.vector.modular.widgets',
        items: [{ id: 'one', label: '1790973930086_hs0ww3j' }],
      },
      { id: 'm.room.name', label: 'm.room.name', items: [{ id: 'two', label: 'name key' }] },
    ],
    selected: undefined as string | null | undefined,
    filterLabel: 'Filter',
    empty: 'Empty',
    noMatches: 'No matches',
    placeholder: 'Pick one',
    onSelect: () => {},
    onBack: () => {},
    startCollapsed: true,
    children: createRawSnippet(() => ({ render: () => '<p></p>' })),
  };
}

test('a group starts collapsed and opens from its header', async () => {
  const user = userEvent.setup();
  render(ExplorerShell, props());

  const header = screen.getByRole('button', { name: 'im.vector.modular.widgets' });
  expect(header).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText('1790973930086_hs0ww3j')).toBeNull();

  await user.click(header);

  expect(header).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('1790973930086_hs0ww3j')).toBeInTheDocument();
  expect(screen.queryByText('name key')).toBeNull();

  await user.click(header);

  expect(screen.queryByText('1790973930086_hs0ww3j')).toBeNull();
});

test('a filter opens the groups so their matches show', async () => {
  const user = userEvent.setup();
  render(ExplorerShell, props());

  await user.type(screen.getByRole('searchbox', { name: 'Filter' }), 'name');

  expect(screen.getByText('name key')).toBeInTheDocument();
});

test('the group holding the selected item starts open', () => {
  render(ExplorerShell, { ...props(), selected: 'two' });

  expect(screen.getByRole('button', { name: 'm.room.name' })).toHaveAttribute(
    'aria-expanded',
    'true'
  );
});

test('groups start open unless asked to start collapsed', () => {
  render(ExplorerShell, { ...props(), startCollapsed: false });

  expect(screen.getByText('1790973930086_hs0ww3j')).toBeInTheDocument();
});
