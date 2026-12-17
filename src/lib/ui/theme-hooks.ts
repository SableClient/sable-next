export const THEME_HOOK_ATTRIBUTE = 'data-sable';

export interface ThemeHook {
  name: string;
  marks: string;
}

export interface ThemeHookGroup {
  title: string;
  hooks: ThemeHook[];
}

export const THEME_HOOK_GROUPS: ThemeHookGroup[] = [
  {
    title: 'App shell',
    hooks: [
      { name: 'app-shell', marks: 'The root layout around navigation and the page' },
      { name: 'space-rail', marks: 'The rail of spaces, folders and destinations' },
      { name: 'room-list', marks: 'The room list beside the rail' },
      { name: 'room-list-item', marks: 'One room link in the room list' },
      { name: 'panel-header', marks: 'The header bar of a page or panel' },
      { name: 'toast-region', marks: 'The container that stacks toasts' },
    ],
  },
  {
    title: 'Room',
    hooks: [
      { name: 'room-view', marks: 'The open room: header, timeline and composer' },
      { name: 'room-header', marks: 'The room header, also a panel-header' },
      { name: 'timeline', marks: 'The list of timeline items' },
      { name: 'typing-indicator', marks: 'The typing notice under the timeline' },
      { name: 'composer', marks: 'The message composer' },
      { name: 'composer-field', marks: 'The editable field inside the composer' },
      { name: 'member-list', marks: 'The members panel' },
      { name: 'side-panel', marks: 'A room side panel such as threads, pins or search' },
    ],
  },
  {
    title: 'Messages',
    hooks: [
      { name: 'message', marks: 'One message row' },
      {
        name: 'message-body',
        marks: 'Everything under the header: reply preview, content, reactions',
      },
      { name: 'message-reactions', marks: 'The reaction chips of a message' },
      { name: 'message-actions', marks: 'The hover action bar of a message' },
      { name: 'message-thread-summary', marks: 'The thread summary button under a message' },
      { name: 'sender-name', marks: 'A sender display name, as text or as a button' },
    ],
  },
  {
    title: 'Settings',
    hooks: [
      { name: 'settings', marks: 'The settings dialog' },
      { name: 'settings-nav', marks: 'The settings category list' },
      { name: 'settings-content', marks: 'The open settings page' },
      { name: 'settings-section', marks: 'A titled group of settings' },
      { name: 'settings-row', marks: 'One setting' },
    ],
  },
  {
    title: 'Overlays',
    hooks: [
      { name: 'dialog', marks: 'A dialog surface, including settings and bottom sheets' },
      { name: 'dialog-backdrop', marks: 'The dimmed layer behind a dialog' },
      { name: 'bottom-sheet', marks: 'The body of a bottom sheet' },
      { name: 'menu', marks: 'A dropdown or context menu surface' },
      { name: 'menu-item', marks: 'One entry in a menu' },
      { name: 'tooltip', marks: 'The tooltip bubble' },
      { name: 'profile-card', marks: 'A user profile card' },
      { name: 'emote-board', marks: 'The emoji, sticker and GIF picker' },
    ],
  },
  {
    title: 'Controls',
    hooks: [
      { name: 'button', marks: 'A text button of any variant' },
      { name: 'icon-button', marks: 'A button that shows only an icon' },
      { name: 'text-input', marks: 'A single-line text field' },
      { name: 'text-area', marks: 'A multi-line text field' },
      { name: 'search-field', marks: 'A search field with its icon' },
      { name: 'select', marks: 'A select trigger' },
      { name: 'switch', marks: 'A toggle switch' },
      { name: 'slider', marks: 'A slider' },
      { name: 'avatar', marks: 'A user, room or space avatar' },
      { name: 'unread-badge', marks: 'An unread or mention count badge' },
    ],
  },
];

export const THEME_HOOKS: ReadonlySet<string> = new Set(
  THEME_HOOK_GROUPS.flatMap((group) => group.hooks.map((hook) => hook.name))
);

export interface ThemeProperties {
  prefix: string;
  marks: string;
}

export const THEME_PROPERTY_GROUPS: ThemeProperties[] = [
  { prefix: '--bg-', marks: 'Page background colors' },
  { prefix: '--surface-', marks: 'Panels, menus and cards' },
  { prefix: '--surface-var-', marks: 'Inset areas and inputs on a surface' },
  { prefix: '--primary-', marks: 'Accent colors and selected states' },
  { prefix: '--sec-', marks: 'Secondary accent colors' },
  { prefix: '--success-', marks: 'Positive states' },
  { prefix: '--warn-', marks: 'Warning states' },
  { prefix: '--crit-', marks: 'Destructive and error states' },
  { prefix: '--radius', marks: 'Corner rounding: --radius, --radius-outer, --radius-inner' },
  { prefix: '--radii-', marks: 'The rounding scale' },
  { prefix: '--space-', marks: 'The spacing scale' },
  { prefix: '--font-family', marks: 'Typefaces: --font-family and --font-family-mono' },
  { prefix: '--font-size-', marks: 'The type scale' },
  { prefix: '--shadow-', marks: 'Shadow color and elevations' },
  { prefix: '--border-width', marks: 'Border thickness' },
  { prefix: '--avatar-size-', marks: 'Avatar sizes' },
  { prefix: '--control-height-', marks: 'Heights of buttons and inputs' },
  { prefix: '--motion-', marks: 'Transition durations' },
];
