import type { MemberView } from '#src/generated/protocol';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { roomPacks } from '#lib/emoji/room-packs.js';

import { loadAdminCommands, type AdminCommand } from './admin-commands';
import type { BotCommand } from './bot-commands';
import type { PackEmote } from './suggestions';

interface SourcesOptions {
  roomId: () => string;
  roomMembers: () => readonly MemberView[] | undefined;
  botCommandsEnabled: () => boolean;
}

export class ComposerSources {
  loadedMembers = $state.raw<MemberView[]>([]);
  botCommands = $state.raw<BotCommand[]>([]);
  adminCommands = $state.raw<readonly AdminCommand[] | null>(null);
  continuwuity = $state(false);
  #serverSoftwareLoaded = false;

  #loadedMembersFor = $state<string | null>(null);
  #emotesFor = $state<string | null>(null);
  #loadedBotCommandsFor = $state<string | null>(null);
  #botCommandsFor: string | null = null;

  readonly emotes: PackEmote[] = $derived.by(() => {
    const roomId = this.options.roomId();
    if (this.#emotesFor !== roomId) return [];
    return roomPacks(this.core, roomId).packs.flatMap((pack) =>
      pack.images
        .filter((image) => image.usage.includes('emoticon'))
        .map((image) => ({ ...image, pack }))
    );
  });

  constructor(
    private readonly core: CoreClient,
    private readonly options: SourcesOptions
  ) {}

  forgetBotCommands(): void {
    this.#loadedBotCommandsFor = null;
    this.#botCommandsFor = null;
    this.botCommands = [];
  }

  async loadAdminCatalog(): Promise<void> {
    if (this.adminCommands) return;
    try {
      this.adminCommands = await loadAdminCommands();
    } catch (error) {
      console.warn('[sable composer] loading admin commands failed', error);
    }
  }

  async loadServerSoftware(): Promise<void> {
    if (this.#serverSoftwareLoaded) return;
    this.#serverSoftwareLoaded = true;
    try {
      const info = await this.core.rpc.session.homeserverInfo();
      this.continuwuity = info.server?.name?.toLowerCase() === 'continuwuity';
    } catch (error) {
      console.debug('[sable composer] homeserver software unavailable', error);
      this.#serverSoftwareLoaded = false;
    }
  }

  async loadMembers(): Promise<void> {
    if (this.options.roomMembers()?.length || this.#loadedMembersFor === this.options.roomId()) {
      return;
    }
    const roomId = this.options.roomId();
    this.#loadedMembersFor = roomId;
    try {
      this.loadedMembers = await this.core.rpc.members.list({ room_id: roomId, memberships: [] });
    } catch (error) {
      console.warn('[sable composer] loading room members failed', error);
      this.#loadedMembersFor = null;
    }
  }

  loadEmotes(): void {
    const roomId = this.options.roomId();
    this.#emotesFor = roomId;
    roomPacks(this.core, roomId).retry();
  }

  async loadBotCommands(): Promise<void> {
    if (
      !this.options.botCommandsEnabled() ||
      this.#loadedBotCommandsFor === this.options.roomId()
    ) {
      return;
    }
    const target = this.options.roomId();
    this.#loadedBotCommandsFor = target;
    if (this.#botCommandsFor !== target) this.botCommands = [];
    try {
      const commands = await this.core.rpc.room_state.botCommands({ room_id: target });
      if (this.options.roomId() !== target) return;
      this.#botCommandsFor = target;
      this.botCommands = commands;
    } catch (error) {
      console.debug('[sable composer] bot commands unavailable', error);
      if (this.#loadedBotCommandsFor === target) this.#loadedBotCommandsFor = null;
    }
  }
}
