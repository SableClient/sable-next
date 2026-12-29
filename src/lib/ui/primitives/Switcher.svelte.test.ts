import { fireEvent, render, screen } from '@testing-library/svelte';
import { expect, test, vi } from 'vitest';
import Switcher from './Switcher.svelte';

const items = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
];

test('changes one native radio selection and submits the selected form value', async () => {
  const onValueChange = vi.fn();
  const { container } = render(Switcher, {
    items,
    value: 'dark',
    label: 'Theme',
    name: 'theme',
    onValueChange,
  });
  const form = document.createElement('form');
  document.body.append(form);
  form.append(container);
  expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
  await fireEvent.click(screen.getByRole('radio', { name: 'Light' }));
  expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();
  expect(screen.getByRole('radio', { name: 'Dark' })).not.toBeChecked();
  expect(onValueChange).toHaveBeenCalledExactlyOnceWith('light');
  expect(new FormData(form).get('theme')).toBe('light');
  form.remove();
});
