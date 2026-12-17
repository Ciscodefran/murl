import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createQueue,serve,parse} from '../server/murl.js';

test('an optional host lock pauses the FIFO without exposing host data', async () => {
  let busy = true;
  const lease = {
    tryReserve() {
      if (busy) return false;
      busy = true;
      return true;
    },
    unreserve() { busy = false; },
  };
  const events = [];
  const q = createQueue({
    lease,
    rotate: async () => { events.push('rotate'); return { ok: true }; },
    request: async job => {
      assert.equal(busy, true);
      events.push(job.url);
    },
  });
  const a = q.run(parse(['--rotate', 'https://a.com']));
  const b = q.run(parse(['rotate']));
  const controller = new AbortController();
  const c = q.run(parse(['https://cancel.com']), controller.signal);
  controller.abort();
  assert.deepEqual(events, []);
  assert.deepEqual(q.run(parse(['status'])), {
    active: 'request', pending: ['rotate'], waitingForLease: true,
  });
  busy = false;
  await Promise.all([a, b, assert.rejects(c)]);
  assert.deepEqual(events, ['rotate', 'https://a.com', 'rotate']);
  assert.equal(busy, false);
});

test('standalone requests run sequentially without an external lock', async () => {
  const events = [];
  let finish;
  const gate = new Promise(resolve => { finish = resolve; });
  const q = createQueue({ request: async job => { events.push(job.url); await gate; } });
  const a = q.run(parse(['https://one.example']));
  const b = q.run(parse(['https://two.example']));
  assert.deepEqual(events, ['https://one.example']);
  finish();
  await Promise.all([a, b]);
  assert.deepEqual(events, ['https://one.example', 'https://two.example']);
});

test('rotation failure stops paired request and frees queue',async()=>{
  const calls=[];
  const q=createQueue({rotate:async()=>({ok:false}),request:async j=>calls.push(j.url)});
  await assert.rejects(q.run(parse(['--rotate','https://a.com'])));
  await q.run(parse(['https://b.com']));
  assert.deepEqual(calls,['https://b.com']);
});

import http from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';

test('CLI sends binary response via authenticated proxy despite NO_PROXY, fails closed',async t=>{
  const dir=await mkdtemp('/tmp/murl-');
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const socket=dir+'/test.sock';
  const proxy=http.createServer(async(req,res)=>{
    let data='';
    for await(const part of req) data+=part;
    assert.equal(req.url,'http://127.0.0.1:1/test');
    assert.equal(req.headers['proxy-authorization'],'Basic dTpw');
    assert.equal(req.headers['x-test'],'value');
    assert.equal(data,'@literal');
    res.setHeader('Retry-After','17');
    res.end(Buffer.from([0,255,1]));
  }).listen(0,'127.0.0.1');
  await once(proxy,'listening');
  t.after(()=>proxy.close());
  let rotations=0;
  const server=serve({socket,rotate:async()=>({ok:++rotations===1,from:"a",to:"b"}),proxy:{
    server:'http://127.0.0.1:'+proxy.address().port, username:'u',password:'p'
  }});
  await once(server,'listening');
  t.after(()=>server.close());
  const cli=(...args)=>promisify(execFile)('./bin/murl',args,{env:{...process.env,MURL_SOCKET:socket,NO_PROXY:'*'},encoding:'buffer'});
  const url='http://127.0.0.1:1/test';
  const result=await cli("--rotate",'-H','X-Test: value','-d','@literal',url);
  assert.deepEqual(result.stdout,Buffer.from([0,255,1]));
  const json=JSON.parse((await cli('--json','-H','X-Test: value','-d','@literal',url)).stdout);
  assert.deepEqual(json.headers['retry-after'],['17']);
  assert.equal(json.body,Buffer.from([0,255,1]).toString());
  assert.equal(rotations,1);
  await assert.rejects(cli("--rotate",url),/IP 변경 실패/);
  assert.equal(rotations,2);
  assert.deepEqual(JSON.parse((await cli('queue')).stdout),{active:null,pending:[]});
  await new Promise(resolve=>proxy.close(resolve));
  await assert.rejects(cli(url));
});
test('reject unsafe inputs',()=>{
  for(const args of [['file:///etc/passwd'],['--proxy','x','https://a.com'],['-H','@file','https://a.com'],['--timeout','0','ip']])
    assert.throws(()=>parse(args));
});
