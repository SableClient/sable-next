import { watchDeepLinks } from '#lib/platform/watch-deep-links.js';
import { matrixLinkPath } from './permalink';

export function watchMatrixLinks(open: (path: string) => void): () => void {
  return watchDeepLinks(matrixLinkPath, open, '[sable deep-link] subscribing failed');
}
