// @vitest-environment happy-dom
import { render, screen } from '@testing-library/svelte';
import { userEvent } from '@testing-library/user-event';
import { tick } from 'svelte';
import { beforeEach, expect, test, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: vi.fn() }));
vi.mock('@tauri-apps/plugin-os', () => ({ type: vi.fn() }));
import { invoke, isTauri } from '@tauri-apps/api/core';
import { type as osType } from '@tauri-apps/plugin-os';
import AppIconSettings from './AppIconSettings.svelte';

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(osType).mockReturnValue('android');
  vi.mocked(invoke).mockImplementation((command) => {
    if (command === 'plugin:app-icon|get_available_icons')
      return Promise.resolve(['propeller', 'pride']);
    if (command === 'plugin:app-icon|get_current_icon') return Promise.resolve('pride');
    return Promise.resolve(undefined);
  });
});
const user = userEvent.setup();

const selectorTrigger = () => screen.getByRole('combobox', { name: 'App icon' });

async function setup(): Promise<HTMLElement> {
  render(AppIconSettings);
  return screen.findByRole('combobox', { name: 'App icon' });
}

async function options(trigger: HTMLElement): Promise<HTMLElement[]> {
  await user.click(trigger);
  await vi.waitFor(() => {
    expect(screen.getAllByRole('option')).toHaveLength(3);
  });
  return screen.getAllByRole('option');
}

test('reads the installed icon without changing it, then restores default with null', async () => {
  const trigger = await setup();
  expect(trigger).toHaveTextContent('Pride');
  expect(invoke).toHaveBeenCalledTimes(2);
  const choices = await options(trigger);
  expect(choices.every((choice) => choice.querySelector('.select-item-image') !== null)).toBe(true);
  expect(choices[0].querySelector('.app-icon-image-android')).not.toBeNull();
  await user.click(choices[0]);
  await vi.waitFor(() => {
    expect(invoke).toHaveBeenCalledWith('plugin:app-icon|set_icon', {
      request: { icon: null },
    });
  });
  await tick();
  expect(trigger).toHaveTextContent('Default');
});

test('keeps the confirmed icon on failure and allows retry', async () => {
  const trigger = await setup();
  const choices = await options(trigger);
  vi.mocked(invoke).mockRejectedValueOnce(new Error('native failure'));
  await user.click(choices[1]);
  await vi.waitFor(() => {
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
  expect(selectorTrigger()).toHaveTextContent('Pride');
  vi.mocked(invoke).mockResolvedValueOnce(undefined);
  const retryChoices = await options(selectorTrigger());
  await user.click(retryChoices[1]);
  await vi.waitFor(() => {
    expect(selectorTrigger()).toHaveTextContent('Propeller');
  });
  expect(invoke).toHaveBeenLastCalledWith('plugin:app-icon|set_icon', {
    request: { icon: 'propeller' },
  });
});
