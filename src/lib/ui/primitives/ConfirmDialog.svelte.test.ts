// @vitest-environment happy-dom

import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import ConfirmDialog from './ConfirmDialog.svelte';

test('reports a cancel', async () => {
  const user = userEvent.setup();
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  render(ConfirmDialog, {
    open: true,
    title: 'Remove',
    confirmLabel: 'Remove',
    onCancel,
    onConfirm,
  });

  await user.click(await screen.findByRole('button', { name: 'Cancel' }));

  expect(onCancel).toHaveBeenCalledOnce();
  expect(onConfirm).not.toHaveBeenCalled();
});

test('tells the owner of a one-way open prop that cancel closed it', async () => {
  const user = userEvent.setup();
  const onOpenChange = vi.fn();
  render(ConfirmDialog, { open: true, title: 'Remove', confirmLabel: 'Remove', onOpenChange });

  await user.click(await screen.findByRole('button', { name: 'Cancel' }));

  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
});

test('announces its description with the dialog', async () => {
  render(ConfirmDialog, {
    open: true,
    title: 'Remove',
    description: 'This cannot be undone.',
    confirmLabel: 'Remove',
  });

  expect(await screen.findByRole('dialog')).toHaveAccessibleDescription('This cannot be undone.');
});
