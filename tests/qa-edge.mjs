// Edge cases, then the app exactly as shipped.   Run:  node tests/qa-edge.mjs
import fs from 'node:fs';
import path from 'node:path';
import { serve, launch, person, signUp, startRoom, pair, uidOf, sleep, Report, ROOT, paidSettings } from './lib.mjs';

const R = new Report();
const { srv, url } = await serve();
const browser = await launch();
const newCtx = async paid => { const c = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await c.route('**/*', r => { const u = r.request().url(); if(paid && u.startsWith(url + '/web/settings.js')) return r.fulfill({ contentType: 'text/javascript', body: paidSettings() }); return u.startsWith(url) ? r.continue() : r.abort(); }); return c; };
const text = (p, sel) => p.textContent(sel).then(t => (t || '').trim());
const waitText = (p, sel, re, ms = 6000) => p.waitForFunction(([s, src]) => { const n = document.querySelector(s); return !!n && !n.hidden && new RegExp(src, 'i').test(n.textContent); }, [sel, re.source], { timeout: ms });
const adminGet = (p, pth) => p.evaluate(async pth => (await import('/web/js/backend.js')).B.demo.db.get(pth), pth);
const openRoomWith = async (p, name) => { await p.click('#nav a[data-tab=rooms]'); await p.click('#roomsList a:has-text("' + name + '")'); await p.waitForSelector('#viewRoom:not([hidden])'); };
const joinUrl = (p, code) => { const u = new URL(p.url()); u.searchParams.set('join', code); u.hash = ''; return u.toString(); };

