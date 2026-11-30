// Shared QA helpers: a static file server for the repo and a browser with fake camera/microphone.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
let pw; try{ pw = require('playwright'); }catch(e){ pw = require('/opt/npm-tools/node_modules/playwright'); }
export const { chromium } = pw;
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

export function serve(port = 0){
  return new Promise(res => {
    const srv = http.createServer((req, rsp) => {
      let p = decodeURIComponent(req.url.split('?')[0]); if(p.endsWith('/')) p += 'index.html';
      const file = path.join(ROOT, p);
      if(!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()){ rsp.writeHead(404); rsp.end('not found'); return; }
      rsp.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(file).pipe(rsp);
    }).listen(port, '127.0.0.1', () => res({ srv, url: 'http://127.0.0.1:' + srv.address().port }));
  });
}
export async function launch(){
  return chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--allow-loopback-in-peer-connection',
    '--autoplay-policy=no-user-gesture-required', '--auto-select-desktop-capture-source=Entire screen', '--disable-features=WebRtcHideLocalIpsWithMdns'] });
}
// A fake YouTube player, because the sandbox has no internet. It keeps time like the real one so the sync engine can be exercised.
export const FAKE_YT = `
window.YT = { Player: function(id, o){
  const p = this; let state = -1, t = 0, at = 0, rate = 1, vid = null, vol = 100;
  const now = () => state === 1 ? t + (Date.now() - at) / 1000 * rate : t;
  const set = s => { if(state === 1){ t = now(); } state = s; at = Date.now(); o.events.onStateChange && o.events.onStateChange({ data: s }); };
  Object.assign(p, {
    loadVideoById(a){ vid = a.videoId; t = a.startSeconds || 0; set(3); setTimeout(() => set(1), 150); },
    cueVideoById(a){ vid = a.videoId; t = a.startSeconds || 0; set(5); },
    playVideo(){ if(vid && state !== 1){ set(1); } }, pauseVideo(){ if(state === 1) set(2); }, stopVideo(){ vid = null; t = 0; set(-1); },
    seekTo(x){ t = x; at = Date.now(); }, getCurrentTime: () => now(), getDuration: () => vid ? 600 : 0, getPlayerState: () => state,
    setPlaybackRate(r){ t = now(); at = Date.now(); rate = r; }, getPlaybackRate: () => rate, setVolume(v){ vol = v; }, getVolume: () => vol,
    getVideoData: () => ({ title: 'Fake video ' + vid, author: 'QA' }), __vid: () => vid
  });
  window.__ytp = p; document.getElementById(id).textContent = 'fake player';
  setTimeout(() => o.events.onReady && o.events.onReady(), 50);
} };
setTimeout(() => window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(), 20);`;

// One "person": their own page (tab) inside a shared browser context, so the demo backend syncs between them.
export async function person(ctx, base, { rules = true, mobile = false } = {}){
  const page = await ctx.newPage();
  if(mobile) await page.setViewportSize({ width: 390, height: 780 });
  const log = { errors: [], denials: [] };
  page.on('pageerror', e => log.errors.push('pageerror: ' + e.message));
  page.on('console', m => { if(m.type() === 'error' && !/Failed to load resource|net::ERR|fonts\.g/.test(m.text())) log.errors.push('console: ' + m.text()); });
  await page.addInitScript(() => { window.__VD_DENIALS = [];
    // remember what the app asks the screen-share picker for
    const md = navigator.mediaDevices; if(md && md.getDisplayMedia){ const real = md.getDisplayMedia.bind(md); md.getDisplayMedia = o => { (window.__gdm = window.__gdm || []).push(o); return real(o); }; } });
  await page.goto(base + '/web/index.html' + (rules ? '?rules=1' : ''));
  page.log = log;
  page.denials = () => page.evaluate(() => window.__VD_DENIALS.splice(0));
  return page;
}
export async function signUp(page, { name, photo = false }){
  await page.waitForSelector('#demoName', { state: 'visible' });
  await page.fill('#demoName', name); await page.click('#demoGo');
  await page.waitForSelector('#pfName', { state: 'visible' });
  if(photo){ await page.setInputFiles('#pfFile', path.join(ROOT, 'web', 'icon-192.png')); await page.waitForSelector('#pfPhotos .slot.filled'); }
  await page.check('#pfAgree'); await page.click('#pfSave');
  await page.waitForSelector('#viewRooms:not([hidden])');
}
// Host starts a room and returns { code, link }. The invite sheet is left open.
export async function startRoom(host){
  await host.click('#startRoomBtn'); await host.waitForSelector('#sheetBody input');
  const link = await host.inputValue('#sheetBody input'); return { link, code: new URL(link).searchParams.get('join') };
}
// Guest opens the invite link (keeping the page's own test flags) and lands in the room; host opens it too.
export async function pair(host, guest){
  const { link, code } = await startRoom(host);
  const u = new URL(guest.url()); u.searchParams.set('join', code); u.hash = '';
  await guest.goto(u.toString()); await guest.waitForSelector('#viewRoom:not([hidden])', { timeout: 8000 });
  await host.waitForSelector('#matchOverlay:not([hidden])', { timeout: 6000 }); await host.click('#matchOpen'); await host.waitForSelector('#viewRoom:not([hidden])');
  return { link, code };
}
// The app ships with everything free. These suites also test the paid setup you can switch on later,
// by serving settings.js with the Plus gates turned on.
export function paidSettings(){
  return fs.readFileSync(path.join(ROOT, 'web', 'settings.js'), 'utf8') + '\nwindow.APP_SETTINGS.plusGates = { video: true, screenShare: true, longVoiceNotes: true }; window.APP_SETTINGS.gifts = true;\n';
}
export const uidOf = page => page.evaluate(() => sessionStorage.getItem('vd-demo-uid'));
export const sleep = ms => new Promise(r => setTimeout(r, ms));

export class Report {
  constructor(){ this.rows = []; this.section = ''; }
  sec(s){ this.section = s; console.log('\n## ' + s); }
  ok(name, cond, detail){ this.rows.push({ section: this.section, name, pass: !!cond, detail: detail || '' }); console.log((cond ? '  PASS ' : '  FAIL ') + name + (detail && !cond ? '  → ' + detail : '')); return !!cond; }
  async step(name, fn){ try{ const r = await fn(); return this.ok(name, r !== false, r === false ? 'returned false' : ''); }catch(e){ return this.ok(name, false, String(e.message || e).split('\n')[0].slice(0, 220)); } }
  get failed(){ return this.rows.filter(r => !r.pass); }
}
