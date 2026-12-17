import { EventEmitter } from 'node:events';
import type {
  BrowserWindow,
  ContextMenuParams,
  MenuItem,
  MenuItemConstructorOptions,
} from 'electron';
import { beforeEach, expect, test, vi } from 'vitest';

const { buildFromTemplate, popup, writeText } = vi.hoisted(() => ({
  buildFromTemplate: vi.fn<(template: MenuItemConstructorOptions[]) => { popup: () => void }>(),
  popup: vi.fn(),
  writeText: vi.fn(() => Promise.resolve()),
}));

vi.mock('electron', () => ({ Menu: { buildFromTemplate }, clipboard: { writeText } }));

import { registerContextMenu } from './context-menu';

beforeEach(() => {
  vi.clearAllMocks();
  buildFromTemplate.mockReturnValue({ popup });
});

function setup() {
  const webContents = Object.assign(new EventEmitter(), { replaceMisspelling: vi.fn() });
  const window = { webContents } as unknown as BrowserWindow;
  registerContextMenu(window);
  return { webContents, window };
}

const APP_URL = 'sable-app://app/space/!space:example.org/lobby';

const editFlags: ContextMenuParams['editFlags'] = {
  canUndo: false,
  canRedo: false,
  canCut: false,
  canCopy: false,
  canPaste: true,
  canDelete: false,
  canSelectAll: false,
  canEditRichly: true,
};

test('opens a native edit menu for an empty composer with paste available', () => {
  const { webContents, window } = setup();
  webContents.emit('context-menu', {}, { isEditable: true, editFlags, dictionarySuggestions: [] });
  expect(buildFromTemplate).toHaveBeenCalledWith([
    { role: 'undo', enabled: false },
    { role: 'redo', enabled: false },
    { type: 'separator' },
    { role: 'cut', enabled: false },
    { role: 'copy', enabled: false },
    { role: 'paste', enabled: true },
    { type: 'separator' },
    { role: 'selectAll', enabled: false },
  ]);
  expect(popup).toHaveBeenCalledWith({ window });
});

test('updates available actions when text is selected and the clipboard is empty', () => {
  const { webContents } = setup();
  webContents.emit('context-menu', {}, { isEditable: true, editFlags, dictionarySuggestions: [] });
  webContents.emit(
    'context-menu',
    {},
    {
      isEditable: true,
      dictionarySuggestions: [],
      editFlags: {
        ...editFlags,
        canUndo: true,
        canRedo: true,
        canCut: true,
        canCopy: true,
        canPaste: false,
        canSelectAll: true,
      },
    }
  );
  expect(buildFromTemplate).toHaveBeenLastCalledWith([
    { role: 'undo', enabled: true },
    { role: 'redo', enabled: true },
    { type: 'separator' },
    { role: 'cut', enabled: true },
    { role: 'copy', enabled: true },
    { role: 'paste', enabled: false },
    { type: 'separator' },
    { role: 'selectAll', enabled: true },
  ]);
});

test('shows nothing for plain content without a selection or link', () => {
  const { webContents } = setup();
  webContents.emit(
    'context-menu',
    {},
    { isEditable: false, editFlags, linkURL: '', pageURL: APP_URL, selectionText: '' }
  );
  expect(buildFromTemplate).not.toHaveBeenCalled();
  expect(popup).not.toHaveBeenCalled();
});

test('offers copying the selection and the link the app left to the native menu', () => {
  const { webContents, window } = setup();
  webContents.emit(
    'context-menu',
    {},
    {
      isEditable: false,
      editFlags,
      linkURL: 'matrix:r/sable:example.org',
      pageURL: APP_URL,
      selectionText: 'example',
    }
  );

  const template: MenuItemConstructorOptions[] = buildFromTemplate.mock.calls[0][0];
  expect(template).toMatchObject([{ role: 'copy' }, { label: 'Copy Link' }]);
  template[1].click?.({} as MenuItem, window, {});
  expect(writeText).toHaveBeenCalledWith('matrix:r/sable:example.org');
  expect(popup).toHaveBeenCalledWith({ window });
});

test('replaces a misspelled word with the chosen suggestion', () => {
  const { webContents, window } = setup();
  webContents.emit(
    'context-menu',
    {},
    {
      isEditable: true,
      editFlags,
      dictionarySuggestions: ['spelling', 'spieling'],
    }
  );

  const template: MenuItemConstructorOptions[] = buildFromTemplate.mock.calls[0][0];
  expect(template.slice(0, 4)).toMatchObject([
    { label: 'spelling' },
    { label: 'spieling' },
    { type: 'separator' },
    { role: 'undo', enabled: false },
  ]);
  for (const [index, suggestion] of ['spelling', 'spieling'].entries()) {
    template[index].click?.({} as MenuItem, window, {});
    expect(webContents.replaceMisspelling).toHaveBeenNthCalledWith(index + 1, suggestion);
  }
});

test('leaves links into the app itself to the app', () => {
  const { webContents } = setup();
  webContents.emit(
    'context-menu',
    {},
    {
      isEditable: false,
      editFlags,
      linkURL: 'sable-app://app/inbox?tab=invites',
      pageURL: APP_URL,
      selectionText: '',
    }
  );
  expect(buildFromTemplate).not.toHaveBeenCalled();
});
