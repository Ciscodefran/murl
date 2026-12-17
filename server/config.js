import { isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';

export const directory = join(homedir(), '.local/state/murl');

function port(value) {
  if (!/^[1-9][0-9]{0,4}$/.test(value) || Number(value) > 65535)
    throw Error('SSH port must be in 1..65535');
  return value;
}

export function usbSettings(env = process.env) {
  const user = env.MURL_PHONE_USER;
  const key = env.MURL_PHONE_KEY;
  const hosts = env.MURL_KNOWN_HOSTS || join(directory, 'known_hosts');
  if (!/^[a-z_][a-z0-9_-]*$/.test(user || '')) throw Error('Invalid MURL_PHONE_USER');
  if (!key || !isAbsolute(key)) throw Error('MURL_PHONE_KEY must be an absolute path');
  if (!isAbsolute(hosts) || /[\s%]/.test(hosts)) throw Error('Invalid MURL_KNOWN_HOSTS');
  return { user, key, hosts, local: port(env.MURL_LOCAL_PORT || '8022'),
    remote: port(env.MURL_PHONE_PORT || '8022') };
}

export function ipEndpoint(env = process.env) {
  const url = env.MURL_IP_URL || 'https://api.ipify.org';
  if (!URL.canParse(url)) throw Error('Invalid MURL_IP_URL');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password)
    throw Error('MURL_IP_URL requires HTTPS without credentials');
  return parsed.href;
}

export function validateProxy(proxy) {
  const value = proxy?.server;
  if (!value || !/^https?:\/\//i.test(value) || !URL.canParse(value))
    throw Error('PROXY_SERVER requires an HTTP(S) proxy');
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/')
    throw Error('Use a proxy origin and separate PROXY_USERNAME and PROXY_PASSWORD');
}
