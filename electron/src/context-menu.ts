import {
  clipboard,
  Menu,
  type BrowserWindow,
  type ContextMenuParams,
  type MenuItemConstructorOptions,
} from 'electron';

function editMenu(
  window: BrowserWindow,
  { editFlags, dictionarySuggestions }: ContextMenuParams
): MenuItemConstructorOptions[] {
  const suggestions: MenuItemConstructorOptions[] = dictionarySuggestions.map((suggestion) => ({
    label: suggestion,
    click: () => {
      window.webContents.replaceMisspelling(suggestion);
    },
  }));
  if (suggestions.length > 0) suggestions.push({ type: 'separator' });
  return [
    ...suggestions,
    { role: 'undo', enabled: editFlags.canUndo },
    { role: 'redo', enabled: editFlags.canRedo },
    { type: 'separator' },
    { role: 'cut', enabled: editFlags.canCut },
    { role: 'copy', enabled: editFlags.canCopy },
    { role: 'paste', enabled: editFlags.canPaste },
    { type: 'separator' },
    { role: 'selectAll', enabled: editFlags.canSelectAll },
  ];
}

function siteOf(url: string): string {
  const { protocol, host } = new URL(url);
  return `${protocol}//${host}`;
}

function isExternalLink(linkURL: string, pageURL: string): boolean {
  if (linkURL === '') return false;
  try {
    return siteOf(linkURL) !== siteOf(pageURL);
  } catch {
    return false;
  }
}

function readMenu({
  linkURL,
  pageURL,
  selectionText,
}: ContextMenuParams): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = [];
  if (selectionText.trim() !== '') items.push({ role: 'copy' });
  if (isExternalLink(linkURL, pageURL)) {
    items.push({
      label: 'Copy Link',
      click: () => {
        clipboard.writeText(linkURL).catch((error: unknown) => {
          console.warn('[sable electron] link copy failed', error);
        });
      },
    });
  }
  return items;
}

export function registerContextMenu(window: BrowserWindow): void {
  window.webContents.on('context-menu', (_event, params) => {
    const template = params.isEditable ? editMenu(window, params) : readMenu(params);
    if (template.length > 0) Menu.buildFromTemplate(template).popup({ window });
  });
}
