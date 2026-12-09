#!/usr/bin/env node
// phone-preview-mcp: an MCP server (stdio) plus a tiny web server on your Wi-Fi.
// The agent calls `send_to_phone`; every phone that has the page open reloads by itself.
// No dependencies.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';

const PORT = Number(process.env.PHONE_PREVIEW_PORT || 7777);
const TYPES = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp4': 'video/mp4' };
const IMAGES = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif']);

let page = '<!doctype html><html><head><title>Phone preview</title></head><body style="margin:0;height:100vh;display:grid;place-items:center;background:#0b0b0f;color:#8a8a99;font:16px -apple-system,system-ui;text-align:center;padding:24px;box-sizing:border-box">Connected.<br>Ask your agent to send a screen here.</body></html>';
let root = null; // folder of the last sent file; relative assets are served from it
let version = 0;
const phones = new Map(); // response -> { w, h, dpr, device, standalone }
let isServer = false;

// iPhones resolve the Mac's Bonjour name, which survives a new DHCP address; the IP is the fallback.
const lanIp = () => Object.values(os.networkInterfaces()).flat().find(a => a.family === 'IPv4' && !a.internal)?.address;
const urls = () => {
  const host = os.hostname();
  return [host.endsWith('.local') && `http://${host}:${PORT}`, lanIp() && `http://${lanIp()}:${PORT}`].filter(Boolean);
};

const CLIENT = v => `<script>(()=>{
const v=${v},k='__pp_scroll';
const y=sessionStorage.getItem(k);if(y!==null){sessionStorage.removeItem(k);addEventListener('load',()=>scrollTo(0,+y))}
const q=new URLSearchParams({w:innerWidth,h:innerHeight,dpr:devicePixelRatio,ua:navigator.userAgent,sa:matchMedia('(display-mode: standalone)').matches||navigator.standalone?1:0});
if(q.get('sa')==='0'&&!sessionStorage.getItem('__pp_hint')){sessionStorage.setItem('__pp_hint',1);addEventListener('load',()=>{const d=document.createElement('div');d.textContent=/Android/.test(navigator.userAgent)?'Full screen: menu \u22ee > Add to Home screen':'Full screen: Share > Add to Home Screen, then open it from there';d.style.cssText='position:fixed;left:12px;right:12px;top:calc(env(safe-area-inset-top) + 12px);z-index:2147483647;padding:12px 14px;border-radius:14px;background:rgba(20,18,31,.92);color:#fff;font:600 14px -apple-system,system-ui;text-align:center;box-shadow:0 6px 24px rgba(0,0,0,.4)';d.onclick=()=>d.remove();document.body.append(d);setTimeout(()=>d.remove(),5000)})}
const go=()=>{const e=new EventSource('/__events?'+q);e.onmessage=m=>{if(+m.data!==v){sessionStorage.setItem(k,scrollY);location.reload()}};e.onerror=()=>{e.close();setTimeout(go,1000)}};go()})()</script>`;

function prepare(html) {
  const head = (/<meta[^>]+name=["']?viewport/i.test(html) ? '' : '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">')
    + '<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">'
    + '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><meta name="apple-mobile-web-app-title" content="Live Preview">'
    + '<link rel="apple-touch-icon" href="/__icon.png"><link rel="icon" href="/__icon.png"><link rel="manifest" href="/__manifest.json">'
    + CLIENT(version);
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, m => m + head);
  if (/<!doctype[^>]*>/i.test(html)) return html.replace(/<!doctype[^>]*>/i, m => m + head);
  return head + html;
}

// Home screen icon (180x180 PNG): an orange phone on a dark tile, drawn here to stay dependency-free.
const ICON = (() => {
  const S = 180, rows = [];
  const inRect = (x, y, x0, y0, x1, y1, r) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const cx = Math.max(x0 + r, Math.min(x, x1 - r)), cy = Math.max(y0 + r, Math.min(y, y1 - r));
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
  for (let y = 0; y < S; y++) {
    const row = [0]; // filter: none
    for (let x = 0; x < S; x++) {
      const body = inRect(x, y, 54, 26, 126, 154, 16), screen = inRect(x, y, 62, 38, 118, 136, 8), bar = inRect(x, y, 78, 143, 102, 147, 2);
      row.push(...(screen || bar ? [43, 36, 74] : body ? [255, 122, 69] : [20, 18, 31]));
    }
    rows.push(...row);
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = buf => { let c = ~0; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))]);
})();

