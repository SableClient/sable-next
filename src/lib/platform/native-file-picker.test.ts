// @vitest-environment happy-dom

import { beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  electronBridge: vi.fn(),
  isNativeMobile: vi.fn(),
  pickFiles: vi.fn(),
}));

vi.mock('./electron.js', () => ({ electronBridge: mocks.electronBridge }));
vi.mock('./os.js', () => ({ isNativeMobile: mocks.isNativeMobile }));
vi.mock('./files.js', () => ({ pickFiles: mocks.pickFiles }));

import { nativeFilePicker } from './native-file-picker.js';

function mount(accept = 'image/*', multiple = false) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.multiple = multiple;
  document.body.append(input);

  const detach = nativeFilePicker(input);
  const changes = vi.fn();
  input.addEventListener('change', changes);
  return { changes, detach, input };
}

function click(input: HTMLInputElement): MouseEvent {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  input.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  vi.clearAllMocks();
  document.body.replaceChildren();
  mocks.electronBridge.mockReturnValue(undefined);
  mocks.isNativeMobile.mockReturnValue(false);
});

test('native mobile opens the native picker and replays the change event', async () => {
  mocks.isNativeMobile.mockReturnValue(true);
  const file = new File(['png'], 'avatar.png', { type: 'image/png' });
  mocks.pickFiles.mockResolvedValue([file]);
  const { changes, input } = mount();

  const event = click(input);

  expect(event.defaultPrevented).toBe(true);
  expect(mocks.pickFiles).toHaveBeenCalledWith('image/*');
  await vi.waitFor(() => {
    expect(changes).toHaveBeenCalledOnce();
  });
  expect([...(input.files ?? [])]).toEqual([file]);
});

test('a second click while the native picker is open does not open it twice', () => {
  mocks.isNativeMobile.mockReturnValue(true);
  mocks.pickFiles.mockReturnValue(new Promise(() => {}));
  const { input } = mount();

  click(input);
  click(input);

  expect(mocks.pickFiles).toHaveBeenCalledOnce();
});
