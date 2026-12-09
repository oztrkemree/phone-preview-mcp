// npm test: starts two copies of the server (as two agent sessions would), sends from both,
// and checks that a connected "phone" is told to reload.
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = '7799';
const BASE = `http://127.0.0.1:${PORT}`;
const server = new URL('./server.mjs', import.meta.url).pathname;
const start = () => spawn(process.execPath, [server], { env: { ...process.env, PHONE_PREVIEW_PORT: PORT }, stdio: ['pipe', 'pipe', 'ignore'] });
const wait = ms => new Promise(r => setTimeout(r, ms));
let nextId = 1;
function rpc(proc, method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`timeout: ${method}`)), 3000);
    const onData = d => {
      out += d;
      const line = out.split('\n').find(l => l.startsWith('{') && JSON.parse(l).id === id);
      if (line) { clearTimeout(timer); proc.stdout.off('data', onData); resolve(JSON.parse(line)); }
    };
    proc.stdout.on('data', onData);
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}
const tool = async (proc, name, args = {}) => (await rpc(proc, 'tools/call', { name, arguments: args })).result;

const a = start(); await wait(300);
const b = start(); await wait(300); // port taken: b forwards to a
let passed = 0;
const check = (...args) => { assert.ok(...args); passed++; };
try {
  check((await rpc(b, 'initialize', {})).result.serverInfo.name === 'phone-preview', 'initialize');
  check((await rpc(b, 'tools/list')).result.tools.map(t => t.name).join() === 'send_to_phone,phone_status', 'tools/list');
  check((await rpc(b, 'nope')).error.code === -32601, 'unknown method');

  check(/No phone is connected/.test((await tool(b, 'phone_status')).content[0].text), 'status without phones');

  const events = [];
  const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)';
  const sse = await fetch(`${BASE}/__events?w=390&h=844&dpr=3&sa=1&ua=${encodeURIComponent(ua)}`);
  (async () => { for await (const c of sse.body) events.push(new TextDecoder().decode(c)); })().catch(() => {}); // ends when a quits
  await wait(200);

  let text = (await tool(b, 'send_to_phone', { html: '<!doctype html><html><head></head><body>hello</body></html>' })).content[0].text;
  check(/Reloaded on 1 phone: iPhone 390x844 @3x, full screen/.test(text), `send reports the phone: ${text}`);
  await wait(200);
  check(events.join('').includes('data: 1'), 'phone told to reload');

  const html = await (await fetch(`${BASE}/`)).text();
  check(/<head><meta name="viewport"/.test(html) && /hello/.test(html) && /__events/.test(html), 'page gets viewport and reload script');

  check((await (await fetch(`${BASE}/__manifest.json`)).json()).display === 'standalone', 'manifest asks for full screen');
  const icon = Buffer.from(await (await fetch(`${BASE}/__icon.png`)).arrayBuffer());
  check(icon.subarray(1, 4).toString() === 'PNG' && icon.readUInt32BE(16) === 180, 'home screen icon is a 180px PNG');

  // a file: relative assets are served, nothing outside its folder is
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-preview-'));
  fs.writeFileSync(path.join(dir, 'screen.html'), '<img src="art.png">');
  fs.writeFileSync(path.join(dir, 'art.png'), 'png');
  text = (await tool(a, 'send_to_phone', { file: path.join(dir, 'screen.html') })).content[0].text;
  check(/version 2/.test(text), 'send from the owning process');
  const asset = await fetch(`${BASE}/art.png`);
  check(asset.headers.get('content-type') === 'image/png' && await asset.text() === 'png', 'relative asset served');
  check((await fetch(`${BASE}/..%2f..%2fetc%2fpasswd`)).status === 404, 'no path traversal');
  check((await fetch(`${BASE}/%E0%A4%A`)).status === 400, 'bad escape rejected');

  // an image goes inline, and its folder is no longer served
  await tool(a, 'send_to_phone', { file: path.join(dir, 'art.png') });
  check(/<img src="data:image\/png;base64,cG5n">/.test(await (await fetch(`${BASE}/`)).text()), 'image inlined in a page');
  check((await fetch(`${BASE}/screen.html`)).status === 404, 'image folder not served');

  // a web page open on this Mac cannot publish (it would choose which folder the Wi-Fi sees)
  const json = JSON.stringify({ html: 'evil', folder: os.homedir() });
  check((await fetch(`${BASE}/__publish`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: json })).status === 403, 'browser origin rejected');
  check((await fetch(`${BASE}/__publish`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: json })).status === 403, 'simple request rejected');

  check((await tool(a, 'send_to_phone', {})).isError === true, 'empty call is an error');
  check(/no such file/.test((await tool(a, 'send_to_phone', { file: '/nope.html' })).content[0].text), 'missing file reported');

  // the session that owned the port quits: the other takes over
  a.kill(); await wait(300);
  text = (await tool(b, 'send_to_phone', { html: 'x' })).content[0].text;
  check(/version 1.*No phone is connected/s.test(text), `takeover: ${text}`);

  console.log(`ok: ${passed} checks passed`);
} finally { a.kill(); b.kill(); }
process.exit(0);
