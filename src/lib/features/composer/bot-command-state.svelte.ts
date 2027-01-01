import type { CoreClient } from '#lib/core/client.svelte.js';
import {
  readBotCommand,
  writeBotCommand,
  type BotCommandDraft,
} from '#lib/composer/composer-drafts.svelte.js';
import { serverNameOf } from '#lib/matrix-id.js';
import type { RoomList } from '#lib/rooms/room-list.svelte.js';
import { preferences } from '#lib/settings/preferences.svelte.js';

import {
  ADMIN_PREFIX,
  adminBot,
  adminBotCommands,
  adminCommandTree,
  adminScope,
} from './admin-commands';
import {
  draftsFromText,
  matchBotCommand,
  prefillDrafts,
  type ArgumentDrafts,
  type BotCommand,
} from './bot-commands';
import type { ComposerSources } from './composer-sources.svelte';

interface BotCommandOptions {
  roomId: () => string;
  draftKey: () => string;
  enabled: () => boolean;
}

export class BotCommandState {
  readonly adminRoom = $derived.by(() =>
    preferences.botCommands
      ? adminScope(this.options.roomId(), this.roomList.rooms, this.core.session?.user_id)
      : null
  );
  readonly admin = $derived.by(() => (this.sources.continuwuity ? this.adminRoom : null));
  readonly adminPrefix = $derived(
    this.admin === 'escaped' ? `\\${ADMIN_PREFIX} ` : `${ADMIN_PREFIX} `
  );
  readonly #enabled = $derived.by(() => this.options.enabled());
  readonly #offered = $derived.by(() => (this.#enabled ? this.sources.botCommands : []));
  readonly #serverBot = $derived.by(() =>
    this.admin === 'adminRoom' && this.core.session ? adminBot(this.core.session.user_id) : null
  );
  readonly #advertised = $derived(
    this.#offered.filter((command) => command.sender === this.#serverBot)
  );
  readonly server = $derived.by(() => {
    if (this.#advertised.length > 0) return this.#advertised;
    const { adminCommands } = this.sources;
    if (!this.#enabled || !this.admin || !adminCommands || !this.core.session) return [];
    return adminBotCommands(adminCommands, adminBot(this.core.session.user_id), this.admin);
  });
  readonly slash = $derived(this.#offered.filter((command) => command.sender !== this.#serverBot));
  readonly adminTree = $derived.by(() =>
    this.#advertised.length > 0 ? adminCommandTree(this.#advertised) : this.sources.adminCommands
  );
  active = $derived.by(() => readBotCommand(this.options.draftKey(), this.#accountId()) ?? null);

  #picked: { key: string; command: BotCommand } | null = null;

  constructor(
    private readonly core: CoreClient,
    private readonly roomList: RoomList,
    private readonly sources: ComposerSources,
    private readonly options: BotCommandOptions
  ) {}

  #accountId(): string {
    return this.core.session?.account_id ?? '';
  }

  #store(command: BotCommandDraft | null): void {
    this.active = command;
    writeBotCommand(this.options.draftKey(), command, this.#accountId());
  }

  open(command: BotCommand, args: string, prefix: string, filled: ArgumentDrafts = {}): void {
    const drafts = $state({ ...draftsFromText(command, args), ...filled });
    this.#store({ command, drafts, prefix });
    void prefillDrafts(command, drafts, serverNameOf(this.core.session?.user_id ?? ''));
    void this.sources.loadMembers();
  }

  close(): void {
    this.#store(null);
  }

  pick(command: BotCommand): void {
    this.#picked = { key: this.options.draftKey(), command };
  }

  match(text: string): { command: BotCommand; args: string; prefix: string } | null {
    const picked = this.#picked?.key === this.options.draftKey() ? this.#picked.command : undefined;
    const typed = text.startsWith('/')
      ? { prefix: '/', commands: picked ? [picked, ...this.slash] : this.slash }
      : { prefix: this.adminPrefix, commands: this.server };
    const matched = matchBotCommand(text.slice(typed.prefix.length), typed.commands);
    if (!matched) return null;
    this.#picked = null;
    return { ...matched, prefix: typed.prefix };
  }
}
