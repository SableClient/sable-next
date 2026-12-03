// @vitest-environment happy-dom

import { afterEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), isIos: vi.fn() }));

vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('./os.js', () => ({ isIos: mocks.isIos }));

import { trackTopBarInsets } from './safe-area';

const style = document.documentElement.style;

afterEach(() => {
  vi.clearAllMocks();
  for (const side of ['top', 'right', 'left']) style.removeProperty(`--top-bar-inset-${side}`);
});

test('a corner status column sets the top bar insets', async () => {
  mocks.isIos.mockReturnValue(true);
  mocks.invoke.mockResolvedValue([24, 144, 16]);

  const stop = trackTopBarInsets();
  await vi.waitFor(() => {
    expect(style.getPropertyValue('--top-bar-inset-right')).toBe('144px');
  });
  expect(style.getPropertyValue('--top-bar-inset-top')).toBe('24px');
  expect(style.getPropertyValue('--top-bar-inset-left')).toBe('16px');

  stop();
  expect(style.getPropertyValue('--top-bar-inset-right')).toBe('');
});

test('a regular screen leaves the insets unset', async () => {
  mocks.isIos.mockReturnValue(true);
  mocks.invoke.mockResolvedValue(null);

  trackTopBarInsets();
  await vi.waitFor(() => {
    expect(mocks.invoke).toHaveBeenCalledWith('top_bar_insets');
  });
  expect(style.getPropertyValue('--top-bar-inset-top')).toBe('');
});

test('other platforms never ask for the insets', () => {
  mocks.isIos.mockReturnValue(false);

  trackTopBarInsets();

  expect(mocks.invoke).not.toHaveBeenCalled();
});
