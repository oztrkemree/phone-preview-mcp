#!/usr/bin/env node
// phone-preview-mcp: an MCP server (stdio) plus a tiny web server on your Wi-Fi.
// The agent calls `send_to_phone`; every phone that has the page open reloads by itself.
// Each screen also gets its own address and QR code, so a mockup can carry a "scan me" next to every frame.
// No dependencies.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { qrSvg, png } from './qr.mjs';

const PORT = Number(process.env.PHONE_PREVIEW_PORT || 7777);
const TYPES = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp4': 'video/mp4' };
const IMAGES = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif']);
const waiting = msg => `<!doctype html><html><head><title>Phone preview</title><style>html,body{margin:0;height:100%;background:#0b0b0f}body{display:grid;place-items:center;color:#8a8a99;font:16px -apple-system,system-ui;text-align:center;padding:24px;box-sizing:border-box}</style></head><body>${msg}</body></html>`;

const screens = new Map(); // name -> { html, folder, version }; insertion order = order sent
let latest = null; // name of the last screen sent
let version = 0; // bumps on every send
const clients = new Map(); // SSE response -> { screen ('' = follow latest), embed, w, h, dpr, device, standalone }
let isServer = false;

// iPhones resolve the Mac's Bonjour name, which survives a new DHCP address; the IP is the fallback.
const lanIp = () => Object.values(os.networkInterfaces()).flat().find(a => a.family === 'IPv4' && !a.internal)?.address;
const base = () => os.hostname().endsWith('.local') ? `http://${os.hostname()}:${PORT}` : `http://${lanIp() ?? 'localhost'}:${PORT}`;
const bases = () => [...new Set([base(), lanIp() && `http://${lanIp()}:${PORT}`].filter(Boolean))];
const screenUrl = name => `${base()}/s/${name}/`;
const slug = s => String(s).toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 48) || 'screen';
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

// Injected into every page: reload when our screen changes, keep the scroll position, report the device,
// send desktops to the pairing page, and tell browser-tab users how to get full screen.
const CLIENT = (screen, v, desk = false) => `<script>(()=>{
const S=${JSON.stringify(screen).replace(/</g, '\\u003c')},v=${v},q0=new URLSearchParams(location.search),E=q0.has('embed')||${desk},k='__pp_scroll';
if(!E&&top===self&&!/Mobi|Android|iPhone|iPad/.test(navigator.userAgent)&&navigator.maxTouchPoints<2&&!q0.has('phone')){location.replace('/desk');return}
const y=sessionStorage.getItem(k);if(y!==null){sessionStorage.removeItem(k);addEventListener('load',()=>scrollTo(0,+y))}
const sa=matchMedia('(display-mode: standalone)').matches||navigator.standalone;
const q=new URLSearchParams({s:S,w:innerWidth,h:innerHeight,dpr:devicePixelRatio,ua:navigator.userAgent,sa:sa?1:0});if(E)q.set('embed',1);
if(!E&&!sa&&!sessionStorage.getItem('__pp_hint')){sessionStorage.setItem('__pp_hint',1);addEventListener('load',()=>{const d=document.createElement('div');d.textContent=/Android/.test(navigator.userAgent)?'Full screen: menu \\u22ee > Add to Home screen':'Full screen: Share > Add to Home Screen, then open it from there';d.style.cssText='position:fixed;left:12px;right:12px;top:calc(env(safe-area-inset-top) + 12px);z-index:2147483647;padding:12px 14px;border-radius:14px;background:rgba(20,18,31,.92);color:#fff;font:600 14px -apple-system,system-ui;text-align:center;box-shadow:0 6px 24px rgba(0,0,0,.4)';d.onclick=()=>d.remove();document.body.append(d);setTimeout(()=>d.remove(),5000)})}
const go=()=>{const e=new EventSource('/__events?'+q);e.onmessage=m=>{if(+m.data!==v){sessionStorage.setItem(k,scrollY);location.reload()}};e.onerror=()=>{e.close();setTimeout(go,1000)}};go()})()</script>`;

