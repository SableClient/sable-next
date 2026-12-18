# Plugins

How plugins add features to Sable without reaching credentials or sending anything outside the
spec. This is a proposal, nothing is implemented yet.

Plugins are installed by users from a reviewed catalog in Settings → Plugins. Quick CSS and the
[theme hooks](theming.md) stay the way to change how Sable looks.

## What a plugin can do

A plugin only gets actions the Sable UI already offers, and the core builds every outgoing event
with the code it uses for them. Whatever a plugin sends renders in any other client.

- Send `m.room.message` text, notices and emotes. `formatted` is sanitised to the spec's HTML
  subset and `body` stays a plain fallback.
- Reply and post in threads through `m.relates_to`, react with `m.annotation`, send polls
  (MSC3381) and locations.
- Rewrite a draft before it is sent. The result is checked again as an `m.room.message`, and a
  draft that fails the check, or takes longer than 150 ms, is sent unchanged.
- Show a decoration under a message, such as a translation or a badge. It stays on the device.
- Open a panel through the widget API (MSC2762), with capabilities approved by the widget prompt.
- Keep settings and small values in its own account data event, `moe.sable.plugin.<id>`.

A plugin can't send custom event types, raw events or state events, render event types other
clients don't know, read other account data, or touch `auth`, `session`, `encryption`, recovery,
verification, sealed account data, push rules, receipts, typing or presence.

## Permissions

A plugin lists its permissions in its manifest, and the install screen shows them as:

| Permission         | Shown as                             |
| ------------------ | ------------------------------------ |
| `rooms.read`       | See the names and list of your rooms |
| `messages.read`    | Read messages in your rooms          |
| `messages.send`    | Send messages as you                 |
| `messages.react`   | React to messages as you             |
| `composer.rewrite` | Change a message before you send it  |
| `net:<origin>`     | Connect to `<origin>`                |

`messages.*` can be limited to chosen rooms. An update that adds a permission waits until the user
accepts it. Installed plugins, grants and settings sync with the account.

## Runtime

- Each plugin runs in its own Web Worker. It has no DOM, and a slow plugin can't stall the
  timeline. `worker-src 'self' blob:` is already in the CSP of every shell.
- Inside the worker, plugin code runs in QuickJS compiled to wasm (`quickjs-emscripten`). The
  guest starts with no host globals and only sees the SDK functions the host injects. `connect-src`
  allows any `https:` origin, so this is what stops a plugin that reads messages from sending them
  elsewhere. Network access goes through `sable.net.fetch`, which the host checks against the
  manifest's `net:` origins.
- QuickJS only needs `'wasm-unsafe-eval'`, which the CSP already has. SES needs `'unsafe-eval'`
  because the shim uses direct `eval` to build compartments, and blob workers inherit the page's
  CSP.
- Each plugin has its own QuickJS runtime with `setMemoryLimit` and an interrupt handler that
  enforces the time budget. `worker.terminate()` is the fallback when a host call hangs.
- Grants are enforced in sable-core by a `plugins` RPC namespace: a feed of messages, typing and
  membership filtered to the rooms a plugin may see, and the senders listed above. This holds the
  same for the wasm, native and ws-server transports.
- The SDK has its own types mapped from the generated views, never `Rpc` or `CoreEvent`, so core
  changes don't break plugins.
- Nothing runs per timeline row. Decorations are pushed by event id and cached.
- A plugin that throws on activation or exceeds its time or memory budget is disabled with a toast.
  After two failed starts in a row, Sable starts once with every plugin disabled.
- The core rate-limits sends and reactions per plugin, so a plugin looping on `messages.send`
  can't flood a room.

## Manifest

```json
{
  "id": "com.example.translate",
  "name": "Translate",
  "version": "1.2.0",
  "sdk": "^1.0.0",
  "main": "plugin.js",
  "permissions": ["messages.read", "net:https://api-free.deepl.com"],
  "activation": ["onCommand:translate.message", "onSlash:tr"],
  "contributes": {
    "messageActions": [
      { "id": "translate.message", "title": "%action.translate%", "icon": "languages" }
    ],
    "slashCommands": [{ "name": "tr", "description": "%slash.tr%", "args": "<lang> <text>" }],
    "settings": [
      { "key": "targetLang", "type": "string", "default": "en", "title": "%setting.lang%" }
    ],
    "shortcuts": [{ "command": "translate.message", "default": "Mod+Shift+T" }]
  },
  "locales": { "en": "locales/en.json" }
}
```

