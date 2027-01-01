import { electronBridge } from './electron.js';
import { isAndroid } from './os.js';

export function supportsNetworkProxy(): boolean {
  return isAndroid() || electronBridge()?.networkProxyAvailable === true;
}
