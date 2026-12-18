// Binder Terminal updates itself: it looks for a newer version in the GitHub repository Felixjb8/binder-terminal-updates
// (latest.json there says which version is newest and gives a SHA-256 checksum for every file). An update replaces only
// Binder Terminal's own files, the same way the installer's quick update does: download, check every checksum, close
// the app, swap the files, sign the app again with Apple's built-in codesign tool and open it.
// If the repository is private, a read-only key (a GitHub fine-grained token for just that repository) can be saved
// on this Mac with the UPDATE KEY command; it is kept in a file only you can read and is sent only to GitHub.
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), { spawn } = require('child_process');

const REPO = process.env.BINDER_UPDATE_REPO || 'Felixjb8/binder-terminal-updates';
const FILES = ['binder-terminal.html', 'main.js', 'preload.js', 'package.json', 'feeds.txt', 'updater.js'];

const cmpVer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0 ? 1 : -1; } return 0; };

function create(o) {
  // o: { fetch(url, opts) -> Response, version, engine, keyFile, ua, appPath, quit(), base? (tests only) }
  const key = () => { try { return fs.readFileSync(o.keyFile, 'utf8').trim(); } catch (e) { return ''; } };
  async function get(file) {
    const k = key();
    const url = o.base ? o.base + file : k ? 'https://api.github.com/repos/' + REPO + '/contents/' + file + '?ref=main' : 'https://raw.githubusercontent.com/' + REPO + '/main/' + file;
    const headers = { 'User-Agent': o.ua || 'BinderTerminal' };
    if (k && !o.base) Object.assign(headers, { Authorization: 'Bearer ' + k, Accept: 'application/vnd.github.raw', 'X-GitHub-Api-Version': '2022-11-28' });
    const r = await o.fetch(url, { headers, cache: 'no-store' });
    if (!r.ok) {
      if ((r.status === 404 || r.status === 401 || r.status === 403) && !k) throw new Error('the update repository is private: make it public on GitHub, or save a key with UPDATE KEY');
      if (r.status === 401 || r.status === 403) throw new Error('GitHub did not accept the update key (UPDATE KEY to change it)');
      throw new Error('GitHub answered ' + r.status);
    }
    return Buffer.from(await r.arrayBuffer());
  }
  async function check() {
    const info = JSON.parse((await get('latest.json')).toString('utf8'));
    if (!info || !info.version || !info.files) throw new Error('latest.json is not readable');
    const base = { version: info.version, current: o.version, notes: Array.isArray(info.notes) ? info.notes.slice(0, 20).map(String) : [], date: info.date || '' };
    if (cmpVer(info.version, o.version) <= 0) return Object.assign(base, { status: 'current' });
    if (info.engine && o.engine && info.engine !== o.engine) return Object.assign(base, { status: 'installer' });   // a new Electron engine needs the full installer
    return Object.assign(base, { status: 'available', info });
  }
  async function install() {
    const s = await check(); if (s.status !== 'available') return s;
    const appDir = path.join(o.appPath, 'Contents', 'Resources', 'app');
    if (!/\.app$/.test(o.appPath) || !fs.existsSync(appDir)) throw new Error('Binder Terminal is not running from its app, so it cannot update itself here');
    try { fs.accessSync(appDir, fs.constants.W_OK); } catch (e) { throw new Error('this Mac does not let Binder Terminal change its own files: use the installer'); }
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'binder-update-')), newDir = path.join(work, 'app'); fs.mkdirSync(newDir);
    for (const f of FILES) {
      const meta = s.info.files[f]; if (!meta || !/^[0-9a-f]{64}$/.test(meta.sha256 || '')) throw new Error('latest.json has no checksum for ' + f);
      const buf = await get('app/' + f);
      if (crypto.createHash('sha256').update(buf).digest('hex') !== meta.sha256) throw new Error(f + ' did not match its checksum (try again in a few minutes)');
      fs.writeFileSync(path.join(newDir, f), buf);
    }
    const ver = String(s.version).replace(/[^0-9.]/g, '');
    const script = path.join(work, 'apply.sh');
    fs.writeFileSync(script, [
      '#!/bin/bash',
      '# Binder Terminal update: wait for the app to close, swap its files, sign it again, open it',
      'APP="$1"; NEW="$2"; VER="$3"; PID="$4"; WORK="$5"',
      'PB="${BINDER_PLISTBUDDY:-/usr/libexec/PlistBuddy}"; CS="${BINDER_CODESIGN:-codesign}"; OPEN="${BINDER_OPEN:-open}"',
      'for i in $(seq 1 100); do kill -0 "$PID" 2>/dev/null || break; sleep 0.2; done',
      'R="$APP/Contents/Resources"',
      'rm -rf "$WORK/old" && cp -R "$R/app" "$WORK/old" || exit 1',
      'if ! cp "$NEW/"* "$R/app/"; then rm -rf "$R/app" && cp -R "$WORK/old" "$R/app"; "$OPEN" "$APP"; exit 1; fi',
      '"$PB" -c "Set :CFBundleShortVersionString $VER" -c "Set :CFBundleVersion $VER" "$APP/Contents/Info.plist" >/dev/null 2>&1',
      '"$CS" --force --deep --sign - "$APP" >/dev/null 2>&1',
      '"$OPEN" "$APP"',
      'rm -rf "$WORK"',
      ''].join('\n'), { mode: 0o755 });
    const child = spawn('/bin/bash', [script, o.appPath, newDir, ver, String(process.pid), work], { detached: true, stdio: 'ignore', env: process.env });
    child.unref();
    setTimeout(() => o.quit(), 300);
    return Object.assign(s, { status: 'installing', info: undefined });
  }
  function setKey(k) {
    const v = String(k || '').trim();
    if (!v) { try { fs.unlinkSync(o.keyFile); } catch (e) {} return 'removed'; }
    if (!/^[A-Za-z0-9_]{20,255}$/.test(v)) throw new Error('that does not look like a GitHub key');
    fs.mkdirSync(path.dirname(o.keyFile), { recursive: true }); fs.writeFileSync(o.keyFile, v, { mode: 0o600 }); fs.chmodSync(o.keyFile, 0o600);
    return 'saved';
  }
  return { check, install, setKey, hasKey: () => !!key() };
}
module.exports = { create, cmpVer, FILES, REPO };