Contributions show in menus, the slash command list and settings before the plugin's code loads.
The plugin starts on its first activation event. Setting types are `boolean`, `string`, `number`
and `choice`, rendered with the settings components.

Built-in slash commands and shortcuts win. Slash names the model crate doesn't know fall through to
the plugin registry. Plugin shortcuts are namespaced `plugin:<id>.<command>` and go through the
same conflict check as the built-in ones.

## SDK

`@sable/plugin-sdk`. The permission a call needs is in its comment.

```ts
export function definePlugin(plugin: Plugin): Plugin;

export interface Plugin {
  activate(ctx: PluginContext): void | Promise<void>;
  deactivate?(): void | Promise<void>;
}

export interface Disposable {
  dispose(): void;
}

export interface PluginContext {
  readonly plugin: { id: string; version: string };
  readonly account: { userId: string };
  readonly rooms: RoomsApi;
  readonly messages: MessagesApi;
  readonly events: EventsApi;
  readonly commands: CommandsApi;
  readonly composer: ComposerApi;
  readonly ui: UiApi;
  readonly settings: SettingsApi;
  readonly storage: StorageApi;
  readonly net: NetApi;
  readonly i18n: I18nApi;
  /** Disposed on deactivate, account switch and uninstall. */
  readonly subscriptions: Disposable[];
}

export interface Room {
  id: string;
  name: string;
  isDirect: boolean;
  isEncrypted: boolean;
}

export interface Message {
  eventId: string;
  roomId: string;
  sender: string;
  timestamp: number;
  kind: 'text' | 'notice' | 'emote' | 'image' | 'file' | 'audio' | 'video' | 'location' | 'poll';
  body: string;
  formatted: string | null;
  threadRoot: string | null;
}

/** rooms.read */
export interface RoomsApi {
  list(): Promise<Room[]>;
  get(roomId: string): Promise<Room | null>;
  active(): Promise<Room | null>;
  onActiveChanged(listener: (room: Room | null) => void): Disposable;
}

export interface MessagesApi {
  /** messages.read */
  get(roomId: string, eventId: string): Promise<Message | null>;
  /** messages.read */
  history(roomId: string, options?: { before?: string; limit?: number }): Promise<Message[]>;
  /** messages.send */
  send(roomId: string, message: OutgoingMessage): Promise<string>;
  /** messages.send */
  sendPoll(roomId: string, poll: OutgoingPoll): Promise<string>;
  /** messages.react */
  react(roomId: string, eventId: string, key: string): Promise<void>;
}

export interface OutgoingMessage {
  kind?: 'text' | 'notice' | 'emote';
  body: string;
  formatted?: string;
  replyTo?: string;
  threadRoot?: string;
}

export interface OutgoingPoll {
  question: string;
  answers: string[];
  disclosed?: boolean;
}

/** messages.read, limited to the rooms the user allowed */
export interface EventsApi {
  onMessage(filter: { rooms?: string[] }, listener: (message: Message) => void): Disposable;
  onTyping(listener: (roomId: string, userIds: string[]) => void): Disposable;
}

export interface CommandsApi {
  register(id: string, run: () => void | Promise<void>): Disposable;
  registerSlash(name: string, run: (args: string, room: Room) => Promise<SlashResult>): Disposable;
  registerMessageAction(id: string, run: (message: Message) => void | Promise<void>): Disposable;
}

export type SlashResult =
  | { kind: 'send'; message: OutgoingMessage }
  | { kind: 'insert'; text: string }
  | { kind: 'done'; notice?: string }
  | { kind: 'error'; message: string };

/** composer.rewrite */
export interface ComposerApi {
  onBeforeSend(
    rewrite: (draft: OutgoingMessage, room: Room) => OutgoingMessage | Promise<OutgoingMessage>
  ): Disposable;
}

export interface UiApi {
  toast(message: string, options?: { tone?: 'info' | 'success' | 'error' }): void;
  confirm(options: { title: string; body: string; confirm: string }): Promise<boolean>;
  prompt(options: { title: string; placeholder?: string; value?: string }): Promise<string | null>;
  decorate(
    eventId: string,
    decoration: { below?: string; badge?: { label: string; tone?: 'neutral' | 'accent' } }
  ): Disposable;
  openPanel(url: string, options?: { roomId?: string; title?: string }): Promise<Disposable>;
}

export interface SettingsApi {
  get<T>(key: string): T;
  onChange(key: string, listener: (value: unknown) => void): Disposable;
}

export interface StorageApi {
  /** This device and account, size-capped */
  local: KeyValue;
  /** moe.sable.plugin.<id> account data, small values only */
  synced: KeyValue;
}

export interface KeyValue {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

/** net:<origin> */
export interface NetApi {
  fetch(
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array }
  ): Promise<{
    status: number;
    headers: Record<string, string>;
    text(): Promise<string>;
    json(): Promise<unknown>;
  }>;
}

export interface I18nApi {
  readonly locale: string;
  t(key: string, values?: Record<string, string>): string;
}
```

