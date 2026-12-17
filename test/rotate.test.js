import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRotator, parseRotateOutput } from '../server/rotate.js';

const quiet = { info() {}, warn() {} };

test('parseRotateOutput reads the from/to pair from the script log line', () => {
  assert.deepEqual(parseRotateOutput('2026-10-06 21:08:28 rotated: 192.0.2.1 -> 198.51.100.2 (1x4s) tinyproxy=1\n'), { from: '192.0.2.1', to: '198.51.100.2' });
  assert.deepEqual(parseRotateOutput('2026-10-06 04:00:01 rotated: 1.2.3.4 -> ? (8x4s) tinyproxy=1'), { from: '1.2.3.4', to: '?' });
  assert.equal(parseRotateOutput('skip: phone not on usb'), null);
});

test('rotate runs the script and reports ok only when the ip actually changed', async () => {
  const calls = [];
  const fake = out => (file, args, opts, cb) => { calls.push([file, args, opts.timeout]); cb(null, out, ''); };
  let r = await createRotator({ script: '/x/rotate.sh', exec: fake('t rotated: 1.1.1.1 -> 2.2.2.2 (1x4s) tinyproxy=1\n'), log: quiet }).rotate();
  assert.deepEqual([r.ok, r.from, r.to], [true, '1.1.1.1', '2.2.2.2']);
  assert.deepEqual(calls[0], ['/x/rotate.sh', [], 60000]);
  r = await createRotator({ script: '/x/rotate.sh', exec: fake('t rotated: 1.1.1.1 -> 1.1.1.1 (8x4s) tinyproxy=1\n'), log: quiet }).rotate();
  assert.equal(r.ok, false, '같은 IP면 실패');
  r = await createRotator({ script: '/x/rotate.sh', exec: fake('t rotated: 1.1.1.1 -> ? (8x4s) tinyproxy=0\n'), log: quiet }).rotate();
  assert.equal(r.ok, false);
});

test('rotate reports ok:false (never throws) when the script exits non-zero or errors', async () => {
  const bad = (file, args, opts, cb) => cb(Object.assign(new Error('exit 1'), { code: 1 }), 'skip: phone not on usb\n', '');
  const r = await createRotator({ script: '/x/rotate.sh', exec: bad, log: quiet }).rotate();
  assert.deepEqual([r.ok, r.from, r.to], [false, null, null]);
  assert.equal('output' in r, false);
});