// Images go inline, so sending ~/Desktop/shot.png does not serve the rest of the Desktop.
const imagePage = (data, ext) => `<!doctype html><html><head><style>html,body{margin:0;background:#000}img{display:block;width:100vw;height:auto}</style></head><body><img src="data:${TYPES[ext]};base64,${data.toString('base64')}"></body></html>`;

function deviceName(ua = '') {
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad|Macintosh.*Mobile/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
  return 'browser';
}
const describe = () => [...phones.values()].map(p => `${p.device} ${p.w}x${p.h} @${p.dpr}x${p.standalone ? ', full screen' : ', in browser'}`);

function publish(html, folder) {
  page = html; root = folder; version++;
  for (const res of phones.keys()) res.write(`data: ${version}\n\n`);
  return { version, phones: describe() };
}

function status() { return { version, phones: describe(), urls: urls() }; }

const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      let p; try { p = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end(); }

      if (p === '/__events') {
        const q = url.searchParams;
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write(`data: ${version}\n\n`); // a phone waking from sleep catches up on what it missed
        phones.set(res, { w: +q.get('w') || 0, h: +q.get('h') || 0, dpr: +q.get('dpr') || 1, device: deviceName(q.get('ua')), standalone: q.get('sa') === '1' });
        const ping = setInterval(() => res.write(': ping\n\n'), 25000); // keeps proxies and sleepy radios from dropping the stream
        req.on('close', () => { clearInterval(ping); phones.delete(res); });
        return;
      }
      // Other agent sessions on this Mac hand their screens to whichever process owns the port.
      if (p === '/__publish' || p === '/__status') {
        // Loopback alone is not enough: a web page open on this Mac can also reach 127.0.0.1.
        // Browsers always send Origin on such requests and cannot send this content type without a preflight we never answer.
        if (!LOCAL.has(req.socket.remoteAddress) || req.headers.origin || req.headers['content-type'] !== 'application/json') { res.writeHead(403); return res.end(); }
        let body = '';
        req.on('data', c => body += c);
        req.on('end', () => {
          try {
            const out = p === '/__status' ? status() : (({ html, folder }) => publish(String(html), folder ?? null))(JSON.parse(body));
            res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out));
          } catch { res.writeHead(400); res.end(); }
        });
        return;
      }
      if (p === '/__manifest.json') {
        res.writeHead(200, { 'Content-Type': 'application/manifest+json' });
        return res.end(JSON.stringify({ name: 'Live Preview', short_name: 'Live Preview', start_url: '/', display: 'standalone', background_color: '#000000', icons: [{ src: '/__icon.png', sizes: '180x180', type: 'image/png' }] }));
      }
      if (p === '/__icon.png') {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=86400' });
        return res.end(ICON);
      }
      if (p === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(prepare(page));
      }
      const file = root && path.resolve(root, '.' + p);
      if (!file || !file.startsWith(path.resolve(root) + path.sep)) { res.writeHead(404); return res.end(); }
      fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(data);
      });
    });
    server.once('error', reject);
    server.listen(PORT, '0.0.0.0', () => { isServer = true; console.error(`phone-preview: open ${urls().join(' or ')} on your phone`); resolve(); });
  });
}

// Runs locally when this process owns the port, otherwise asks the owner.
async function call(endpoint, local, body) {
  if (isServer) return local();
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}${endpoint}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    if (!r.ok) throw new Error(`port ${PORT} is used by another app (HTTP ${r.status}); set PHONE_PREVIEW_PORT`);
    return await r.json();
  } catch (e) {
    if (e.cause?.code !== 'ECONNREFUSED') throw e;
    await startServer(); // the session that owned the server has quit: take over
    return local();
  }
}

const HOW_TO_CONNECT = u => `No phone is connected. On a phone on the same Wi-Fi, open ${u.join(' or ')}. For full screen without browser bars: Share > Add to Home Screen, then open it from the home screen.`;

