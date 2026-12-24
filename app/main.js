// Binder Terminal: standalone Mac app (Electron).
// Opens the terminal page in its own window and keeps the news feeds fresh.
const { app, BrowserWindow, shell, net, nativeTheme, ipcMain, Tray, Menu, nativeImage, session, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

app.setName('Binder Terminal');
// Let the live TV stream start with sound when you press play
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (!app.requestSingleInstanceLock()) { app.quit(); }

const SUPPORT = path.join(app.getPath('appData'), 'Binder Terminal');
app.setPath('userData', path.join(SUPPORT, 'app'));
const FEEDS_JS = path.join(SUPPORT, 'app', 'feeds.js');
const TV_JS = path.join(SUPPORT, 'app', 'tv.js');
const FEEDS = fs.readFileSync(path.join(__dirname, 'feeds.txt'), 'utf8').split('\n').map(s => s.trim()).filter(Boolean);
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

// Download every news feed straight from the publisher (no browser limits here),
// and save them where the page picks them up.
async function fetchFeed(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await net.fetch(url, { headers: { 'User-Agent': UA }, signal: ctl.signal });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    return buf.length ? buf.toString('base64') : null;
  } catch (e) { return null; } finally { clearTimeout(timer); }
}
async function refreshNews() {
  const results = await Promise.all(FEEDS.map(async u => [u, await fetchFeed(u)]));
  const items = {};
  results.forEach(([u, b64]) => { if (b64) items[u] = b64; });
  if (!Object.keys(items).length) return;
  fs.mkdirSync(path.dirname(FEEDS_JS), { recursive: true });
  fs.writeFileSync(FEEDS_JS + '.tmp', 'window.__MERIDIAN_FEEDS=' + JSON.stringify({ ts: Date.now(), items }) + ';\n');
  fs.renameSync(FEEDS_JS + '.tmp', FEEDS_JS);
}

// Bloomberg TV listings (US channel) for the TV Guide tab, refreshed every 6 hours
async function fetchText(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await net.fetch(url, { headers: { 'User-Agent': UA }, signal: ctl.signal });
    return r.ok ? await r.text() : null;
  } catch (e) { return null; } finally { clearTimeout(timer); }
}
const decodeEntities = (t) => t.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const nyDate = (offsetDays) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(Date.now() + offsetDays * 86400000));
async function refreshTV() {
  const all = {}; let tz = null;
  for (const off of [-1, 0, 1, 2, 3, 4, 5, 6, 7]) {
    const html = await fetchText('https://www.tvpassport.com/tv-listings/stations/bloomberg-tv-usa/1856/' + nyDate(off));
    if (!html) continue;
    if (!tz) { const m = html.match(/<option value="([^"]+)"\s*selected/); if (m) tz = m[1]; }
    for (const tag of html.match(/<div id="itemheader\d+"[^>]*>/g) || []) {
      const g = (k) => { const m = tag.match(new RegExp(k + '="([^"]*)"')); return m ? decodeEntities(m[1]) : ''; };
      const st = g('data-st'); if (!st) continue;
      all[st] = { st, dur: +g('data-duration') || 0, name: g('data-showName'), ep: g('data-episodeTitle'), desc: g('data-description').slice(0, 220), live: g('data-live') === '1', type: g('data-showType') };
    }
  }
  const items = Object.keys(all).sort().map(k => all[k]);
  if (items.length < 10) return;
  fs.mkdirSync(path.dirname(TV_JS), { recursive: true });
  fs.writeFileSync(TV_JS + '.tmp', 'window.__BINDER_TV=' + JSON.stringify({ ts: Date.now(), tz: tz || 'America/New_York', items }) + ';\n');
  fs.renameSync(TV_JS + '.tmp', TV_JS);
}

