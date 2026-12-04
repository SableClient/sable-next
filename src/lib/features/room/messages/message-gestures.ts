import EmojiIcon from 'phosphor-svelte/lib/SmileyIcon';
import UsersIcon from 'phosphor-svelte/lib/UsersIcon';

import type { MessageSwipeAction } from '#lib/settings/definitions.js';

import { messageMenuRows, type MessageActions, type MessageMenuRow } from './message-menu-items';

export type MessageGesture = Pick<MessageMenuRow, 'icon' | 'mirrored' | 'run'>;

export interface MessageGestureContext {
  actions: MessageActions;
  reaction: string;
  onMembers?: () => void;
}

export function messageGesture(
  action: MessageSwipeAction,
  { actions, reaction, onMembers }: MessageGestureContext
): MessageGesture | undefined {
  switch (action) {
    case 'none':
      return undefined;
    case 'members':
      return onMembers && { icon: UsersIcon, run: onMembers };
    case 'react': {
      const { onReact } = actions;
      return (
        onReact && {
          icon: EmojiIcon,
          run: () => {
            onReact(reaction);
          },
        }
      );
    }
    default:
      return messageMenuRows(actions).find((row) => row.key === action);
  }
}
