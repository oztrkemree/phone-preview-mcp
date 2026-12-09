// npm test: starts two copies of the server (as two agent sessions would), sends from both,
// and checks that connected "phones" are told to reload, per screen.
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { qrMatrix } from './qr.mjs';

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
const text = async (...a) => (await tool(...a)).content[0].text;
const get = async p => (await fetch(BASE + p)).text();
function phone(query) { // a fake phone: collects the reload signals it receives
  const events = [];
  fetch(`${BASE}/__events?${query}`).then(async r => { for await (const c of r.body) events.push(new TextDecoder().decode(c)); }).catch(() => {}); // ends when the server quits
  return events;
}

const a = start(); await wait(300);
const b = start(); await wait(300); // port taken: b forwards to a
let passed = 0;
const check = (ok, msg) => { assert.ok(ok, msg); passed++; };
try {
  // QR encoder: size grows with the text, and too much text is refused
  check(qrMatrix('hi').length === 21 && qrMatrix('x'.repeat(200)).length === 57, 'QR versions 1 and 10');
  assert.throws(() => qrMatrix('x'.repeat(300))); passed++;

  check((await rpc(b, 'initialize', {})).result.serverInfo.name === 'phone-preview', 'initialize');
  check((await rpc(b, 'tools/list')).result.tools.map(t => t.name).join() === 'send_to_phone,phone_status', 'tools/list');
  check((await rpc(b, 'nope')).error.code === -32601, 'unknown method');
  let t = await text(b, 'phone_status');
  check(/No phone is connected/.test(t) && /<svg/.test(t) && /\/desk/.test(t), 'status explains how to connect, with a QR');

  const ua = encodeURIComponent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
  const follower = phone(`w=390&h=844&dpr=3&sa=1&ua=${ua}`);
  const onLogin = phone(`s=login&w=390&h=844&dpr=3&sa=0&ua=${ua}`);
  phone('embed=1'); // the desk page's frames do not count as phones
  await wait(200);

  t = await text(b, 'send_to_phone', { name: 'Profile Verified!', html: '<!doctype html><html><head></head><body>hello</body></html>' });
  check(/Sent "profile-verified"/.test(t), `name turned into a slug: ${t}`);
  check(/Reloaded on 1 phone: iPhone 390x844 @3x, full screen, following the latest screen\./.test(t), `send lists only the phones it reloaded: ${t}`);
  check(/\/s\/profile-verified\/\n/.test(t) && /<svg[^]*<\/svg>/.test(t), 'send returns the screen address and its QR');
  await wait(200);
  check(follower.join('').includes('data: 1'), 'follower told to reload');
  check(!onLogin.join('').includes('data: 1'), 'phone on another screen left alone');

  t = await text(b, 'send_to_phone', { name: 'login', html: '<p>log in</p>' });
  check(/Reloaded on 2 phones/.test(t), 'both phones reload for the screen one of them is on');
  await wait(200);
  check(onLogin.join('').includes('data: 2') && follower.join('').includes('data: 2'), 'screen phone and follower both reload');

  check(/hello/.test(await get('/s/profile-verified/')) && /log in/.test(await get('/')), 'each screen has its own page; / shows the latest');
  check((await fetch(`${BASE}/s/login`, { redirect: 'manual' })).status === 301, 'screen address gets a trailing slash');
  check((await fetch(`${BASE}/s/nope/`)).status === 404, 'unknown screen is 404');
  const page = await get('/s/profile-verified/');
  check(/<head><meta name="viewport"/.test(page) && /__events/.test(page) && /"profile-verified"/.test(page), 'page gets viewport and reload script');
  const desk = await get('/desk');
  check(/Scan to preview/.test(desk) && /\/s\/login\/\?embed/.test(desk) && (desk.match(/<svg/g) || []).length === 3, 'desk shows every screen with a QR');

  check((await (await fetch(`${BASE}/__manifest.json`)).json()).display === 'standalone', 'manifest asks for full screen');
  const icon = Buffer.from(await (await fetch(`${BASE}/__icon.png`)).arrayBuffer());
  check(icon.subarray(1, 4).toString() === 'PNG' && icon.readUInt32BE(16) === 180, 'home screen icon is a 180px PNG');

  // a file: relative assets are served under the screen, nothing outside its folder is
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-preview-'));
  fs.writeFileSync(path.join(dir, 'checkout.html'), '<img src="art.png">');
  fs.writeFileSync(path.join(dir, 'art.png'), 'png');
  t = await text(a, 'send_to_phone', { file: path.join(dir, 'checkout.html') });
  check(/Sent "checkout" \(version 3\)/.test(t), 'file name becomes the screen name');
  const asset = await fetch(`${BASE}/s/checkout/art.png`);
  check(asset.headers.get('content-type') === 'image/png' && await asset.text() === 'png', 'relative asset served');
  check((await fetch(`${BASE}/art.png`)).status === 200, 'asset of the latest screen served at the root too');
  check((await fetch(`${BASE}/s/checkout/..%2f..%2fetc%2fpasswd`)).status === 404 && (await fetch(`${BASE}/..%2f..%2fetc%2fpasswd`)).status === 404, 'no path traversal');
  check((await fetch(`${BASE}/%E0%A4%A`)).status === 400, 'bad escape rejected');

  // an image goes inline, and its folder is not served
  await tool(a, 'send_to_phone', { file: path.join(dir, 'art.png') });
  check(/<img src="data:image\/png;base64,cG5n">/.test(await get('/s/art/')), 'image inlined in a page');
  check((await fetch(`${BASE}/s/art/checkout.html`)).status === 404, 'image folder not served');

  // a web page open on this Mac cannot publish (it would choose which folder the Wi-Fi sees)
  const json = JSON.stringify({ html: 'evil', folder: os.homedir(), name: 'x' });
  check((await fetch(`${BASE}/__publish`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: json })).status === 403, 'browser origin rejected');
  check((await fetch(`${BASE}/__publish`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: json })).status === 403, 'simple request rejected');

  check((await tool(a, 'send_to_phone', {})).isError === true, 'empty call is an error');
  check(/no such file/.test(await text(a, 'send_to_phone', { file: '/nope.html' })), 'missing file reported');

  // the session that owned the port quits: the other takes over
  a.kill(); await wait(300);
  t = await text(b, 'send_to_phone', { html: 'x' });
  check(/version 1\).*no phone is connected yet/s.test(t) && /To connect a phone/.test(t), `takeover: ${t.slice(0, 120)}`);

  console.log(`ok: ${passed} checks passed`);
} finally { a.kill(); b.kill(); }
process.exit(0);