// Data downloads for the page: economic data (FRED), calendars, options, holders, filings, analyst estimates,
// statements and company news (Nasdaq), US oil inventories (EIA), German power prices (Energy-Charts),
// Fed meeting dates (federalreserve.gov) and live plane positions (adsb.lol). Only these sites are allowed.
// 3.2 adds free public data: NY Fed, US Treasury, BIS, CFTC, Cboe, OKX, DefiLlama, IMF, TSA, GDACS, USGS, OECD, ECB,
// Bank of England, Cleveland Fed, Wikipedia, mempool.space, alternative.me, ApeWisdom, Kalshi and IMF PortWatch.
const APP_UA = 'BinderTerminal/3.4 (personal desktop app)';
const DATA_HOSTS = { 'fred.stlouisfed.org': 'curl/8.4.0', 'api.nasdaq.com': UA, 'www.nasdaq.com': UA, 'ir.eia.gov': UA, 'api.energy-charts.info': UA, 'www.federalreserve.gov': UA, 'api.adsb.lol': UA,
  'markets.newyorkfed.org': UA, 'www.treasurydirect.gov': UA, 'api.fiscaldata.treasury.gov': UA, 'stats.bis.org': UA, 'publicreporting.cftc.gov': UA,
  'www.cboe.com': UA, 'cdn.cboe.com': UA, 'www.okx.com': UA, 'stablecoins.llama.fi': UA, 'api.llama.fi': UA, 'www.imf.org': 'curl/8.4.0', 'www.tsa.gov': UA,
  'www.gdacs.org': UA, 'earthquake.usgs.gov': UA, 'en.wikipedia.org': APP_UA, 'sdmx.oecd.org': UA, 'data-api.ecb.europa.eu': UA, 'www.ecb.europa.eu': UA,
  'www.bankofengland.co.uk': UA, 'www.clevelandfed.org': UA, 'raw.githubusercontent.com': UA, 'mempool.space': UA, 'api.alternative.me': UA,
  'apewisdom.io': UA, 'api.elections.kalshi.com': UA, 'services9.arcgis.com': UA,
  // 3.3: SEC filings, FINRA short volume, trading halts, Treasury, EIA, drought, NY Fed, uncertainty index, Bundesbank, World Bank,
  // press-release wires, StockTwits, Bloomberg podcasts, USDA, ifo and ZEW
  'data.sec.gov': UA, 'www.sec.gov': UA, 'efts.sec.gov': UA, 'cdn.finra.org': UA, 'www.nasdaqtrader.com': UA, 'home.treasury.gov': UA, 'www.eia.gov': UA,
  'usdmdataservices.unl.edu': UA, 'www.newyorkfed.org': UA, 'www.matteoiacoviello.com': UA, 'api.statistiken.bundesbank.de': UA,
  'api.worldbank.org': UA, 'www.prnewswire.com': UA, 'www.globenewswire.com': UA, 'feed.businesswire.com': UA, 'api.stocktwits.com': UA,
  'itunes.apple.com': UA, 'news.google.com': UA, 'www.omnycontent.com': UA, 'www.usda.gov': UA, 'alfred.stlouisfed.org': 'curl/8.4.0',
  // 3.4: price history for Binder's own charts (Yahoo answers a plain browser name; it refuses the full one with 429)
  'query1.finance.yahoo.com': 'Mozilla/5.0', 'query2.finance.yahoo.com': 'Mozilla/5.0' };
async function dataFetch(url) {
  let u; try { u = new URL(String(url)); } catch (e) { throw new Error('bad url'); }
  if (u.protocol !== 'https:' || !DATA_HOSTS[u.hostname]) throw new Error('host not allowed');
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 25000);
  try {
    const r = await net.fetch(u.href, { headers: { 'User-Agent': DATA_HOSTS[u.hostname], Accept: '*/*' }, signal: ctl.signal });
    if (!r.ok) throw new Error('http ' + r.status);
    return { r, timer };
  } catch (e) { clearTimeout(timer); throw e; }
}
ipcMain.handle('binder-get', async (_e, url) => { const { r, timer } = await dataFetch(url); try { return await r.text(); } finally { clearTimeout(timer); } });
// spreadsheets and zip files (Excel downloads, SEC archives) come back as bytes
ipcMain.handle('binder-getbin', async (_e, url) => { const { r, timer } = await dataFetch(url); try { return new Uint8Array(await r.arrayBuffer()); } finally { clearTimeout(timer); } });

