import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usbSettings, validateProxy, ipEndpoint } from '../server/config.js';
import { createRotator } from '../server/rotate.js';

test('USB settings require explicit identity and valid ports', () => {
  const env = { MURL_PHONE_USER: 'phone', MURL_PHONE_KEY: '/keys/phone' };
  assert.equal(usbSettings(env).remote, '8022');
  assert.equal(usbSettings({ ...env, MURL_LOCAL_PORT: '9001' }).local, '9001');
  for (const bad of [{ MURL_PHONE_KEY: '' }, { MURL_PHONE_USER: '-oProxy' },
    { MURL_PHONE_PORT: '65536' }, { MURL_LOCAL_PORT: '0' }, { MURL_KNOWN_HOSTS: 'relative' }])
    assert.throws(() => usbSettings({ ...env, ...bad }));
});

test('proxy and IP URLs reject embedded credentials', () => {
  validateProxy({server: 'http://localhost:3128'});
  for (const server of ['http://user:pass@example.com', 'file:///abc', 'https://example.com/?token=test'])
    assert.throws(() => validateProxy({server}));
  assert.throws(() => ipEndpoint({MURL_IP_URL: 'https://user:pass@example.com'}));
  assert.throws(() => ipEndpoint({MURL_IP_URL: 'http://example.com'}));
  assert.equal(ipEndpoint({MURL_IP_URL:'https://example.com/ip'}), 'https://example.com/ip');
});

test('rotation does not log addresses, stderr or script errors', async () => {
  const lines = [];
  const log = { info: x => lines.push(x), warn: x => lines.push(x) };
  for (const err of [null, new Error('sensitive')]) {
    const exec = (_, args, options, cb) => {
      assert.deepEqual(Object.keys(options.env).sort(), ['HOME', 'PATH']);
      cb(err, 'rotated: 192.0.2.1 -> 192.0.2.2', 'sensitive');
    };
    const result = await createRotator({exec, log}).rotate();
    assert.equal(result.ok, !err);
    assert.ok(!JSON.stringify(result).includes('sensitive'));
  }
  assert.doesNotMatch(lines.join(' '), /192\.0|sensitive/);
});
