import { isIP } from 'node:net';
import { execFile } from 'node:child_process';

const LINE = /rotated:\s*(\S+)\s*->\s*(\S+)/;
export function parseRotateOutput(text) {
  const m = LINE.exec(String(text ?? ''));
  return m ? { from: m[1], to: m[2] } : null;
}

export function createRotator({ script, exec = execFile, timeoutMs = 60000, log = console } = {}) {
  async function rotate() {
    const { err, stdout } = await new Promise(resolve => exec(script, [], {
      timeout: timeoutMs, env: { PATH: process.env.PATH, HOME: process.env.HOME },
    }, (err, stdout) => resolve({ err, stdout })));
    const parsed = parseRotateOutput(stdout);
    const from = isIP(parsed?.from) ? parsed.from : null;
    const to = isIP(parsed?.to) ? parsed.to : null;
    const ok = !err && !!from && !!to && to !== from;
    if (ok) log.info?.('[rotate] completed');
    else log.warn?.('[rotate] failed');
    return { ok, from, to };
  }
  return { rotate };
}
