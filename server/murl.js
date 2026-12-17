import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs, promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { createConnection } from 'node:net';
import { once } from 'node:events';
import { unlink } from 'node:fs/promises';
import http from 'node:http';
import { mkdirSync, statSync } from 'node:fs';
import { directory, usbSettings, ipEndpoint, validateProxy } from './config.js';
import { join } from 'node:path';

export { directory };
export const socketPath = join(directory, 'control.sock');

export function parse(args) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    rotate: { type: 'boolean' }, json: { type: 'boolean' },
    timeout: { type: 'string', default: '30' },
    method: { type: 'string', short: 'X' }, data: { type: 'string', short: 'd' },
    header: { type: 'string', short: 'H', multiple: true, default: [] },
    output: { type: 'string', short: 'o' },
  }});
  const [target] = positionals;
  if (positionals.length !== 1) throw Error('URL 또는 명령 하나가 필요합니다');
  const kind = ['status','queue','rotate','ip'].includes(target) ? target : 'request';
  const timeout = Number(values.timeout);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 300) throw Error('timeout 범위는 1~300초입니다');
  if (kind !== 'request' && (values.method || values.data != null || values.header.length || values.rotate))
    throw Error('요청 옵션에는 URL이 필요합니다');
  const url = kind === 'ip' ? ipEndpoint() : target;
  if (kind === 'request' && (!/^https?:\/\//i.test(url) || !URL.canParse(url) || /[\s\\]/.test(url)))
    throw Error('HTTP(S) URL만 지원합니다');
  if (values.method != null && !/^[A-Za-z]+$/.test(values.method)) throw Error('잘못된 HTTP 메서드');
  for (const h of values.header) {
    if (!/^[\w-]+:[^\r\n]*$/.test(h) || /^proxy-/i.test(h)) throw Error('잘못된 HTTP 헤더');
  }
  return { ...values, kind, url, timeout };
}

export function createQueue({ lease, rotate, request }) {
  const pending = [];
  let active = null;
  let waitingForLease = false;
  const status = () => ({ active, pending: pending.map(item => item.kind) });

  async function drain() {
    if (active) return;
    while (pending.length) {
      const { job, kind, resolve, reject, signal } = pending.shift();
      active = kind;
      let locked = false;
      try {
        if (lease) {
          while (!(locked = lease.tryReserve())) {
            waitingForLease = true;
            await delay(250, undefined, { signal });
          }
          waitingForLease = false;
        }
        signal?.throwIfAborted();
        if (job.rotate || kind === 'rotate') {
          // Finish the phone cycle even if the client leaves.
          const result = await rotate();
          if (!result.ok) throw Error('IP 변경 실패');
          if (kind === 'rotate') {
            resolve({ ok: true, from: result.from, to: result.to });
            continue;
          }
        }
        signal?.throwIfAborted();
        resolve(await request(job, signal));
      } catch (err) {
        reject(err);
      } finally {
        waitingForLease = false;
        if (locked) lease.unreserve();
        active = null;
      }
    }
  }

  function run(job, signal) {
    if (job.kind === 'status') return { ...status(), waitingForLease };
    if (job.kind === 'queue') return status();
    if (pending.length >= 100) throw Error('대기열이 가득 찼습니다');
    return new Promise((resolve, reject) => {
      const item = { job, kind: job.kind, resolve, reject, signal };
      pending.push(item);
      signal?.addEventListener('abort', () => {
        const i = pending.indexOf(item);
        if (i >= 0) {
          pending.splice(i, 1);
          reject(Error('취소됨'));
        }
      }, { once: true });
      void drain();
    });
  }
  return { run, status };
}

// Credentials and request data travel on stdin, never in curl's argv.
async function transfer(proxy, job, signal, usb) {
  validateProxy(proxy);
  const config = [];
  function option(key, value) {
    if (/\0/.test(value)) throw Error('NUL 문자는 지원하지 않습니다');
    config.push(key + ' = ' + JSON.stringify(value));
  }
  option('proxy', proxy.server);
  if (proxy.username || proxy.password) option('proxy-user', proxy.username + ':' + proxy.password);
  option('url', job.url);
  if (job.method) option('request', job.method);
  for (const header of job.header) option('header', header);
  if (job.data != null) option('data-raw', job.data);
  const args = ['-q', '--silent', '--show-error', '--globoff', '--proto', '=http,https',
    '--noproxy', '', '--max-time', String(job.timeout), '--write-out', job.json ? '\x1e%{header_json}%{http_code}' : '%{http_code}', '--config', '-'];
  let command = 'curl';
  let argv = args;
  if (usb) {
    const { user, key, hosts, local, remote } = usbSettings();
    await promisify(execFile)('adb', ['forward', 'tcp:' + local, 'tcp:' + remote],
      { timeout: 5000, signal, env: { PATH: process.env.PATH, HOME: process.env.HOME } });
    signal?.throwIfAborted();
    command = 'ssh';
    // Only fixed flags and a validated integer enter the remote shell.
    argv = ['-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
      '-o', 'UserKnownHostsFile=' + hosts, '-o', 'ConnectTimeout=5',
      '-o', 'IdentitiesOnly=yes', '-i', key,
      '-p', local, user + '@127.0.0.1', 'curl ' + args.map(arg => "'" + arg + "'").join(' ')];
  }
  return new Promise((resolve, reject) => {
    const child = execFile(command, argv, { encoding: 'buffer', maxBuffer: 16*1024*1024,
      timeout: (job.timeout + 10) * 1000, env: { PATH: '/usr/bin:/bin' } }, (err, stdout) => {
      if (err) return reject(Error('프록시 요청 실패 (' + command + ' ' + (err.code ?? err.signal) + ')'));
      const status = Number(stdout.subarray(-3).toString());
      if (job.kind === 'ip' && status !== 200) return reject(Error('IP 조회 실패'));
      // JSON escapes control characters, so the final RS separates any binary body.
      const end = job.json ? stdout.lastIndexOf(0x1e) : stdout.length - 3;
      let headers;
      if (job.json) {
        try {
          if (end < 0) throw Error();
          headers = JSON.parse(stdout.subarray(end + 1, -3).toString());
        } catch { return reject(Error('응답 헤더를 읽을 수 없습니다 (curl 7.83 이상 필요)')); }
      }
      resolve({ status, headers, body: stdout.subarray(0,end).toString('base64') });
    });
    signal?.addEventListener('abort', () => child.kill(), { once: true });
    child.stdin.on('error', () => child.kill());
    child.stdin.end(config.join('\n')+'\n');
  });
}

export function serve({ socket = socketPath, lease, rotate, proxy, usb = false }) {
  const queue = createQueue({ lease, rotate, request: (job, signal) => transfer(proxy, job, signal, usb) });
  const server = http.createServer(async (req, res) => {
    const ctrl = new AbortController();
    res.on('close', () => { if (!res.writableEnded) ctrl.abort(); });
    try {
      if (req.method !== 'POST' || req.url !== '/') throw Error('잘못된 호출');
      let body = '';
      req.setEncoding('utf8');
      for await (const part of req) {
        body += part;
        if (body.length > 262144) throw Error('요청 크기 초과');
      }
      const args = JSON.parse(body);
      if (!Array.isArray(args) || !args.every(v => typeof v === 'string')) throw Error('잘못된 인수');
      const result = await queue.run(parse(args), ctrl.signal);
      res.end(JSON.stringify(result));
    } catch (err) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: err.message }));
    }
  });
  return server.listen(socket);
}

export async function startModule(options) {
  validateProxy(options.proxy);
  if (options.usb) usbSettings();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const dir = statSync(directory);
  if (dir.uid !== process.getuid() || (dir.mode & 0o077)) throw Error('murl directory must be private');
  // A killed process can leave a socket behind. Never unlink a live listener.
  const probe = createConnection(socketPath);
  try {
    await once(probe, 'connect');
    throw Error('murl already running');
  } catch (err) {
    if (err.code === 'ECONNREFUSED') await unlink(socketPath);
    else if (err.code !== 'ENOENT') throw err;
  } finally {
    probe.destroy();
  }
  const listener = serve(options);
  await once(listener, 'listening');
  return listener;
}
