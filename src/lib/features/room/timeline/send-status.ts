import type { SendStateView } from '#src/generated/protocol';

export type SendStatus = 'sending' | 'retrying' | 'failed' | 'sent';

export function sendStatus(state: SendStateView | null, accountLocked: boolean): SendStatus | null {
  switch (state?.status) {
    case undefined:
      return null;
    case 'sending':
      return 'sending';
    case 'sent':
      return 'sent';
    case 'failed':
      return state.recoverable && state.blocked === null && !accountLocked ? 'retrying' : 'failed';
  }
}
