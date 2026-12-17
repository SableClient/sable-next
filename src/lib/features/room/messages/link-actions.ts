import { i18n } from '#lib/i18n.js';
import { copyText } from '#lib/platform/clipboard.js';
import { shareLink, sharesLinks } from '#lib/platform/files.js';
import { matrixLinkDestination, parseMatrixLink } from '#lib/rooms/matrix-link.js';
import { toasts } from '#lib/ui/toasts.svelte.js';

import type { MessageActions } from './message-menu-items';

export type LinkActions = Pick<MessageActions, 'linkDestination' | 'onCopyHref' | 'onShareHref'>;

export function linkActions(href: string, concealed = false): LinkActions {
  const matrix = concealed ? null : parseMatrixLink(href);
  return {
    linkDestination: matrix ? matrixLinkDestination(matrix) : undefined,
    onCopyHref: () => {
      void copyText(href)
        .then(() => toasts.info(i18n.t('timeline.linkCopied')))
        .catch(() => toasts.error(i18n.t('errors.copyFailed')));
    },
    onShareHref: sharesLinks()
      ? () => {
          void shareLink(href).catch((error: unknown) => {
            console.debug('[sable timeline] share dismissed', error);
          });
        }
      : undefined,
  };
}