function prepare(html, screen, v) {
  const head = (/<meta[^>]+name=["']?viewport/i.test(html) ? '' : '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">')
    + '<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">'
    + '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><meta name="apple-mobile-web-app-title" content="Live Preview">'
    + '<link rel="apple-touch-icon" href="/__icon.png"><link rel="icon" href="/__icon.png"><link rel="manifest" href="/__manifest.json">'
    + CLIENT(screen, v);
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, m => m + head);
  if (/<!doctype[^>]*>/i.test(html)) return html.replace(/<!doctype[^>]*>/i, m => m + head);
  return head + html;
}

// Home screen icon: an orange phone on a dark tile.
const inRect = (x, y, x0, y0, x1, y1, r) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.max(x0 + r, Math.min(x, x1 - r)), cy = Math.max(y0 + r, Math.min(y, y1 - r));
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
const ICON = png(180, 180, (x, y) => inRect(x, y, 62, 38, 118, 136, 8) || inRect(x, y, 78, 143, 102, 147, 2) ? [43, 36, 74] : inRect(x, y, 54, 26, 126, 154, 16) ? [255, 122, 69] : [20, 18, 31]);
const MANIFEST = JSON.stringify({ name: 'Live Preview', short_name: 'Live Preview', start_url: '/', display: 'standalone', background_color: '#000000', icons: [{ src: '/__icon.png', sizes: '180x180', type: 'image/png' }] });

// Images go inline, so sending ~/Desktop/shot.png does not serve the rest of the Desktop.
const imagePage = (data, ext) => `<!doctype html><html><head><style>html,body{margin:0;background:#000}img{display:block;width:100vw;height:auto}</style></head><body><img src="data:${TYPES[ext]};base64,${data.toString('base64')}"></body></html>`;

// The page a computer sees: scan to pair, and every screen live in a phone frame with its own QR.
function deskPage() {
  const cards = [...screens.keys()].reverse().map(n => `<figure><div class="phone"><iframe src="/s/${n}/?embed" title="${esc(n)}"></iframe></div>
<figcaption><div class="qr">${qrSvg(screenUrl(n), { border: 2 })}</div><div><b>${esc(n)}</b>${n === latest ? '<span>latest</span>' : ''}<a href="/s/${n}/?phone" target="_blank">${esc(screenUrl(n))}</a></div></figcaption></figure>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Phone preview</title>
<link rel="icon" href="/__icon.png"><style>
*{box-sizing:border-box}html{background:#0d0c14;color:#ecebf5;font:15px/1.5 -apple-system,system-ui,sans-serif}body{margin:0;padding:40px max(5vw,20px) 64px}
header{display:flex;gap:32px;align-items:center;flex-wrap:wrap;margin-bottom:44px}
header .qr{width:200px;border-radius:16px;overflow:hidden;flex:none}
h1{font-size:34px;line-height:1.1;margin:0 0 10px}p{margin:0 0 6px;color:#a7a3c2;max-width:52ch}code{color:#ff9a6e;font-size:14px}
.grid{display:flex;flex-wrap:wrap;gap:36px}figure{margin:0;width:300px}
.phone{width:300px;height:620px;border-radius:44px;padding:10px;background:#1d1b28;box-shadow:inset 0 0 0 2px #34314a,0 24px 60px #0008;overflow:hidden}
.phone iframe{width:390px;height:836px;border:0;border-radius:44px;transform:scale(.7179);transform-origin:0 0;background:#000}
figcaption{display:flex;gap:14px;align-items:center;margin-top:16px}figcaption .qr{width:84px;flex:none;border-radius:8px;overflow:hidden}
figcaption b{display:block;font-size:16px}figcaption span{font-size:12px;color:#14121f;background:#ff7a45;border-radius:99px;padding:1px 8px;margin-left:6px}
figcaption a{display:block;color:#a7a3c2;font-size:12px;word-break:break-all}.empty{color:#a7a3c2;border:1px dashed #34314a;border-radius:20px;padding:40px;max-width:520px}
</style>${CLIENT('', version, true)}</head><body>
<header><div class="qr">${qrSvg(`${base()}/`, { border: 2 })}</div><div><h1>Scan to preview on your phone</h1>
<p>Same Wi-Fi as this computer. The phone shows the latest screen and reloads by itself.</p><p>Full screen: on iPhone, Share &gt; Add to Home Screen; on Android, menu &gt; Add to Home screen.</p><p><code>${esc(base())}</code></p></div></header>
${cards ? `<div class="grid">${cards}</div>` : '<div class="empty">No screens yet. Ask your agent to design one and send it to your phone.</div>'}
</body></html>`;
}

const deviceName = (ua = '') => /iPhone/.test(ua) ? 'iPhone' : /iPad|Macintosh.*Mobile/.test(ua) ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet') : 'browser';
const describe = (only = () => true) => [...clients.values()].filter(c => !c.embed && only(c)).map(c => `${c.device} ${c.w}x${c.h} @${c.dpr}x, ${c.standalone ? 'full screen' : 'in browser'}, ${c.screen ? `on "${c.screen}"` : 'following the latest screen'}`);

function publish(html, folder, name) {
  version++;
  screens.delete(name); // re-insert so the order is "last sent last"
  screens.set(name, { html, folder, version });
  latest = name;
  const shows = c => !c.screen || c.screen === name;
  for (const [res, c] of clients) if (shows(c)) res.write(`data: ${version}\n\n`);
  return { version, phones: describe(shows), others: describe(c => !shows(c)).length };
}

function status() { return { version, phones: describe(), base: base(), urls: bases(), screens: [...screens.keys()] }; }

const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      let p; try { p = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end(); }
      const send = (code, type, body, cache = 'no-store') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': cache }); res.end(body); };

      if (p === '/__events') {
        const q = url.searchParams, screen = q.get('s') ?? '';
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write(`data: ${screen ? screens.get(screen)?.version ?? 0 : version}\n\n`); // a phone waking from sleep catches up
        clients.set(res, { screen, embed: q.has('embed'), w: +q.get('w') || 0, h: +q.get('h') || 0, dpr: +q.get('dpr') || 1, device: deviceName(q.get('ua')), standalone: q.get('sa') === '1' });
        const ping = setInterval(() => res.write(': ping\n\n'), 25000); // keeps proxies and sleepy radios from dropping the stream
        req.on('close', () => { clearInterval(ping); clients.delete(res); });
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
            const out = p === '/__status' ? status() : (({ html, folder, name }) => publish(String(html), folder ?? null, slug(name)))(JSON.parse(body));
            send(200, 'application/json', JSON.stringify(out));
          } catch { res.writeHead(400); res.end(); }
        });
        return;
      }
      if (p === '/__manifest.json') return send(200, 'application/manifest+json', MANIFEST);
      if (p === '/__icon.png') return send(200, 'image/png', ICON, 'max-age=86400');
      if (p === '/desk') return send(200, 'text/html; charset=utf-8', deskPage());

      // /s/<name>/ is one screen; everything else follows the latest screen.
      let name = latest, rest = p;
      const m = p.match(/^\/s\/([^/]+)(\/.*)?$/);
      if (m) {
        name = m[1]; rest = m[2] ?? '';
        if (!rest) { res.writeHead(301, { Location: `/s/${encodeURIComponent(name)}/${url.search}` }); return res.end(); } // relative assets need the slash
      }
      const sc = screens.get(name);
      if (rest === '/') {
        if (m && !sc) return send(404, 'text/html; charset=utf-8', prepare(waiting(`No screen named "${esc(name)}" yet.`), name, 0));
        return send(200, 'text/html; charset=utf-8', prepare(sc?.html ?? waiting('Connected.<br>Ask your agent to send a screen here.'), m ? name : '', m ? sc.version : version));
      }
      const file = sc?.folder && path.resolve(sc.folder, '.' + rest);
      if (!file || !file.startsWith(path.resolve(sc.folder) + path.sep)) { res.writeHead(404); return res.end(); }
      fs.readFile(file, (err, data) => err ? (res.writeHead(404), res.end()) : send(200, TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', data));
    });
    server.once('error', reject);
    server.listen(PORT, '0.0.0.0', () => { isServer = true; console.error(`phone-preview: open ${base()} on your phone, or http://localhost:${PORT}/desk on this computer`); resolve(); });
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

