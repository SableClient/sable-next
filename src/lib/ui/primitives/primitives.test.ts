// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import Button from './Button.svelte';
import OptionCards from './OptionCards.svelte';

test('a loading button is disabled and busy', () => {
  render(Button, { variant: 'primary', loading: true, block: true });

  const button = screen.getByRole('button');
  expect(button).toBeDisabled();
  expect(button).toHaveAttribute('aria-busy', 'true');
});

test('option cards are one radio group with a single checked item', async () => {
  const user = userEvent.setup();
  const onSelect = vi.fn();
  render(OptionCards, {
    label: 'Visibility',
    value: 'private',
    onSelect,
    options: [
      { value: 'private', label: 'Private', hint: 'Invite only' },
      { value: 'public', label: 'Public' },
      { value: 'space', label: 'Space', disabled: true },
    ],
  });

  expect(screen.getByRole('radiogroup', { name: 'Visibility' })).toBeInTheDocument();
  const radios = screen.getAllByRole('radio');
  expect(radios).toHaveLength(3);
  expect(screen.getByRole('radio', { checked: true })).toHaveAccessibleName(/Private/);
  expect(screen.getByRole('radio', { name: 'Space' })).toHaveAttribute('data-disabled');
  expect(radios.filter((radio) => radio.getAttribute('tabindex') !== '-1')).toHaveLength(1);

  await user.click(screen.getByRole('radio', { name: 'Public' }));

  expect(onSelect).toHaveBeenCalledWith('public');
});
