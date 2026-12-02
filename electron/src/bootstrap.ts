import { join } from 'node:path';
import { app } from 'electron';

import { payloadUpdatesSupported } from './install-method';
import {
  payloadRoot,
  readShellId,
  rejectPayload,
  selectPayload,
  type Payload,
} from './payload-store';
import { relaunchOptions } from './relaunch';

declare const __SABLE_IDENTIFIER__: string;

const root = payloadRoot(
  app.getPath('appData'),
  process.env.SABLE_IDENTIFIER ?? __SABLE_IDENTIFIER__
);
function select(): Payload | undefined {
  try {
    return payloadUpdatesSupported()
      ? selectPayload(root, readShellId(app.getAppPath()), app.getVersion())
      : undefined;
  } catch (error) {
    console.error('[sable payload] selection failed', error);
    return undefined;
  }
}

const payload = select();
(globalThis as { __sablePayload?: Payload }).__sablePayload = payload;

if (payload) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require(join(payload.dir, 'app', 'main.cjs'));
  } catch (error) {
    console.error('[sable payload] failed to start', payload.version, error);
    try {
      rejectPayload(root);
    } catch (rejectError) {
      console.error('[sable payload] could not reject', rejectError);
    }
    app.relaunch(relaunchOptions(process.argv, process.env.APPIMAGE));
    app.exit(1);
  }
} else {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require(join(__dirname, 'main.cjs'));
}