const TOOLS = [
  {
    name: 'send_to_phone',
    description: 'Show a mobile screen on real phones over Wi-Fi; phones with the preview open reload by themselves. '
      + 'Send one screen per call and do not draw a phone frame: the page fills the whole phone. '
      + 'Size with 100%/100vw instead of fixed pixel widths, pad for the notch and home bar with env(safe-area-inset-top) and env(safe-area-inset-bottom), '
      + 'and give <html> a solid background color, or the browser paints the status bar area white. '
      + 'Pass `html` for a self-contained page, or `file` for an HTML file (its whole folder is served on the Wi-Fi so relative images, fonts and CSS work; keep the design in its own folder) or an image (PNG, JPG, WebP, GIF, SVG), shown at full width. '
      + 'Give each distinct screen or state a `name` (e.g. "profile-verified"); sending the same name again updates it in place. '
      + 'The result gives the screen\'s own address and an inline SVG QR code for it. When you also build a mockup or design page for people, put that QR next to the matching phone frame with a short "Scan to view on your phone" line, so anyone can open that exact screen.',
    inputSchema: {
      type: 'object',
      properties: {
        html: { type: 'string', description: 'A complete HTML document.' },
        file: { type: 'string', description: 'Absolute path to an HTML file or an image. Use instead of html.' },
        name: { type: 'string', description: 'Short name of the screen or state, like "checkout" or "profile-verified". Defaults to the file name, or "screen".' },
      },
    },
  },
  {
    name: 'phone_status',
    description: 'Connected phones (device, CSS viewport size, pixel ratio, which screen they show), the screens sent so far, the address to open on a phone and a QR code for it. '
      + 'Call it before designing to size screens for the real device, or when the user asks how to connect a phone.',
    inputSchema: { type: 'object', properties: {} },
  },
];

