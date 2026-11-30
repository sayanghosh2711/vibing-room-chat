// End-to-end QA. Asha starts a room and invites Ben; Cy is the outsider. Three tabs of one headless Chromium, with a fake camera
// and microphone, real screen capture and real peer-to-peer connections. The demo backend enforces
// firebase/database.rules.json, so every read and write the app makes is checked against the real rules.
// This suite runs with the Plus gates and gifts switched ON (both are off as shipped), so they stay tested.
// The setup you ship is tested in tests/qa-edge.mjs.
// Run:  node tests/qa.mjs            Screenshots land in tests/shots/.
import fs from 'node:fs';
import path from 'node:path';
import { serve, launch, person, signUp, startRoom, pair, uidOf, sleep, Report, FAKE_YT, ROOT, paidSettings } from './lib.mjs';

const R = new Report();
const SHOTS = path.join(ROOT, 'tests', 'shots'); fs.mkdirSync(SHOTS, { recursive: true });
const { srv, url } = await serve();
const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await ctx.route('**/*', r => {
  const u = r.request().url();
  if(u.startsWith(url + '/web/settings.js')) return r.fulfill({ contentType: 'text/javascript', body: paidSettings() });   // this suite runs the paid setup
  if(u.startsWith(url)) return r.continue();
  if(u.includes('youtube.com/iframe_api')) return r.fulfill({ contentType: 'text/javascript', body: FAKE_YT });
  if(u.includes('youtube.com/oembed')) return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ title: 'Test film', author_name: 'QA Channel' }) });
  r.abort();
});
const shot = (p, name) => p.screenshot({ path: path.join(SHOTS, name + '.png') });
const text = (p, sel) => p.textContent(sel).then(t => (t || '').trim());
const visible = (p, sel) => p.isVisible(sel);
const waitText = (p, sel, re, ms = 6000) => p.waitForFunction(([s, src]) => { const n = document.querySelector(s); return !!n && !n.hidden && new RegExp(src, 'i').test(n.textContent); }, [sel, re.source], { timeout: ms });
const toastHas = (p, re, ms) => waitText(p, '#toast', re, ms);
// Direct database access as the signed-in person, for "can a stranger do X?" checks.
const dbTry = (p, kind, pth, val) => p.evaluate(async ([kind, pth, val]) => {
  const { ref, TS } = await import('/web/js/backend.js');
  const fix = v => JSON.parse(JSON.stringify(v), (k, x) => x === '__TS__' ? TS() : x);
  try{
    if(kind === 'read') return { ok: true, val: (await ref(pth).once('value')).val() };
    if(kind === 'set') await ref(pth).set(fix(val)); else if(kind === 'update') await ref(pth).update(fix(val)); else if(kind === 'remove') await ref(pth).remove();
    return { ok: true };
  }catch(e){ return { ok: false, err: String(e.message).slice(0, 140) }; }
}, [kind, pth, val]);
const denied = async (p, kind, pth, val) => !(await dbTry(p, kind, pth, val)).ok;
const adminGet = (p, pth) => p.evaluate(async pth => (await import('/web/js/backend.js')).B.demo.db.get(pth), pth);
const adminSet = (p, up) => p.evaluate(async up => (await import('/web/js/backend.js')).B.demo.db.admin(up), up);

