import type { RpcCode } from '#src/generated/protocol';
import { CoreError, isCoreError } from '#src/transport';
import { t } from '#lib/i18n.js';

export function bannedMessage(reason: string | null): string {
  return reason === null ? t('join.banned') : t('join.bannedReason', { reason });
}

export function isBanned(cause: unknown): boolean {
  return isCoreError(cause, 'banned');
}

export function joinErrorMessage(cause: unknown): string {
  return cause instanceof CoreError ? joinFailureMessage(cause.detail) : t('common.roomJoinFailed');
}

export function joinFailureMessage(failure: RpcCode): string {
  switch (failure.code) {
    case 'denied':
      return t('room.joinDenied');
    case 'banned':
      return bannedMessage(failure.reason);
    case 'unknown_room':
      return t('room.joinUnknownRoom');
    case 'rate_limited':
      return t('room.joinRateLimited');
    case 'unavailable':
      return t('common.homeserverUnavailable');
    default:
      return t('common.roomJoinFailed');
  }
}