const connectHelp = s => `To connect a phone: on the same Wi-Fi, scan the QR code or open ${s.urls.join(' or ')}. For full screen without browser bars, Share > Add to Home Screen (Android: menu > Add to Home screen) and open it from there. On this computer, http://localhost:${PORT}/desk shows every screen with its own QR code.`;

async function sendToPhone({ html, file, name }) {
  let folder = null;
  if (file) {
    const abs = path.resolve(file);
    if (!fs.existsSync(abs)) throw new Error(`no such file: ${abs}`);
    const ext = path.extname(abs).toLowerCase();
    if (IMAGES.has(ext)) html = imagePage(fs.readFileSync(abs), ext);
    else { html = fs.readFileSync(abs, 'utf8'); folder = path.dirname(abs); }
    name ??= path.basename(abs, ext);
  }
  if (!html) throw new Error('pass html or file');
  const n = slug(name ?? 'screen');
  const { version: v, phones, others } = await call('/__publish', () => publish(html, folder, n), { html, folder, name: n });
  const url = screenUrl(n);
  const lines = [
    phones.length ? `Sent "${n}" (version ${v}). Reloaded on ${phones.length} phone${phones.length > 1 ? 's' : ''}: ${phones.join('; ')}.`
      : others ? `Sent "${n}" (version ${v}). ${others} phone${others > 1 ? 's are' : ' is'} open on other screens and kept them; scan this screen's QR to open it.`
      : `Sent "${n}" (version ${v}) and kept for later; no phone is connected yet.`,
    `This screen's address: ${url}`,
    'QR code for it (inline SVG, put it next to this screen in any mockup page):',
    qrSvg(url, { border: 2 }),
  ];
  if (!phones.length && !others) lines.push(connectHelp(await call('/__status', status)));
  return lines.join('\n');
}

async function phoneStatus() {
  const s = await call('/__status', status);
  return [
    s.phones.length ? `Connected: ${s.phones.join('; ')}.` : 'No phone is connected.',
    s.screens.length ? `Screens: ${s.screens.join(', ')}.` : 'No screens sent yet.',
    connectHelp(s),
    'QR code for the address (inline SVG):',
    qrSvg(`${s.base}/`, { border: 2 }),
  ].join('\n');
}

const HANDLERS = { send_to_phone: sendToPhone, phone_status: phoneStatus };

// MCP over stdio: one JSON-RPC message per line. stdout carries the protocol only; logs go to stderr.
const reply = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
async function handle(m) {
  if (m.id === undefined) return; // notification
  switch (m.method) {
    case 'initialize':
      return reply({ id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'phone-preview', version: '1.1.0' } } });
    case 'tools/list': return reply({ id: m.id, result: { tools: TOOLS } });
    case 'ping': return reply({ id: m.id, result: {} });
    case 'tools/call': {
      const fn = HANDLERS[m.params?.name];
      if (!fn) return reply({ id: m.id, error: { code: -32602, message: `unknown tool: ${m.params?.name}` } });
      try { return reply({ id: m.id, result: { content: [{ type: 'text', text: await fn(m.params.arguments ?? {}) }] } }); }
      catch (e) { return reply({ id: m.id, result: { content: [{ type: 'text', text: `Failed: ${e.message}` }], isError: true } }); }
    }
    default: return reply({ id: m.id, error: { code: -32601, message: `method not found: ${m.method}` } });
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
    let m; try { m = JSON.parse(line); } catch { reply({ id: null, error: { code: -32700, message: 'parse error' } }); continue; }
    handle(m);
  }
});
process.stdin.on('end', () => process.exit(0));

startServer().catch(e => { if (e.code !== 'EADDRINUSE') console.error('phone-preview:', e.message); }); // port taken: forward to its owner