const TOOLS = [
  {
    name: 'send_to_phone',
    description: 'Show a screen on the phones that have the preview page open; they reload by themselves. '
      + 'Send one screen at a time and do not draw a phone frame: the page fills the whole phone. '
      + 'Size with 100%/100vw instead of fixed pixel widths, and pad for the notch and home bar with env(safe-area-inset-top) and env(safe-area-inset-bottom). '
      + 'Give <html> a solid background color too, or the browser paints the status bar area white. '
      + 'Pass `html` for a self-contained page, or `file` for an HTML file (its whole folder is served on the Wi-Fi so relative images, fonts and CSS work; keep the design in its own folder) or an image (PNG, JPG, WebP, GIF, SVG), shown at full width. '
      + 'The result lists each connected phone with its CSS viewport size and pixel ratio.',
    inputSchema: {
      type: 'object',
      properties: {
        html: { type: 'string', description: 'A complete HTML document.' },
        file: { type: 'string', description: 'Absolute path to an HTML file or an image. Use instead of html.' },
      },
    },
  },
  {
    name: 'phone_status',
    description: 'List the connected phones (device, CSS viewport size, pixel ratio) and the address to open on a phone. Call it before designing to size the screen for the real device.',
    inputSchema: { type: 'object', properties: {} },
  },
];

async function sendToPhone({ html, file }) {
  let folder = null;
  if (file) {
    const abs = path.resolve(file);
    if (!fs.existsSync(abs)) throw new Error(`no such file: ${abs}`);
    const ext = path.extname(abs).toLowerCase();
    if (IMAGES.has(ext)) html = imagePage(fs.readFileSync(abs), ext);
    else { html = fs.readFileSync(abs, 'utf8'); folder = path.dirname(abs); }
  }
  if (!html) throw new Error('pass html or file');
  const { version: v, phones: list } = await call('/__publish', () => publish(html, folder), { html, folder });
  if (list.length) return `Sent (version ${v}). Reloaded on ${list.length} phone${list.length > 1 ? 's' : ''}: ${list.join('; ')}.`;
  return `Sent (version ${v}) and kept for later. ${HOW_TO_CONNECT((await call('/__status', status)).urls)}`;
}

async function phoneStatus() {
  const s = await call('/__status', status);
  return s.phones.length ? `Connected: ${s.phones.join('; ')}. Address: ${s.urls.join(' or ')}.` : HOW_TO_CONNECT(s.urls);
}

const HANDLERS = { send_to_phone: sendToPhone, phone_status: phoneStatus };

// MCP over stdio: one JSON-RPC message per line. stdout carries the protocol only; logs go to stderr.
const send = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
async function handle(m) {
  if (m.id === undefined) return; // notification
  switch (m.method) {
    case 'initialize':
      return send({ id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'phone-preview', version: '1.0.0' } } });
    case 'tools/list': return send({ id: m.id, result: { tools: TOOLS } });
    case 'ping': return send({ id: m.id, result: {} });
    case 'tools/call': {
      const fn = HANDLERS[m.params?.name];
      if (!fn) return send({ id: m.id, error: { code: -32602, message: `unknown tool: ${m.params?.name}` } });
      try { return send({ id: m.id, result: { content: [{ type: 'text', text: await fn(m.params.arguments ?? {}) }] } }); }
      catch (e) { return send({ id: m.id, result: { content: [{ type: 'text', text: `Failed: ${e.message}` }], isError: true } }); }
    }
    default: return send({ id: m.id, error: { code: -32601, message: `method not found: ${m.method}` } });
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buffer += chunk;
  let i;
  while ((i = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, i).trim(); buffer = buffer.slice(i + 1);
    if (!line) continue;
    let m; try { m = JSON.parse(line); } catch { send({ id: null, error: { code: -32700, message: 'parse error' } }); continue; }
    handle(m);
  }
});
process.stdin.on('end', () => process.exit(0));

startServer().catch(e => { if (e.code !== 'EADDRINUSE') console.error('phone-preview:', e.message); }); // port taken: forward to its owner
