// Shared helpers used by every module: DOM, formatting, the word filter, toasts, sheets and a tiny event bus.
export const $ = id => document.getElementById(id);
export const SET = window.APP_SETTINGS || {};
export const INFO = window.APP_INFO || {};
export const APP = INFO.appName || 'Vibing Room';

// el('div', { class:'x', text:'hi', onclick:fn, hidden:true }, child, child…). Text is always set as text, never as HTML.
export function el(tag, props, ...kids){
  const n = document.createElement(tag);
  for(const [k, v] of Object.entries(props || {})){
    if(v == null || v === false) continue;
    if(k === 'class') n.className = v;
    else if(k === 'text') n.textContent = v;
    else if(k === 'html') n.innerHTML = v;            // only ever used with the fixed icon markup below
    else if(k === 'style') n.style.cssText = v;
    else if(k.startsWith('on')) n[k] = v;
    else if(k === 'hidden' || k === 'disabled' || k === 'checked' || k === 'value' || k === 'muted') n[k] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for(const kid of kids.flat()) if(kid != null && kid !== false) n.append(kid);
  return n;
}
export const icon = name => '<svg class="ic" aria-hidden="true"><use href="#i-' + name + '"/></svg>';

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const fmt = s => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), r = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(r).padStart(2, '0'); };
export const rid = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
export const store = {
  get(k){ try{ return localStorage.getItem(k); }catch(e){ return null; } },
  set(k, v){ try{ localStorage.setItem(k, v); }catch(e){} },
  del(k){ try{ localStorage.removeItem(k); }catch(e){} }
};
export const loadScript = src => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.append(s); });
export function haptic(kind){ if(navigator.vibrate) navigator.vibrate(kind === 'heavy' ? 15 : 8); }

/* ---------- time ---------- */
export const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export function dayLabel(t){
  const d = new Date(t), n = new Date(); const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(n) - day(d)) / 86400000);
  return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === n.getFullYear() ? undefined : 'numeric' });
}
export function ago(t, now){
  const s = Math.max(0, ((now || Date.now()) - t) / 1000);
  if(s < 60) return 'now'; if(s < 3600) return Math.floor(s / 60) + 'm'; if(s < 86400) return Math.floor(s / 3600) + 'h';
  if(s < 7 * 86400) return Math.floor(s / 86400) + 'd'; return new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' });
}
// Age in whole years from a YYYY-MM-DD date of birth. Returns NaN for anything that isn't a real date.
export function ageFromDob(dob, now){
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob || ''); if(!m) return NaN;
  const y = +m[1], mo = +m[2], d = +m[3]; const dt = new Date(y, mo - 1, d);
  if(dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return NaN;
  const n = new Date(now || Date.now()); let a = n.getFullYear() - y;
  if(n.getMonth() < mo - 1 || (n.getMonth() === mo - 1 && n.getDate() < d)) a--;
  return a;
}

/* ---------- objectionable-content filter (English + Hindi), carried over from the original app ---------- */
const BAD = [
  'f+u+c+k\\w*','f[\\*@#]ck\\w*','m[o0]th[e3]rf\\w*','sh[i1]t+(?:ty|s|head)?','b[i1]tch\\w*','bastards?','a+ss+h[o0]les?','dicks?','dickhead','puss(?:y|ies)','c+u+n+t+s?','sluts?','wh[o0]res?',
  'fag(?:got)?s?','n[i1]gg\\w*','retards?','rap(?:e|ist|ing)','porn\\w*','cocks?','w[a@]nk\\w*','twats?','pr[i1]cks?',
  'chut(?:iya|iye|iyon|iyo|iya+)\\w*','ch[u0]t','madarch[o0]d\\w*','m[a@]+d[a@]?rch\\w*','b[e3]h?[e3]nch[o0]d\\w*','bh?[e3]nch[o0]d\\w*','bsdk','bh[o0]sd\\w*','g[a@]ndu\\w*','r[a@]ndi\\w*','lund','l[a@]vd[a@]\\w*','l[a@]ud[a@]','h[a@]r[a@]mi\\w*','kutt[iy]a'
];
const BAD_RE = new RegExp('(^|[^a-z0-9])(' + BAD.join('|') + ')(?=$|[^a-z0-9])', 'gi');
export const hasBad = t => { BAD_RE.lastIndex = 0; return BAD_RE.test(String(t || '')); };
export const clean = t => String(t || '').replace(BAD_RE, (m, pre, w) => pre + w[0] + '*'.repeat(Math.max(2, w.length - 1)));