let ctx = await newCtx(false), A, B, C;
try{
  A = await person(ctx, url); await signUp(A, { name: 'Asha' });
  B = await person(ctx, url); await signUp(B, { name: 'Ben' });
  C = await person(ctx, url); await signUp(C, { name: 'Cy' });
  const bId = await uidOf(B), bName = 'Ben', otherId = bId;
  const { code: room } = await pair(A, B);
  await A.denials(); await B.denials();

  /* ───────── cancelled invites ───────── */
  R.sec('A. Cancelling an invite');
  const inv2 = await startRoom(C);
  await C.click('#sheetBtns button:has-text("Cancel this invite")');
  await R.step('A cancelled invite disappears from the list', async () => { await waitText(C, '#toast', /Invite cancelled/); await sleep(300); return !/Waiting for someone/.test(await text(C, '#roomsList')); });
  await A.click('#roomBack'); await A.fill('#joinIn', inv2.link); await A.click('#joinBtn');
  await R.step('…and its link no longer lets anyone in', () => waitText(A, '#toast', /isn’t valid any more/));
  await openRoomWith(A, bName); await A.denials();

  /* ───────── dropped connection mid-call ───────── */
  R.sec('B. A call when one person’s tab closes or reloads');
  await A.click('#voiceBtn'); await waitText(B, '#ringOverlay', /Asha/); await B.click('#ringVoice');
  await waitText(A, '#callInfo', new RegExp('On a call with ' + bName), 12000);
  await B.reload();
  await R.step('Asha is told they left, and her call ends cleanly', async () => { await waitText(A, '#toast', /left the call/, 6000); await A.waitForSelector('#callBar', { state: 'hidden' }); });
  R.ok('No stale “in a call” record is left behind', !(await adminGet(A, 'rooms/' + room + '/call/members')));
  await R.step('After reloading, the other person is back in the same room with the history', async () => { await B.waitForSelector('#viewRoom:not([hidden])', { timeout: 6000 }); return /Asha/.test(await text(B, '#roomName')) && /started a voice call/.test(await text(B, '#chat')); });

  /* ───────── nobody answers ───────── */
  R.sec('C. A call nobody answers (40-second ring)');
  await B.click('#roomBack'); await B.waitForSelector('#viewRooms:not([hidden])');
  await sleep(500); await A.click('#voiceBtn');
  await R.step('The phone rings even when they aren’t in the room', () => waitText(B, '#ringOverlay', /Asha[\s\S]*is calling/, 5000));
  await R.step('After 40 seconds Asha is told there was no answer', () => waitText(A, '#toast', /No answer/, 45000));
  await R.step('The ringing stops on the other side', () => B.waitForSelector('#ringOverlay', { state: 'hidden', timeout: 4000 }));
  await openRoomWith(B, 'Asha');
  await R.step('A “Missed call” note is left in the chat', () => waitText(B, '#chat', /Missed call from Asha/));
  R.ok('Nothing left ringing in the database', !(await adminGet(A, 'rings/' + otherId)));

  /* ───────── editing, deleting, signing back in ───────── */
  R.sec('D. Editing your name, deleting your messages, signing out and back in');
  await A.click('#roomBack'); await A.click('#nav a[data-tab=me]'); await A.click('#meCard .btn');
  await A.waitForSelector('#pfName', { state: 'visible' }); await A.fill('#pfName', 'Asha K'); await A.click('#pfSave');
  await R.step('A new name shows on the You tab', () => waitText(A, '#meCard', /Asha K/));
  await R.step('…and in the other person’s open room without reloading', () => waitText(B, '#roomName', /Asha K/, 5000));
  await openRoomWith(A, bName);
  await A.fill('#msgIn', 'message to delete'); await A.keyboard.press('Enter'); await waitText(B, '#chat', /message to delete/);
  await A.click('#roomMenu'); await A.click('#sheetBtns button:has-text("Delete my messages")'); await A.click('#sheetBtns button:has-text("Delete my messages")');
  await R.step('“Delete my messages” clears them for both people', async () => { await waitText(A, '#toast', /messages are deleted/); await sleep(400); return !/message to delete/.test(await text(B, '#chat')); });
  await A.click('#roomBack'); await A.click('#nav a[data-tab=me]'); await A.click('#signOutBtn');
  await A.waitForSelector('#demoAccounts button', { timeout: 6000 });
  R.ok('Signing out shows Asha as offline', await B.waitForFunction(() => !/Here now/.test(document.getElementById('roomSub').textContent), null, { timeout: 5000 }).then(() => true).catch(() => false));
  await A.click('#demoAccounts button:has-text("Asha")');
  await R.step('Signing back in returns to the app with the room still there', async () => { await A.waitForSelector('#shell:not([hidden])', { timeout: 6000 }); return waitText(A, '#roomsList', new RegExp(bName)); });
  const den = (await A.denials()).concat(await B.denials()).concat(await C.denials());
  R.ok('No rule refusals in any of the above', den.length === 0, JSON.stringify(den));
  R.ok('No JavaScript errors', [A, B, C].flatMap(p => p.log.errors).length === 0, [A, B, C].flatMap(p => p.log.errors).slice(0, 3).join(' | '));
  await ctx.close();

  /* ───────── as shipped ───────── */
  R.sec('E. Exactly as shipped: everything free, no test hooks');
  ctx = await newCtx(false);
  const P = await person(ctx, url, { rules: false }); await signUp(P, { name: 'Priya' });
  const Q = await person(ctx, url, { rules: false }); await signUp(Q, { name: 'Sam' });
  await pair(P, Q);
  await P.fill('#msgIn', 'hi'); await P.keyboard.press('Enter');
  await R.step('Start a room, invite, join and chat all work', () => waitText(Q, '#chat', /hi/));
  const hasVideo = p => p.waitForFunction(() => { const t = document.querySelector('.tile.remote'), v = t && t.querySelector('video'); return v && v.videoWidth > 0 && !t.classList.contains('novideo'); }, null, { timeout: 12000 });
  await P.click('#videoBtn');
  await R.step('A video call starts with no upgrade prompt', async () => { await waitText(Q, '#ringOverlay', /Priya[\s\S]*video calling/); return (await P.isVisible('#callBar')) && (await P.isHidden('#sheet')); });
  await Q.click('#ringVideo');
  await R.step('Both see each other on video, side by side', async () => { await hasVideo(P); await hasVideo(Q); });
  await P.screenshot({ path: path.join(ROOT, 'tests', 'shots', '18-video-call-desktop.png') });
  await Q.click('#shareToggle');
  await R.step('Screen sharing opens the sharing guide, not an upgrade prompt', () => waitText(Q, '#sheetTitle', /^Share your screen$/));
  await Q.click('#sheetBtns button:has-text("Choose what to share")');
  await R.step('The shared screen arrives with its sound', async () => { await P.waitForFunction(() => { const v = document.getElementById('screenVideo'); return !document.getElementById('screenPane').hidden && v.videoWidth > 0; }, null, { timeout: 12000 }); return P.evaluate(() => document.getElementById('screenVideo').srcObject.getAudioTracks().some(t => t.readyState === 'live' && !t.muted)); });
  await Q.click('#leaveCall'); await sleep(900);
  await P.click('#micBtn'); await P.waitForSelector('#recBar:not([hidden])'); await sleep(32000);
  await R.step('A voice note keeps recording past 30 seconds', async () => (await P.isVisible('#recBar')) && /0:3[2-9]/.test(await text(P, '#recTime')));
  await P.click('#recSend');
  await R.step('…and arrives', () => Q.waitForSelector('#chat .m.theirs .bub.voice', { timeout: 8000 }));
  R.ok('The gift button is hidden (gifts are switched off as shipped)', await P.isHidden('#giftBtn'));
  await P.click('#roomBack'); await P.click('#nav a[data-tab=me]'); await P.waitForSelector('#viewMe:not([hidden]) #meCard h3');
  R.ok('No plan, prices or upgrade button anywhere', (await P.isHidden('#planPanel')) && !/Plus|₹/.test(await P.evaluate(() => [...document.querySelectorAll('#shell')].map(n => n.innerText).join(' '))));
  R.ok('Nothing left over from the dating version on screen', !/Discover|Likes|match|dating|18 or older/i.test(await P.evaluate(() => document.getElementById('shell').innerText)) && (await P.locator('#nav a[data-tab]').count()) === 2);
  R.ok('The app is called Vibing Room', (await P.title()) === 'Vibing Room' && /Vibing Room/.test(await text(P, '.brand-text')));
  const A2 = await ctx.newPage(); await A2.goto(url + '/web/admin.html');
  await R.step('The admin page explains it needs Firebase instead of breaking', () => waitText(A2, '#who', /needs a Firebase project/));
  for(const pg of ['terms.html', 'privacy.html', 'safety.html']){ const r = await A2.goto(url + '/web/' + pg); R.ok(pg + ' loads and has no dating wording', r.ok() && !/dating|match with|18 or older/i.test(await A2.evaluate(() => document.body.innerText))); }
  R.ok('No JavaScript errors as shipped', P.log.errors.concat(Q.log.errors).length === 0, P.log.errors.concat(Q.log.errors).slice(0, 3).join(' | '));
}catch(e){
  R.ok('Suite ran to the end', false, String(e.message || e).split('\n')[0]);
  for(const p of [A, B, C]) if(p){ try{ console.log('errors:', p.log.errors.slice(-3), 'denials:', await p.denials()); }catch(_){ } }
}
const total = R.rows.length, failed = R.failed.length;
console.log('\n' + (total - failed) + ' of ' + total + ' checks passed.' + (failed ? ' Failed: ' + R.failed.map(f => f.name).join(' · ') : ''));
fs.writeFileSync(path.join(ROOT, 'tests', 'last-run-edge.json'), JSON.stringify({ total, failed, rows: R.rows }, null, 1));
await browser.close(); srv.close();
process.exit(failed ? 1 : 0);
