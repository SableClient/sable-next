import type { Rpc } from '#src/generated/protocol';

const CUSTOM_REACTIONS_EVENT = 'moe.sable.call_reactions';

export type CustomReaction = {
  name: string;
  emoji: string;
  url: string;
};

type Content = Record<string, unknown> & { reactions?: unknown };
type AccountRpc = Pick<Rpc, 'account'>;

function isCustomReaction(entry: unknown): entry is CustomReaction {
  if (typeof entry !== 'object' || entry === null) return false;
  const { name, emoji, url } = entry as Record<string, unknown>;
  return (
    typeof name === 'string' &&
    typeof emoji === 'string' &&
    emoji.trim() !== '' &&
    typeof url === 'string' &&
    url.startsWith('mxc://')
  );
}

function parseCustomReactions(content: unknown): CustomReaction[] {
  const reactions = (content as Content | null)?.reactions;
  return Array.isArray(reactions) ? reactions.filter(isCustomReaction) : [];
}

export class CustomReactions {
  list = $state.raw<CustomReaction[]>([]);
  readonly #rpc: AccountRpc;

  constructor(rpc: AccountRpc) {
    this.#rpc = rpc;
  }

  async load(): Promise<void> {
    this.list = parseCustomReactions(
      await this.#rpc.account.data({ event_type: CUSTOM_REACTIONS_EVENT })
    );
  }

  add(reaction: CustomReaction): Promise<void> {
    return this.#update((reactions) => [...reactions, reaction]);
  }

  remove(url: string): Promise<void> {
    return this.#update((reactions) =>
      reactions.filter((entry) => !isCustomReaction(entry) || entry.url !== url)
    );
  }

  async #update(change: (reactions: unknown[]) => unknown[]): Promise<void> {
    const content = ((await this.#rpc.account.data({ event_type: CUSTOM_REACTIONS_EVENT })) ??
      {}) as Content;
    const current: unknown[] = Array.isArray(content.reactions) ? content.reactions : [];
    const next = { ...content, reactions: change(current) };
    await this.#rpc.account.setData({ event_type: CUSTOM_REACTIONS_EVENT, content: next });
    this.list = parseCustomReactions(next);
  }
}