let A, B, C, aId, bId, cId, room;
try{
  /* ───────────────────────── 1. Signing up ───────────────────────── */
  R.sec('1. Signing up');
  A = await person(ctx, url);
  await R.step('Demo sign-in screen appears with no Firebase config', () => A.waitForSelector('#demoLogin', { state: 'visible' }));
  await A.click('#demoGo');
  await R.step('Empty name is refused', () => waitText(A, '#loginStatus', /Enter a first name/));
  await A.fill('#demoName', 'Asha'); await A.click('#demoGo');
  await A.waitForSelector('#pfName', { state: 'visible' });
  await R.step('Name is carried into the profile form', async () => (await A.inputValue('#pfName')) === 'Asha');
  await A.fill('#pfName', 'bitch'); await A.check('#pfAgree'); await A.click('#pfSave');
  await R.step('An offensive name is refused', () => waitText(A, '#pfStatus', /different name/));
  await A.fill('#pfName', 'Asha'); await A.uncheck('#pfAgree'); await A.click('#pfSave');
  await R.step('Agreeing to the Terms is required', () => waitText(A, '#pfStatus', /agree to the Terms/));
  await A.setInputFiles('#pfFile', path.join(ROOT, 'web', 'icon-512.png'));
  await R.step('A photo can be added (optional)', () => A.waitForSelector('#pfPhotos .slot.filled img[src^="blob:"]', { timeout: 5000 }));
  await A.check('#pfAgree'); await A.click('#pfSave');
  await R.step('A name is all it takes: the app opens on Rooms', () => A.waitForSelector('#viewRooms:not([hidden]) #startRoomBtn', { timeout: 6000 }));
  aId = await uidOf(A);
  const ap = await adminGet(A, 'profiles/' + aId);
  R.ok('The profile holds a name and photo, nothing else personal', ap && ap.name === 'Asha' && !('age' in ap) && !('gender' in ap) && !('dob' in ap), JSON.stringify(ap));
  await shot(A, '01-rooms-empty');

  /* ───────────────────────── 2. Starting a room and inviting ───────────────────────── */
  R.sec('2. Starting a room and inviting');
  const inv = await startRoom(A); room = inv.code;
  R.ok('“Start a room” gives an invite link with a private code', /^[a-z0-9]{10}$/.test(room) && inv.link.includes('?join=' + room), inv.link);
  await shot(A, '02-invite');
  await A.click('#sheetClose');
  await R.step('The room waits in the list until someone joins', () => waitText(A, '#roomsList', /Waiting for someone to join/));
  await A.click('#roomsList .row.waiting');
  await R.step('Tapping the waiting room brings the invite link back', async () => (await A.inputValue('#sheetBody input')) === inv.link);
  await A.click('#sheetClose');
  await A.fill('#joinIn', inv.link); await A.click('#joinBtn');
  await R.step('Opening your own invite tells you to send it to someone else', () => toastHas(A, /your own invite/));
  await A.fill('#joinIn', 'https://example.com/?join=nosuchroom1'); await A.click('#joinBtn');
  await R.step('A made-up or old invite is refused politely', () => toastHas(A, /isn’t valid any more/));
  R.ok('No rule refusals so far', (await A.denials()).length === 0);

  /* ───────────────────────── 3. Joining ───────────────────────── */
  R.sec('3. Joining with the link');
  B = await person(ctx, url);
  await B.goto(url + '/web/index.html?rules=1&join=' + room);            // Ben has never used the app; he just opens the link
  await B.waitForSelector('#demoName', { state: 'visible' }); await B.fill('#demoName', 'Ben'); await B.click('#demoGo');
  await B.waitForSelector('#pfName', { state: 'visible' }); await B.check('#pfAgree'); await B.click('#pfSave');
  await R.step('A new person who opens the link signs up and lands straight in the room', () => B.waitForSelector('#viewRoom:not([hidden])', { timeout: 8000 }));
  bId = await uidOf(B);
  await R.step('Asha is told “Ben joined your room”', () => waitText(A, '#matchTitle', /Ben joined your room/));
  await shot(A, '03-joined');
  await A.click('#matchOpen'); await A.waitForSelector('#viewRoom:not([hidden])');
  await R.step('Each sees the other’s name', async () => /Ben/.test(await text(A, '#roomName')) && /Asha/.test(await text(B, '#roomName')));
  await R.step('Each sees the other as “Here now”', async () => { await sleep(500); return /Here now/.test(await text(A, '#roomSub')) && /Here now/.test(await text(B, '#roomSub')); });
  const meta = await adminGet(A, 'rooms/' + room + '/meta');
  R.ok('The room records exactly these two people', meta && meta.a === aId && meta.b === bId);
  C = await person(ctx, url); await signUp(C, { name: 'Cy' }); cId = await uidOf(C);
  await C.fill('#joinIn', inv.link); await C.click('#joinBtn');
  await R.step('A third person using the same link is told the room is full', async () => { await toastHas(C, /already has two people/); return !(await visible(C, '#viewRoom')) && !(await adminGet(C, 'matches/' + cId)); });
  // Ben gets Plus (this suite runs with charging switched on, to keep those paths tested)
  await B.click('#roomBack'); await B.click('#nav a[data-tab=me]'); await B.click('#demoPlusBtn'); await waitText(B, '#planName', /Plus/);
  await B.click('#nav a[data-tab=rooms]'); await B.click('#roomsList a:has-text("Asha")'); await B.waitForSelector('#viewRoom:not([hidden])');
  R.ok('No rule refusals during inviting and joining', (await A.denials()).concat(await B.denials()).concat(await C.denials()).length === 0);

  /* ───────────────────────── 4. Chat ───────────────────────── */
  R.sec('4. Chat, typing, seen, unread');
  await A.type('#msgIn', 'Hi Ben', { delay: 15 });
  await R.step('Ben sees “Asha is typing…”', () => waitText(B, '#typing', /Asha is typing/));
  await A.keyboard.press('Enter');
  await R.step('Ben receives the message', () => waitText(B, '#chat .m.theirs .bub', /Hi Ben/));
  await R.step('Asha sees “Seen” under it', () => A.waitForSelector('#chat .m.mine .seen', { timeout: 4000 }));
  await B.fill('#msgIn', 'Hey Asha <b>bold</b> <img src=x onerror=window.__xss=1>'); await B.keyboard.press('Enter');
  await R.step('HTML in a message is shown as text, not run', async () => { await waitText(A, '#chat .m.theirs .bub', /<b>bold<\/b>/); return !(await A.evaluate(() => window.__xss)) && (await A.locator('#chat .bub img').count()) === 0; });
  await A.fill('#msgIn', 'one'); await A.keyboard.press('Enter'); await A.fill('#msgIn', 'two'); await A.keyboard.press('Enter');
  await R.step('Messages sent too fast are refused and the text is kept', async () => { await toastHas(A, /Wait a second/); return (await A.inputValue('#msgIn')) === 'two'; });
  await A.denials();
  await sleep(400); await A.keyboard.press('Enter');
  await R.step('…and it sends on the next try', () => waitText(B, '#chat', /two/));
  await A.click('#reactBar button:nth-child(1)');
  await R.step('A reaction shows on both sides, and floats up for the other person', async () => { await waitText(B, '#reactBar button:nth-child(1)', /1/); await B.waitForSelector('.floaty', { timeout: 2000 }); return /1/.test(await text(A, '#reactBar button:nth-child(1)')); });
  await B.click('#reactBar button:nth-child(1)'); await B.click('#reactBar button:nth-child(2)');
  await R.step('Reactions add up into a shared tally', async () => { await waitText(A, '#reactBar button:nth-child(1)', /2/); return /1/.test(await text(A, '#reactBar button:nth-child(2)')); });
  R.ok('The tally can only go up one at a time (no jumping it to 500)', await denied(A, 'set', 'rooms/' + room + '/reactions/heart', 500)); await A.denials();
  await A.click('#roomBack'); await A.waitForSelector('#viewRooms:not([hidden])');
  await B.fill('#msgIn', 'Are you there?'); await B.keyboard.press('Enter');
  await R.step('Asha’s Rooms list shows the new message as unread', () => A.waitForSelector('#roomsList a.unread', { timeout: 4000 }).then(() => waitText(A, '#roomsList', /Are you there/)));
  await R.step('The Rooms tab shows an unread badge', () => visible(A, '#roomsBadge'));
  await shot(A, '05-rooms-list');
  await A.click('#roomsList a.unread');
  await R.step('Opening the room clears the unread mark', async () => { await A.waitForSelector('#viewRoom:not([hidden])'); await sleep(900); await A.click('#roomBack'); await sleep(300); const n = await A.locator('#roomsList a.unread').count(); await A.click('#roomsList a >> nth=0'); await A.waitForSelector('#viewRoom:not([hidden])'); return n === 0; });
  // delete own message
  await A.click('#chat .m.mine .bub >> nth=0', { button: 'right' });
  await A.click('#sheetBtns button:has-text("Delete this message")');
  await R.step('Deleting a message removes it for both people', async () => { await sleep(500); return !/Hi Ben/.test(await text(B, '#chat')); });
  R.ok('No unexpected rule refusals in chat', (await A.denials()).concat(await B.denials()).length === 0);

  /* ───────────────────────── 5. Voice notes ───────────────────────── */
  R.sec('5. Voice notes');
  await A.click('#micBtn');
  await R.step('Recording starts and shows a timer', () => A.waitForSelector('#recBar:not([hidden])'));
  await sleep(1600); await A.click('#recSend');
  await R.step('The voice note arrives for Ben', () => B.waitForSelector('#chat .m.theirs .bub.voice', { timeout: 6000 }));
  await B.click('#chat .m.theirs .bub.voice .vplay');
  await R.step('Ben can play it, and the waveform fills as it plays', () => B.waitForFunction(() => document.querySelectorAll('#chat .m.theirs .vwave i.done').length > 0, null, { timeout: 5000 }));
  R.ok('The recording’s real waveform travels with the message', Object.values(await adminGet(A, 'rooms/' + room + '/chat')).some(m => m.type === 'voice' && /^[0-9]{32}$/.test(m.wave || '') && new Set(m.wave).size > 1));
  await B.click('#chat .m.theirs .vspeed');
  await R.step('The speed button steps through 1×, 1.5× and 2×', async () => { const a = await text(B, '#chat .m.theirs .vspeed'); await B.click('#chat .m.theirs .vspeed'); const b = await text(B, '#chat .m.theirs .vspeed'); await B.click('#chat .m.theirs .vspeed'); return a === '1.5×' && b === '2×' && (await text(B, '#chat .m.theirs .vspeed')) === '1×'; });
  await A.click('#micBtn'); await sleep(500); await A.click('#recCancel');
  await R.step('Cancelling a recording sends nothing', async () => { await sleep(500); return (await B.locator('#chat .bub.voice').count()) === 1; });
  R.ok('No rule refusals for voice notes', (await A.denials()).concat(await B.denials()).length === 0);

  /* ───────────────────────── 6. Voice call ───────────────────────── */
  R.sec('6. Voice calls and ringing');
  const connected = (p, who) => waitText(p, '#callInfo', new RegExp('On a call with ' + who), 12000);
  const remoteAudio = p => p.evaluate(() => { const v = document.querySelector('.tile.remote video'); return !!(v && v.srcObject && v.srcObject.getAudioTracks().some(t => t.readyState === 'live' && !t.muted)); });
  await A.click('#voiceBtn');
  await R.step('Asha sees “Calling Ben…” and Ben’s picture ringing', async () => { await waitText(A, '#callInfo', /Calling Ben/); await waitText(A, '.tile.remote .conn', /Ringing/); });
  await R.step('Ben’s phone rings', () => waitText(B, '#ringOverlay', /Asha[\s\S]*is calling you/));
  await shot(B, '06-incoming-call');
  await B.click('#ringDecline');
  await R.step('Declining ends the call for Asha with an explanation', () => toastHas(A, /can’t talk right now/, 5000).then(() => A.waitForSelector('#callBar', { state: 'hidden' })));
  await sleep(600);
  await A.click('#voiceBtn'); await waitText(B, '#ringOverlay', /Asha/);
  await B.click('#ringVoice');
  await R.step('Answering connects the two of them', async () => { await connected(A, 'Ben'); await connected(B, 'Asha'); });
  await R.step('Sound is flowing both ways', async () => { await sleep(800); return (await remoteAudio(A)) && (await remoteAudio(B)); });
  await A.click('#micToggle');
  await R.step('Muting shows a muted badge on the other side', () => B.waitForSelector('.tile.remote .badge-mute:not([hidden])', { timeout: 3000 }));
  await A.click('#micToggle');
  await shot(A, '07-voice-call');
  await B.click('#camToggle');
  await R.step('Ben has Plus, so he can turn his camera on mid-call', () => A.waitForFunction(() => { const v = document.querySelector('.tile.remote video'); return v && v.videoWidth > 0 && !document.querySelector('.tile.remote').classList.contains('novideo'); }, null, { timeout: 8000 }));
  await A.click('#camToggle');
  await R.step('Asha is free, but video works for her too because her match has Plus', () => B.waitForFunction(() => { const v = document.querySelector('.tile.remote video'); return v && v.videoWidth > 0 && !document.querySelector('.tile.remote').classList.contains('novideo'); }, null, { timeout: 8000 }));
  await shot(A, '08-video-call');

  /* ───────────────────────── 7. Screen sharing ───────────────────────── */
  R.sec('7. Screen sharing');
  await A.click('#shareToggle');
  await R.step('Before the picker opens, a guide says to choose the browser tab, and is honest about Netflix and Prime', () => waitText(A, '#sheetBody', /browser tab[\s\S]*not “Entire screen”[\s\S]*Netflix, Prime Video[\s\S]*black picture/));
  await shot(A, '09-share-tips');
  await A.click('#sheetBtns button:has-text("Choose what to share")');
  await R.step('Asha sees “You’re sharing your screen”', () => A.waitForSelector('#screenMine:not([hidden])', { timeout: 6000 }));
  const asked = (await A.evaluate(() => window.__gdm))[0];
  R.ok('The picker is asked for tab-friendly sharing: this app’s own tab excluded, sound included, tab switching allowed', asked.selfBrowserSurface === 'exclude' && asked.systemAudio === 'include' && asked.surfaceSwitching === 'include' && asked.preferCurrentTab === false && asked.audio === true, JSON.stringify(asked));
  await R.step('Ben sees Asha’s screen as moving picture', () => B.waitForFunction(() => { const v = document.getElementById('screenVideo'); return !document.getElementById('screenPane').hidden && v.videoWidth > 0; }, null, { timeout: 10000 }));
  await R.step('The shared screen’s sound reaches Ben', () => B.evaluate(() => { const s = document.getElementById('screenVideo').srcObject; return !!s && s.getAudioTracks().some(t => t.readyState === 'live' && !t.muted); }));
  await R.step('Ben still sees Asha’s camera in a small tile', () => B.evaluate(() => { const v = document.querySelector('.tile.remote video'); return v && v.videoWidth > 0; }));
  R.ok('A “Pop out” (picture-in-picture) button is offered while there is video', await B.isVisible('#pipBtn'));
  await shot(B, '10-watching-shared-screen');
  await B.click('#shareToggle');
  await R.step('Ben can’t start a second share while Asha is sharing', () => toastHas(B, /sharing right now/));
  await A.click('#stopShareBtn');
  await R.step('Stopping the share returns Ben to the call view', () => B.waitForSelector('#screenPane', { state: 'hidden', timeout: 5000 }));
  await A.click('#leaveCall');
  await R.step('When Asha hangs up, Ben’s call ends too', () => toastHas(B, /Asha left the call/, 5000).then(() => B.waitForSelector('#callBar', { state: 'hidden' })));
  R.ok('Camera and microphone are released after the call', await A.evaluate(() => !document.querySelector('.tile')) && await B.evaluate(() => !document.querySelector('.tile')));
  // share from outside a call: it should ring the other person
  await sleep(700);
  await B.click('#shareBtn'); await B.click('#sheetBtns button:has-text("Choose what to share")');
  await R.step('Sharing with no call running rings the other person', () => waitText(A, '#ringOverlay', /share their screen/, 8000));
  await A.click('#ringVoice');
  await R.step('Joining shows the shared screen', () => A.waitForFunction(() => { const v = document.getElementById('screenVideo'); return !document.getElementById('screenPane').hidden && v.videoWidth > 0; }, null, { timeout: 12000 }));
  await B.click('#leaveCall'); await sleep(800);
  const cd = (await A.denials()).concat(await B.denials()); R.ok('No rule refusals during calls and sharing', cd.length === 0, JSON.stringify(cd));

  /* ───────────────────────── 8. Free plan gates ───────────────────────── */
  R.sec('8. If you switch charging on later: what a free account can and can’t do');
  await B.click('#roomBack'); await B.click('#nav a[data-tab=me]'); await B.click('#demoPlusBtn');
  await waitText(B, '#planName', /Free plan/); await sleep(500);
  R.ok('Ben’s public “has Plus” flag is cleared', (await adminGet(B, 'profiles/' + bId + '/plus')) !== true);
  await sleep(300);
  await A.click('#videoBtn');
  await R.step('Video call on the free plan shows the Plus prompt', () => waitText(A, '#sheetTitle', /See each other/));
  await A.click('#sheetClose'); await A.click('#shareBtn');
  await R.step('Screen share on the free plan shows the Plus prompt', () => waitText(A, '#sheetTitle', /Share your screen with Plus/));
  await A.click('#sheetClose');
  R.ok('A free account can’t fake the Plus flag on its profile', await denied(A, 'set', 'profiles/' + aId + '/plus', true));
  await B.click('#nav a[data-tab=rooms]'); await B.click('#roomsList a:has-text("Asha")'); await B.waitForSelector('#viewRoom:not([hidden])');
  await A.click('#voiceBtn'); await waitText(B, '#ringOverlay', /Asha/); await B.click('#ringVoice');
  await R.step('Voice calls work on the free plan', async () => { await connected(A, 'Ben'); });
  await A.click('#leaveCall'); await sleep(800); await A.denials(); await B.denials();

  /* ───────────────────────── 9. Watch YouTube together ───────────────────────── */
  R.sec('9. Watch YouTube together (simulated player: the sandbox has no internet)');
  await A.click('#inviteWatch');
  await A.waitForSelector('#linkIn', { state: 'visible' });
  await A.fill('#linkIn', 'not a link'); await A.click('#addBtn');
  await R.step('A non-YouTube link is refused', () => toastHas(A, /doesn’t look like a YouTube link/));
  await A.fill('#linkIn', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'); await A.click('#addBtn');
  await R.step('Adding a link starts it for Asha', () => A.waitForFunction(() => window.__ytp && window.__ytp.getPlayerState() === 1, null, { timeout: 6000 }));
  await R.step('The player opens by itself for Ben and plays the same video', () => B.waitForFunction(() => !document.getElementById('watchPane').hidden && window.__ytp && window.__ytp.getPlayerState() === 1 && window.__ytp.__vid() === 'dQw4w9WgXcQ', null, { timeout: 8000 }));
  await sleep(2500);
  const drift = async () => Math.abs((await A.evaluate(() => window.__ytp.getCurrentTime())) - (await B.evaluate(() => window.__ytp.getCurrentTime())));
  const d1 = await drift(); R.ok('Both players are within half a second of each other (' + d1.toFixed(2) + 's)', d1 < 0.5);
  await B.click('#playBtn');
  await R.step('Ben pausing pauses it for Asha', () => A.waitForFunction(() => window.__ytp.getPlayerState() === 2, null, { timeout: 4000 }));
  await A.evaluate(() => { const s = document.getElementById('seek'); s.value = 500; s.dispatchEvent(new Event('input')); s.dispatchEvent(new Event('change')); });
  await A.click('#playBtn');
  let d2 = 9, tB = 0;                                                    // the sync engine eases back into step after a jump
  for(let i = 0; i < 14 && (d2 >= 0.5 || tB < 295); i++){ await sleep(500); d2 = await drift(); tB = await B.evaluate(() => window.__ytp.getCurrentTime()); }
  R.ok('Asha seeking to the middle moves Ben there too (' + tB.toFixed(0) + 's, ' + d2.toFixed(2) + 's apart)', tB > 295 && tB < 310 && d2 < 0.5);
  await shot(B, '11-watch-together');
  await A.click('#queueBtn'); await A.fill('#linkIn', 'https://youtu.be/9bZkp7q19f0'); await A.click('#addBtn');
  await R.step('A second video queues instead of interrupting', async () => { await A.waitForFunction(() => document.querySelectorAll('#queue li').length === 2); return (await B.evaluate(() => window.__ytp.__vid())) === 'dQw4w9WgXcQ'; });
  await B.click('#nextBtn');
  await R.step('“Next” moves both people to the second video', () => A.waitForFunction(() => window.__ytp.__vid() === '9bZkp7q19f0', null, { timeout: 5000 }));
  await A.click('#watchClose');
  await R.step('With her player closed, Asha gets a “now playing” card that reopens it', async () => { await waitText(A, '#nowPlaying', /Test film[\s\S]*Playing now/); await A.click('#nowPlaying'); await A.waitForSelector('#watchPane:not([hidden])'); await A.click('#watchClose'); });
  const wd = (await A.denials()).concat(await B.denials()); R.ok('No rule refusals while watching', wd.length === 0, JSON.stringify(wd));

  /* ───────────────────────── 10. Gifts ───────────────────────── */
  R.sec('10. Gift vouchers (demo payment)');
  await sleep(400);
  await A.click('#giftBtn');
  await R.step('The gift list loads from the server', () => A.waitForSelector('#giftGrid button', { timeout: 4000 }));
  R.ok('“Pay” is disabled until a gift is chosen', await A.isDisabled('#giftSend'));
  await A.click('#giftGrid button >> nth=0'); await A.fill('#giftNote', 'For your next slow morning');
  await shot(A, '12-gift-picker');
  await A.click('#giftSend');
  await R.step('A gift card appears in Ben’s chat with the note', () => waitText(B, '#chat .bub.gift', /Coffee on me[\s\S]*250[\s\S]*slow morning/, 6000));
  await R.step('Ben can open it once the voucher is delivered', async () => { await B.waitForSelector('#chat .bub.gift button:not([hidden])', { timeout: 8000 }); await B.click('#chat .bub.gift button'); await B.waitForSelector('.g-code'); return /^DEMO-/.test(await text(B, '.g-code')); });
  await shot(B, '13-gift-opened');
  await B.click('#sheetClose');
  await R.step('The sender’s tracker moves on to “Opened by Ben”', () => waitText(A, '#chat .bub.gift .g-status', /Opened by Ben/));
  const gid = Object.keys(await adminGet(A, 'gifts'))[0];
  R.ok('The sender cannot read the voucher code', await denied(A, 'read', 'giftCodes/' + gid));
  R.ok('Only the recipient can mark a gift opened, and only once', (await denied(A, 'set', 'gifts/' + gid + '/openedAt', '__TS__')) && (await denied(B, 'set', 'gifts/' + gid + '/openedAt', '__TS__')));
  R.ok('A member cannot forge a gift card in the chat', await denied(A, 'update', '', { ['rooms/' + room + '/chat/zzfake']: { type: 'gift', title: 'Fake', amount: 1500, cid: aId, at: '__TS__' }, ['rooms/' + room + '/rate/' + aId]: '__TS__' }));
  R.ok('A member cannot mark their own gift as delivered or write a code', (await denied(A, 'set', 'gifts/' + gid + '/status', 'delivered')) && (await denied(A, 'set', 'giftCodes/' + gid, { to: aId, code: 'X' })));
  for(let i = 0; i < 2; i++){ await A.click('#giftBtn'); await A.click('#giftGrid button >> nth=1'); await A.click('#giftSend'); await A.waitForSelector('#giftView', { state: 'hidden', timeout: 5000 }); await sleep(400); }
  await A.click('#giftBtn'); await A.click('#giftGrid button >> nth=1'); await A.click('#giftSend');
  await R.step('The fourth gift in a day is refused', () => waitText(A, '#giftStatus', /limit of 3 gifts/));
  await A.click('#giftClose'); await A.denials(); await B.denials();

  /* ───────────────────────── 11. Privacy: can a stranger get in? ───────────────────────── */
  R.sec('11. A third person tries to get in');
  R.ok('Cannot read the room’s chat', await denied(C, 'read', 'rooms/' + room + '/chat'));
  R.ok('Cannot read the call handshake', await denied(C, 'read', 'rooms/' + room + '/call'));
  R.ok('Cannot read what they are watching', await denied(C, 'read', 'rooms/' + room + '/watch'));
  R.ok('Cannot post into the room', await denied(C, 'update', '', { ['rooms/' + room + '/chat/zz1']: { type: 'text', text: 'hi', cid: cId, at: '__TS__' }, ['rooms/' + room + '/rate/' + cId]: '__TS__' }));
  R.ok('Cannot add reactions to their room', await denied(C, 'set', 'rooms/' + room + '/reactions/heart', 4));
  R.ok('Cannot take a seat that is already taken, or push someone out', (await denied(C, 'set', 'rooms/' + room + '/meta/b', cId)) && (await denied(C, 'set', 'rooms/' + room + '/meta/a', cId)));
  R.ok('Cannot add the room to his own list', await denied(C, 'set', 'matches/' + cId + '/' + room, { with: aId, at: 1 }));
  R.ok('Cannot ring either of them', await denied(C, 'set', 'rings/' + aId + '/' + room, { from: cId, kind: 'voice', at: '__TS__' }));
  R.ok('Cannot inject a call signal', await denied(C, 'set', 'rooms/' + room + '/call/signals/' + aId + '/zz', { from: cId, type: 'offer', sdp: 'x' }));
  R.ok('Cannot read Asha’s list of rooms', await denied(C, 'read', 'matches/' + aId));
  R.ok('Cannot read Asha’s private details', await denied(C, 'read', 'users/' + aId));
  R.ok('Cannot edit Asha’s profile', await denied(C, 'set', 'profiles/' + aId + '/name', 'hacked'));
  R.ok('Cannot start a room with someone already seated in it', await denied(C, 'update', '', { 'rooms/zzforced001/meta': { a: cId, b: aId, createdAt: '__TS__' } }));
  R.ok('Cannot write a room into Asha’s list', await denied(C, 'set', 'matches/' + aId + '/zzforced001', { with: cId, at: 1 }));
  R.ok('Cannot give himself Plus', await denied(C, 'set', 'entitlements/' + cId, { plusUntil: 9999999999999 }));
  R.ok('Cannot make himself an admin or ban someone', (await denied(C, 'set', 'admins/' + cId, true)) && (await denied(C, 'set', 'banned/' + aId, true)));
  R.ok('Cannot read reports or other people’s gifts', (await denied(C, 'read', 'reports')) && (await denied(C, 'read', 'gifts')) && (await denied(C, 'read', 'gifts/' + gid)));
  R.ok('Cannot list all rooms or all invite codes', await denied(C, 'read', 'rooms'));
  await C.denials();

  /* ───────────────────────── 12. Report, close, block ───────────────────────── */
  R.sec('12. Report, close a room, block');
  await B.click('#chat .m.theirs .bub >> nth=0', { button: 'right' });
  await B.click('#sheetBtns button:has-text("Report this message")');
  await R.step('Reporting a message confirms and offers to block', () => waitText(B, '#sheet', /Report sent[\s\S]*Block Asha/));
  const reps = Object.values(await adminGet(B, 'reports') || {});
  R.ok('The report is stored with the message and both people', reps.length === 1 && reps[0].reportedCid === aId && reps[0].reporterCid === bId && !!reps[0].messageText);
  await B.click('#sheetClose');
  await B.click('#roomMenu'); await shot(B, '14-room-menu');
  await B.click('#sheetBtns button:has-text("Close this room")'); await B.click('#sheetBtns button:has-text("Close room")');
  await R.step('Closing the room sends Ben back to Rooms with it gone', async () => { await B.waitForSelector('#viewRooms:not([hidden])', { timeout: 5000 }); await sleep(300); return !/Asha/.test(await text(B, '#roomsList')); });
  await R.step('Asha is moved out and told it closed', () => toastHas(A, /room was closed/, 5000).then(() => A.waitForSelector('#viewRooms:not([hidden])')));
  R.ok('The conversation is deleted', !(await adminGet(A, 'rooms/' + room + '/chat')));
  R.ok('Nobody can write into the closed room, and the old link no longer works', (await denied(A, 'update', '', { ['rooms/' + room + '/chat/zz2']: { type: 'text', text: 'hi', cid: aId, at: '__TS__' }, ['rooms/' + room + '/rate/' + aId]: '__TS__' })) && (await denied(C, 'set', 'rooms/' + room + '/meta/b', cId)));
  await A.denials(); await C.denials();
  const second = await pair(A, B);
  await R.step('They can start again with a fresh room and a fresh link', async () => second.code !== room && /Ben/.test(await text(A, '#roomName')));
  await A.click('#roomMenu'); await A.click('#sheetBtns button:has-text("Block Ben")'); await A.click('#sheetBtns button:has-text("Block")');
  await R.step('Blocking closes the room for both', async () => { await toastHas(A, /Ben is blocked/); await B.waitForSelector('#viewRooms:not([hidden])', { timeout: 5000 }); return true; });
  await A.waitForSelector('#viewRooms:not([hidden])'); await A.click('#nav a[data-tab=me]');
  await R.step('Ben is listed under blocked people', () => waitText(A, '#blockedList', /Ben/));
  await A.click('#nav a[data-tab=rooms]'); const third = await startRoom(A); await A.click('#sheetClose');
  await B.fill('#joinIn', third.link); await B.click('#joinBtn');
  await R.step('A blocked person can’t join a new invite', async () => { await toastHas(B, /Couldn’t join that room/); return !(await adminGet(A, 'rooms/' + third.code + '/meta/b')); });
  await A.denials(); await B.denials();

  /* ───────────────────────── 13. Banned accounts and account deletion ───────────────────────── */
  R.sec('13. Bans and deleting an account');
  await adminSet(C, { ['banned/' + cId]: true });
  await R.step('A banned person is signed out', () => C.waitForSelector('#loginView:not([hidden])', { timeout: 6000 }));
  await C.click('#demoAccounts button:has-text("Cy")');
  await R.step('…and told why when they sign back in', () => waitText(C, '#loginStatus', /removed from/, 6000));
  R.ok('A banned account can’t read anything', (await denied(C, 'read', 'profiles/' + aId)) && (await denied(C, 'read', 'rooms/' + third.code + '/meta')));
  await A.click('#nav a[data-tab=me]'); await A.click('#deleteAcctBtn');
  await A.click('#sheetBtns button:has-text("Delete my account")');
  await R.step('Deleting needs the word DELETE typed', () => toastHas(A, /Type DELETE/));
  await A.fill('#sheetBody input', 'DELETE'); await A.click('#sheetBtns button:has-text("Delete my account")');
  await R.step('The account is deleted and signed out', () => A.waitForSelector('#loginView:not([hidden])', { timeout: 6000 }));
  R.ok('Profile, private details and rooms are gone', !(await adminGet(B, 'profiles/' + aId)) && !(await adminGet(B, 'users/' + aId)) && !(await adminGet(B, 'matches/' + aId)) && !(await adminGet(B, 'rooms/' + third.code)));

  /* ───────────────────────── 14. Phone layout ───────────────────────── */
  R.sec('14. Phone-sized screens');
  const M = await person(ctx, url, { mobile: true }), N = await person(ctx, url, { mobile: true });
  await signUp(M, { name: 'Mira' }); await signUp(N, { name: 'Noor' });
  const fits = p => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  await R.step('Rooms fits a phone with nothing scrolling sideways', () => fits(M));
  const mi = await startRoom(M); await shot(M, '15-mobile-invite');
  await R.step('The invite sheet shows the link and Copy button on screen', async () => { const b = await M.locator('#sheetBtns button >> nth=0').boundingBox(); return b && b.y + b.height <= 780; });
  await M.click('#sheetClose'); await N.fill('#joinIn', mi.code); await N.click('#joinBtn');
  await R.step('The bare code works as well as the full link', () => N.waitForSelector('#viewRoom:not([hidden])', { timeout: 6000 }));
  await M.waitForSelector('#matchOverlay:not([hidden])'); await M.click('#matchOpen'); await M.waitForSelector('#viewRoom:not([hidden])');
  await M.fill('#msgIn', 'Hello from a phone'); await M.click('#sendBtn'); await waitText(N, '#chat', /Hello from a phone/);
  await R.step('The room fits a phone: composer visible, no sideways scroll', async () => { const b = await M.locator('#composer').boundingBox(); return b && b.y + b.height <= 781 && await fits(M); });
  await shot(N, '16-mobile-room');
  await M.click('#voiceBtn'); await waitText(N, '#ringOverlay', /Mira/); await N.click('#ringVoice');
  await R.step('A call connects between two phones', () => waitText(M, '#callInfo', /On a call with Noor/, 12000));
  await sleep(600); await shot(M, '17-mobile-call');
  await R.step('The call controls fit on screen', async () => { const b = await M.locator('#leaveCall').boundingBox(); return b && b.y + b.height <= 781 && await fits(M); });
  await M.click('#leaveCall');

  /* ───────────────────────── 15. Console errors ───────────────────────── */
  R.sec('15. Browser console');
  const errs = [A, B, C, M, N].flatMap(p => p.log.errors).filter(e => !/PERMISSION_DENIED/.test(e));
  R.ok('No JavaScript errors across all five sessions', errs.length === 0, errs.slice(0, 4).join(' | '));
}catch(e){
  R.ok('Suite ran to the end', false, String(e.message || e).split('\n')[0]);
  for(const [n, p] of [['A', A], ['B', B], ['C', C]]) if(p){ try{ await shot(p, 'crash-' + n); console.log(n, 'errors:', p.log.errors.slice(-3), 'denials:', await p.denials()); }catch(_){ } }
}

const total = R.rows.length, failed = R.failed.length;
console.log('\n' + (total - failed) + ' of ' + total + ' checks passed.' + (failed ? ' Failed: ' + R.failed.map(f => f.name).join(' · ') : ''));
fs.writeFileSync(path.join(ROOT, 'tests', 'last-run.json'), JSON.stringify({ total, failed, rows: R.rows }, null, 1));
await browser.close(); srv.close();
process.exit(failed ? 1 : 0);