// GRAB: a picture of the window, saved to Downloads and opened (share it from Preview)
ipcMain.handle('binder-grab', async (e, name) => {
  const img = await e.sender.capturePage();
  const safe = String(name || '').replace(/[\/\\:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Binder screen';
  const dir = app.getPath('downloads'); let f = path.join(dir, safe + '.png');
  for (let i = 2; fs.existsSync(f); i++) f = path.join(dir, safe + ' (' + i + ').png');
  fs.writeFileSync(f, img.toPNG()); shell.openPath(f);
  return path.basename(f);
});

// Sync with the iPhone: watchlist, price alerts and notes in one small file in iCloud Drive (folder "Binder Terminal").
// The iPhone app is pointed at the same folder once; both read it every minute and write it when something changes.
// The trading bot has two files of its own there (bot.json, botAsk.json): its copy is written every half hour, and in sync.json it could replace a change of the other device that is still on its way.
const ICLOUD = path.join(app.getPath('home'), 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
const SYNC_DIR = path.join(ICLOUD, 'Binder Terminal'), syncFile = n => path.join(SYNC_DIR, (n === 'bot' || n === 'botAsk' ? n : 'sync') + '.json');
ipcMain.handle('binder-sync-status', async () => fs.existsSync(ICLOUD) ? (fs.existsSync(SYNC_DIR) ? 'Binder Terminal' : '') : 'no-icloud');
ipcMain.handle('binder-sync-pick', async () => {   // on the Mac there is nothing to pick: make the folder in iCloud Drive
  if (!fs.existsSync(ICLOUD)) throw new Error('iCloud Drive is off on this Mac (System Settings > Apple Account > iCloud > iCloud Drive)');
  fs.mkdirSync(SYNC_DIR, { recursive: true }); return 'Binder Terminal';
});
ipcMain.handle('binder-sync-read', async (_e, name) => { try { return fs.readFileSync(syncFile(name), 'utf8'); } catch (e) { return ''; } });
ipcMain.handle('binder-sync-write', async (_e, text, name) => {
  const t = String(text || ''); if (t.length > 5e6 || !t.startsWith('{')) throw new Error('bad sync data');
  fs.mkdirSync(SYNC_DIR, { recursive: true }); const to = syncFile(name), tmp = to + '.tmp'; fs.writeFileSync(tmp, t); fs.renameSync(tmp, to); return true;
});

// Live link for Excel: a small web page on this Mac only (127.0.0.1) with the latest prices the terminal sends.
// Excel's web query (the .iqy file the terminal saves) reads it and refreshes it.
const http = require('http');
const XL_PORT = 47321; let xlRows = null, xlServer = null;
const xlEsc = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function xlStart() {
  if (xlServer) return;
  xlServer = http.createServer((req, res) => {
    const rows = xlRows || [['No data yet: open Binder Terminal']];
    if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
    if (req.url.startsWith('/quotes.csv')) { res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(rows.map(r => r.map(c => /[",\n]/.test(String(c)) ? '"' + String(c).replace(/"/g, '""') + '"' : c).join(',')).join('\n')); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('<!doctype html><html><head><meta charset="utf-8"><title>Binder Terminal prices</title></head><body><table>' + rows.map((r, i) => '<tr>' + r.map(c => (i ? '<td>' : '<th>') + xlEsc(c) + (i ? '</td>' : '</th>')).join('') + '</tr>').join('') + '</table></body></html>');
  });
  xlServer.on('error', () => { xlServer = null; });
  xlServer.listen(XL_PORT, '127.0.0.1');
}
ipcMain.on('binder-excel', (_e, rows) => { if (Array.isArray(rows)) { xlRows = rows.slice(0, 5000).map(r => (Array.isArray(r) ? r : []).slice(0, 40)); xlStart(); } });
ipcMain.handle('binder-excel-file', async () => {
  xlStart();
  const f = path.join(app.getPath('downloads'), 'Binder Terminal live prices.iqy');
  fs.writeFileSync(f, 'WEB\r\n1\r\nhttp://127.0.0.1:' + XL_PORT + '/prices.html\r\n');
  shell.showItemInFolder(f);
  return path.basename(f);
});

// Menu bar ticker: the page sends a short text every few seconds
let tray = null;
ipcMain.on('binder-tray', (e, text) => {
  text = String(text || '').slice(0, 60);
  if (!text) { if (tray) { tray.destroy(); tray = null; } return; }
  if (!tray) {
    tray = new Tray(nativeImage.createEmpty());
    tray.setToolTip('Binder Terminal');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Show Binder Terminal', click: () => { if (win) { win.show(); win.focus(); } else createWindow(); } },
      { label: 'Hide menu bar ticker', click: () => { if (tray) { tray.destroy(); tray = null; } if (win) win.webContents.send('binder-tray-off'); } },
      { type: 'separator' },
      { label: 'Quit Binder Terminal', click: () => app.quit() }
    ]));
  }
  tray.setTitle(text, { fontType: 'monospacedDigit' });
});

// TV mini player: a small always-on-top window with an official YouTube live stream (Bloomberg TV by default)
const BTV_CH = 'UCIALMKvObZNtJ6AmdCLP7Lg';
const tvEmbedUrl = ch => 'https://www.youtube.com/embed/live_stream?channel=' + ch + '&autoplay=1&playsinline=1';
const YT_OK = /^https:\/\/(www\.|m\.)?(youtube\.com|youtube-nocookie\.com|accounts\.google\.com)\//;
let tvWin = null;
// Keep an embedded page on its own site: links elsewhere open in the normal web browser instead
function lockTo(wc, ok) {
  wc.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  wc.on('will-navigate', (e, url) => { if (!ok.test(url)) { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url); } });
}
const lockToYouTube = (wc) => lockTo(wc, YT_OK);
ipcMain.on('binder-tv-pop', (_e, chRaw) => {
  const ch = /^UC[\w-]{22}$/.test(String(chRaw || '')) ? String(chRaw) : BTV_CH;   // only a YouTube channel id
  if (tvWin) { if (tvWin.binderCh !== ch) { tvWin.binderCh = ch; tvWin.loadURL(tvEmbedUrl(ch), { httpReferrer: 'https://local.binder.terminal/', userAgent: app.userAgentFallback.replace(/\s(Electron|binder-?terminal|binder ?terminal)\/\S+/gi, '') }); } tvWin.show(); tvWin.focus(); return; }
  tvWin = new BrowserWindow({ width: 576, height: 324, minWidth: 320, minHeight: 180, alwaysOnTop: true, backgroundColor: '#000000', title: 'Live TV · Binder', autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, partition: 'persist:btv' } });
  tvWin.setAspectRatio(16 / 9);
  tvWin.setAlwaysOnTop(true, 'floating');
  lockToYouTube(tvWin.webContents);
  tvWin.binderCh = ch;
  tvWin.loadURL(tvEmbedUrl(ch), { httpReferrer: 'https://local.binder.terminal/', userAgent: app.userAgentFallback.replace(/\s(Electron|binder-?terminal|binder ?terminal)\/\S+/gi, '') });
  tvWin.on('closed', () => { tvWin = null; });
});

// Embedded pages inside the app (<webview>): only the YouTube TV player and VesselFinder's live ship map,
// each in its own storage, with no access to the app and no extra permissions.
const VF_OK = /^https:\/\/([a-z0-9-]+\.)*vesselfinder\.com\//;
const WEBVIEWS = [[/^https:\/\/www\.youtube(-nocookie)?\.com\/embed\//, 'persist:btv'], [/^https:\/\/www\.vesselfinder\.com\//, 'persist:ships']];
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (ev, webPreferences, params) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false; webPreferences.contextIsolation = true; webPreferences.sandbox = true;
    if (!WEBVIEWS.some(([ok, part]) => ok.test(params.src || '') && params.partition === part)) ev.preventDefault();
  });
  if (contents.getType() === 'webview') { if (contents.session === session.fromPartition('persist:ships')) lockTo(contents, VF_OK); else lockToYouTube(contents); }
});

// One-page PDF reports: the page lays the report out for printing, this saves it to Downloads and opens it
ipcMain.handle('binder-pdf', async (e, name) => {
  const safe = String(name || '').replace(/[\/\\:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Binder report';
  const data = await e.sender.printToPDF({ printBackground: true, pageSize: 'A4', margins: { top: 0, bottom: 0, left: 0, right: 0 } });   // the page itself has white margins
  const dir = app.getPath('downloads'); let f = path.join(dir, safe + '.pdf');
  for (let i = 2; fs.existsSync(f); i++) f = path.join(dir, safe + ' (' + i + ').pdf');
  fs.writeFileSync(f, data); shell.openPath(f);
  return path.basename(f);
});

// Updates (see updater.js): checked a minute after start and every 6 hours; the page shows an UPDATE button when one is ready
const updater = require('./updater.js').create({ fetch: (u, o) => net.fetch(u, o), version: require('./package.json').version, engine: process.versions.electron,
  keyFile: path.join(SUPPORT, 'app', 'update-key'), ua: APP_UA, appPath: path.resolve(process.execPath, '..', '..', '..'), quit: () => app.quit() });
const errOf = e => ({ status: 'error', error: String((e && e.message) || e) });
ipcMain.handle('binder-update-check', () => updater.check().then(s => (delete s.info, s), errOf));
ipcMain.handle('binder-update-install', () => updater.install().catch(errOf));
ipcMain.handle('binder-update-key', (_e, k) => { try { return updater.setKey(k); } catch (e) { return errOf(e); } });

// 3.6: the STOCKS and ANALYST screens read Felix's private research data (repository Felixjb8/binder-algo) with a
// read-only GitHub key. The key is encrypted with the Mac's Keychain (Electron safeStorage), kept in a file only
// you can read, never handed to the page, and only ever sent to that one repository on GitHub.
const DATA_KEY_FILE = path.join(SUPPORT, 'app', 'data-key.enc');
const PRIVATE_PREFIX = '/repos/Felixjb8/binder-algo/contents/';
function dataKey() {
  try { const buf = fs.readFileSync(DATA_KEY_FILE); return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : ''; } catch (e) { return ''; }
}
ipcMain.handle('binder-data-key', (_e, k) => {
  const v = String(k || '').trim();
  if (!v) { try { fs.unlinkSync(DATA_KEY_FILE); } catch (e) {} return 'removed'; }
  if (!/^[A-Za-z0-9_]{20,255}$/.test(v)) return { status: 'error', error: 'that does not look like a GitHub key' };
  if (!safeStorage.isEncryptionAvailable()) return { status: 'error', error: 'the Mac Keychain is not available, so the key cannot be stored safely' };
  fs.mkdirSync(path.dirname(DATA_KEY_FILE), { recursive: true });
  fs.writeFileSync(DATA_KEY_FILE, safeStorage.encryptString(v), { mode: 0o600 }); fs.chmodSync(DATA_KEY_FILE, 0o600);
  return 'saved';
});
ipcMain.handle('binder-data-key-status', () => !!dataKey());
ipcMain.handle('binder-private-get', async (_e, url) => {
  let u; try { u = new URL(String(url)); } catch (e) { throw new Error('bad url'); }
  if (u.protocol !== 'https:' || u.hostname !== 'api.github.com' || !u.pathname.startsWith(PRIVATE_PREFIX) || /\.\./.test(u.pathname)) throw new Error('not the private research repository');
  const k = dataKey(); if (!k) throw new Error('no-key');
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 25000);
  try {
    const r = await net.fetch(u.href, { headers: { 'User-Agent': APP_UA, Authorization: 'Bearer ' + k, Accept: 'application/vnd.github.raw+json', 'X-GitHub-Api-Version': '2022-11-28' }, signal: ctl.signal, cache: 'no-store' });
    if (r.status === 401 || r.status === 403) throw new Error('key-rejected');
    if (r.status === 404) throw new Error('not-found');
    if (!r.ok) throw new Error('http ' + r.status);
    return await r.text();
  } finally { clearTimeout(timer); }
});
function updateCheckAuto() {
  updater.check().then(s => { if (s.status === 'available' || s.status === 'installer') { delete s.info; BrowserWindow.getAllWindows().forEach(w => w.webContents.send('binder-update', s)); } }).catch(() => {});
}

let win = null;
function createWindow() {
  win = new BrowserWindow({
    width: 1600, height: 1000, minWidth: 900, minHeight: 600,
    backgroundColor: '#000000', title: 'Binder Terminal', show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: true, preload: path.join(__dirname, 'preload.js') }
  });
  const page = pathToFileURL(path.join(__dirname, 'binder-terminal.html')).href;
  win.loadURL(page + '#feeds=' + pathToFileURL(FEEDS_JS).href + '&tv=' + pathToFileURL(TV_JS).href);
  win.once('ready-to-show', () => win.show());
  // Launchpad panels can open in their own window; news links and chart links open in your normal browser
  const external = ({ url }) => {
    if (url.startsWith(page + '#')) return { action: 'allow', overrideBrowserWindowOptions: { width: 900, height: 620, backgroundColor: '#000000', title: 'Binder Terminal', autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: true, preload: path.join(__dirname, 'preload.js') } } };
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  };
  win.webContents.setWindowOpenHandler(external);
  win.webContents.on('did-create-window', (child) => {
    child.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
    child.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url); } });
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:')) { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url); }
  });
  // If the page has crashed (out of memory, a fault of the browser), load it again, as the iPhone app does: otherwise the window stays black and the bot stands still. After a second, but only once a
  // minute if it goes on crashing
  let crashes = [];
  win.webContents.on('render-process-gone', (_e, d) => {
    if (!win || d.reason === 'clean-exit') return; const now = Date.now(); crashes = crashes.filter(t => now - t < 6e5).concat(now);
    setTimeout(() => { if (win) win.reload(); }, crashes.length > 3 ? 6e4 : 1e3);
  });
  win.on('closed', () => { win = null; });
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => {
  nativeTheme.themeSource = 'dark';
  // the embedded TV player and ship map get no camera, microphone, location or notification access
  for (const part of ['persist:btv', 'persist:ships']) { const ses = session.fromPartition(part); ses.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'fullscreen')); ses.setPermissionCheckHandler((_wc, perm) => perm === 'fullscreen'); }
  // Excel exports go straight into your Downloads folder
  session.defaultSession.on('will-download', (_e, item) => {
    const dir = app.getPath('downloads'), name = item.getFilename() || 'Binder export.xlsx', ext = path.extname(name), base = name.slice(0, name.length - ext.length);
    let p = path.join(dir, name), i = 1;
    while (fs.existsSync(p)) p = path.join(dir, base + ' (' + (i++) + ')' + ext);
    item.setSavePath(p);
  });
  refreshNews();
  setInterval(refreshNews, 2 * 60 * 1000);
  refreshTV();
  setInterval(refreshTV, 6 * 60 * 60 * 1000);
  createWindow();
  app.on('activate', () => { if (!win) createWindow(); });
  setTimeout(updateCheckAuto, 60 * 1000);
  setInterval(updateCheckAuto, 6 * 60 * 60 * 1000);
});
app.on('window-all-closed', () => app.quit());