A test generates the SDK reference from these types, like the theme hooks in `theming.md`.
Removing or changing anything updates that document. After 1.0, minor versions only add, and a
plugin's `sdk` range decides whether it loads.

## Catalog

`SableClient/plugins` holds `catalog.json`: each plugin's manifest, bundle URL, sha256, source
URL, age rating and screenshots, and the revoked plugin ids. The file is signed, and Sable checks
it against a key built into the app before reading it, so a compromised repository or host can't
ship code. Sable refuses a bundle whose hash doesn't match and disables revoked plugins on the next
catalog check. Sideloading from a URL is under Developer tools.

A plugin is listed only if its source is published and the bundle builds from it, so reviewers
read the code that ships. Plugins are free, and none is rated above the app. Each plugin has a page
on sable.moe with a report button.

Deployments set these in `config.json`, lockable like other defaults:

- `plugins.enabled`: turns plugins off.
- `plugins.allowlist`: the only plugin ids that can be installed.
- `plugins.catalogUrl`, `plugins.catalogKey`: another catalog and the key its file is signed with.

## iOS

Guideline 2.5.2 forbids downloaded code that changes the app, and 4.7 allows JavaScript plug-ins
under conditions. How the design meets them:

- 4.7.1: plugins follow the privacy rules, the catalog page has a report button and revocation,
  and nothing is sold outside in-app purchase because plugins are free.
- 4.7.2: the SDK exposes no native platform API. Haptics, notifications, files and the like stay
  out of it.
- 4.7.3: every plugin asks for its own permissions, and there is no grant covering all plugins.
- 4.7.4: the sable.moe catalog pages are the index, with a universal link to each plugin.
- 4.7.5: the catalog refuses plugins rated above the app, so there is nothing to age-gate.

## Rollout

1. Plugin host, worker sandbox, manifest, commands, slash commands, message actions, toasts,
   dialogs, settings and storage. Sideloading only.
2. The core `plugins` namespace with rate limits, install and permission screens, the signed
   catalog and its sable.moe pages, sync, updates and the deployment keys.
3. Decorations, `onBeforeSend` and widget panels.

## Open questions

- QuickJS startup time and memory per plugin on a low-end Android device.
- The SDK licence. The FSF treats a program and plugins that exchange complex data as one
  program, so the worker boundary doesn't settle AGPL. A permissive licence (MIT or Apache-2.0)
  for the new SDK package is possible. A plugin exception on the app needs every copyright holder
  to agree, which DCO without a CLA makes hard.
- Encrypted rooms. `messages.read` with any `net:` permission lets decrypted messages leave the
  device. They could be excluded unless the user grants a separate permission.
- Whether a plugin installed on another device and synced to iOS needs consent again there under
  4.7.3.
