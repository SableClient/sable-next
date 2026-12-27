// @vitest-environment happy-dom

import { fireEvent, render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import PollComposer from './PollComposer.svelte';

test('hidden results are sent and the next poll starts fresh', async () => {
  const onCreate = vi.fn();
  const user = userEvent.setup();
  const { rerender } = render(PollComposer, { open: true, onCreate });

  await user.type(screen.getByRole('textbox', { name: 'Question' }), 'Lunch?');
  await user.type(screen.getByRole('textbox', { name: 'Answer 1' }), 'Soup');
  await user.type(screen.getByRole('textbox', { name: 'Answer 2' }), 'Salad');
  await user.click(screen.getByRole('button', { name: 'Add answer' }));
  await user.click(screen.getByRole('switch'));
  await fireEvent.input(
    screen.getByRole('spinbutton', { name: 'How many options may one person pick' }),
    { target: { value: '2' } }
  );
  await user.click(screen.getByRole('button', { name: 'Create poll' }));
  expect(onCreate).toHaveBeenCalledWith('Lunch?', ['Soup', 'Salad'], true, 2);

  await rerender({ open: true });
  expect(screen.getByRole('switch')).not.toBeChecked();
  expect(
    screen.getByRole('spinbutton', { name: 'How many options may one person pick' })
  ).toHaveValue(1);
});

test('removing an answer keeps the others and their order', async () => {
  const onCreate = vi.fn();
  const user = userEvent.setup();
  render(PollComposer, { open: true, onCreate });

  await user.type(screen.getByRole('textbox', { name: 'Question' }), 'Lunch?');
  await user.click(screen.getByRole('button', { name: 'Add answer' }));
  await user.type(screen.getByRole('textbox', { name: 'Answer 1' }), 'Soup');
  await user.type(screen.getByRole('textbox', { name: 'Answer 2' }), 'Salad');
  await user.type(screen.getByRole('textbox', { name: 'Answer 3' }), 'Pizza');

  const pizza = screen.getByRole('textbox', { name: 'Answer 3' });
  await user.click(screen.getByRole('button', { name: 'Remove answer 2' }));

  expect(screen.getByRole('textbox', { name: 'Answer 1' })).toHaveValue('Soup');
  expect(screen.getByRole('textbox', { name: 'Answer 2' })).toBe(pizza);
  expect(pizza).toHaveValue('Pizza');
  expect(screen.queryByRole('textbox', { name: 'Answer 3' })).not.toBeInTheDocument();

  expect(
    screen.getByRole('spinbutton', { name: 'How many options may one person pick' })
  ).toHaveValue(1);

  await user.click(screen.getByRole('button', { name: 'Create poll' }));

  expect(onCreate).toHaveBeenCalledWith('Lunch?', ['Soup', 'Pizza'], false, 1);
});
