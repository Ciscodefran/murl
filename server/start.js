import { isAbsolute } from 'node:path';
import { startModule } from './murl.js';
import { createRotator } from './rotate.js';

const { PROXY_SERVER: server, PROXY_USERNAME: username = '', PROXY_PASSWORD: password = '',
  MURL_USB, PHONE_ROTATE_SCRIPT: script } = process.env;
if (script && !isAbsolute(script)) throw Error('PHONE_ROTATE_SCRIPT must be an absolute path');
if (!['0', '1', undefined].includes(MURL_USB)) throw Error('MURL_USB must be 0 or 1');
if (!server) throw Error('PROXY_SERVER 설정이 필요합니다');
const rotate = script ? createRotator({ script }).rotate : async () => {
  throw Error('PHONE_ROTATE_SCRIPT 설정이 필요합니다');
};
await startModule({
  proxy: { server, username, password }, usb: MURL_USB === '1',
  rotate,
});
console.log('murl ready');