/* ---------- avatars ---------- */
const HUES = ['#D23A62', '#3C3399', '#1E8E5A', '#C9741F', '#2B7FC9', '#8B3FCF', '#B8336A', '#0F8A8A'];
export function colorFor(id){ let h = 0; for(const c of String(id || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0; return HUES[h % HUES.length]; }

/* ---------- event bus ---------- */
const subs = {};
export const on = (ev, fn) => { (subs[ev] = subs[ev] || []).push(fn); return () => { subs[ev] = (subs[ev] || []).filter(f => f !== fn); }; };
export const emit = (ev, data) => { (subs[ev] || []).slice().forEach(f => { try{ f(data); }catch(e){ console.error(e); } }); };

/* ---------- app state everyone reads ---------- */
export const S = {
  uid: null, email: '', profile: null, priv: {},       // me
  plusUntil: 0, entitlement: null,
  banned: {}, blocks: {},                               // blocks: { uid: true } (people I blocked)
  matches: {},                                          // roomId -> { with, at, last, lastAt, lastBy, seenAt }
  profiles: new Map(),                                  // uid -> public profile (cache)
  online: {}                                            // uid -> true
};

/* ---------- toast ---------- */
let toastT = null;
export function toast(text, ms){
  const t = $('toast'); if(!t) return;
  clearTimeout(toastT);
  if(!text){ t.hidden = true; return; }
  t.textContent = text; t.hidden = false;
  toastT = setTimeout(() => { t.hidden = true; }, ms || Math.min(9000, 2600 + text.length * 45));
}

/* ---------- bottom sheet ---------- */
// actions: [{ label, fn, danger, primary, keepOpen }]. opts.body: a node shown above the buttons.
export function openSheet(title, text, actions, opts){
  $('sheetTitle').textContent = title;
  $('sheetText').textContent = text || ''; $('sheetText').hidden = !text;
  const extra = $('sheetBody'); extra.textContent = ''; if(opts && opts.body) extra.append(opts.body);
  const box = $('sheetBtns'); box.textContent = '';
  (actions || []).forEach(a => box.append(el('button', { class: 'btn' + (a.danger ? ' danger' : '') + (a.primary ? ' primary' : ''), text: a.label, onclick: () => { if(!a.keepOpen) closeSheet(); a.fn && a.fn(); } })));
  $('sheet').hidden = false;
  setTimeout(() => { const f = extra.querySelector('input,textarea,button') || box.querySelector('button') || $('sheetClose'); f && f.focus(); }, 30);
}
export function closeSheet(){ $('sheet').hidden = true; emit('sheet-closed'); }
export function confirmSheet(title, text, label, danger){
  return new Promise(res => {
    let done = false; const finish = v => { if(!done){ done = true; off(); res(v); } };
    const off = on('sheet-closed', () => setTimeout(() => finish(false), 0));
    openSheet(title, text, [{ label, danger, primary: !danger, fn: () => finish(true) }, { label: 'Cancel', fn: () => finish(false) }]);
  });
}

// Long-press (or right-click) for the "report / delete" menu on messages.
export function onLongPress(node, fn){
  let t = null;
  const cancel = () => { if(t){ clearTimeout(t); t = null; } };
  node.addEventListener('pointerdown', e => { if(e.button > 0) return; t = setTimeout(() => { t = null; haptic('heavy'); fn(); }, 550); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => node.addEventListener(ev, cancel));
  node.addEventListener('pointermove', e => { if(e.movementX * e.movementX + e.movementY * e.movementY > 25) cancel(); });
  node.addEventListener('contextmenu', e => { e.preventDefault(); cancel(); fn(); });
}

/* ---------- Plus gates (settings.js decides what is paid) ---------- */
export const gates = Object.assign({ video: true, screenShare: true, longVoiceNotes: true, seeLikes: true, dailyLikes: 25 }, SET.plusGates || {});
export const isPlus = () => S.plusUntil > Date.now();
