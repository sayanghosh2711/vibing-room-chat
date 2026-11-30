// Demo backend.
// When config.js has no Firebase project, the app runs on this instead: a small in-browser copy of the
// parts of Firebase the app uses (Realtime Database, sign-in, file storage, server functions).
// Data lives in this browser only and syncs between tabs, so two tabs can act as two people.
// Nothing here is used once config.js is filled in.

const DB_KEY = 'vd-demo-db-v1', ACC_KEY = 'vd-demo-accounts-v1', UID_KEY = 'vd-demo-uid';
const segs = p => String(p == null ? '' : p).split('/').filter(Boolean);
const clone = v => v == null ? null : JSON.parse(JSON.stringify(v));
const DAY = 86400000;

function getAt(node, s){ for(const k of s){ if(node == null || typeof node !== 'object') return null; node = node[k]; } return node === undefined ? null : node; }
function normalize(v){                         // Firebase never stores null, undefined or empty objects
  if(v === null || v === undefined) return null;
  if(typeof v !== 'object') return v;
  const out = {};
  for(const [k, x] of Object.entries(v)){ const n = normalize(x); if(n !== null) out[k] = n; }
  return Object.keys(out).length ? out : null;
}
function setAt(node, s, i, v){
  if(i === s.length) return normalize(v);
  const obj = (node && typeof node === 'object') ? node : {};
  const child = setAt(obj[s[i]], s, i + 1, v);
  if(child === null) delete obj[s[i]]; else obj[s[i]] = child;
  return Object.keys(obj).length ? obj : null;
}
function resolveSentinels(v, now){
  if(v && typeof v === 'object'){
    if(v['.sv'] === 'timestamp') return now;
    for(const k of Object.keys(v)) v[k] = resolveSentinels(v[k], now);
  }
  return v;
}
const cmp = (a, b) => { if(a == null && b == null) return 0; if(a == null) return -1; if(b == null) return 1; return a < b ? -1 : a > b ? 1 : 0; };
function applyQuery(value, q){
  if(value == null || typeof value !== 'object') return { value, keys: [] };
  let ents = Object.keys(value).map(k => [k, value[k]]);
  const sv = e => (q && q.orderByChild) ? getAt(e[1], segs(q.orderByChild)) : e[0];
  ents.sort((a, b) => cmp(sv(a), sv(b)) || cmp(a[0], b[0]));
  if(q){
    if(q.equalTo !== undefined) ents = ents.filter(e => sv(e) === q.equalTo);
    if(q.startAt !== undefined) ents = ents.filter(e => sv(e) != null && sv(e) >= q.startAt);
    if(q.endAt !== undefined) ents = ents.filter(e => sv(e) != null && sv(e) <= q.endAt);
    if(q.limitToLast) ents = ents.slice(-q.limitToLast);
    if(q.limitToFirst) ents = ents.slice(0, q.limitToFirst);
  }
  const out = {}; ents.forEach(e => out[e[0]] = e[1]);
  return { value: ents.length ? out : null, keys: ents.map(e => e[0]) };
}

class Snap {
  constructor(db, s, value, keys){ this._db = db; this._s = s; this._v = value === undefined ? null : value; this._keys = keys; }
  get key(){ return this._s.length ? this._s[this._s.length - 1] : null; }
  get ref(){ return new Ref(this._db, this._s); }
  val(){ return clone(this._v); }
  exists(){ return this._v !== null; }
  child(p){ const s = segs(p); return new Snap(this._db, this._s.concat(s), getAt(this._v, s)); }
  hasChild(p){ return getAt(this._v, segs(p)) !== null; }
  numChildren(){ return this._v && typeof this._v === 'object' ? Object.keys(this._v).length : 0; }
  forEach(fn){
    if(!this._v || typeof this._v !== 'object') return false;
    const keys = this._keys || Object.keys(this._v).sort();
    for(const k of keys){ if(fn(new Snap(this._db, this._s.concat(k), this._v[k])) === true) return true; }
    return false;
  }
}

class Ref {
  constructor(db, s, q){ this._db = db; this._s = s; this._q = q || null; }
  get key(){ return this._s.length ? this._s[this._s.length - 1] : null; }
  get parent(){ return this._s.length ? new Ref(this._db, this._s.slice(0, -1)) : null; }
  child(p){ return new Ref(this._db, this._s.concat(segs(p))); }
  _with(o){ return new Ref(this._db, this._s, Object.assign({}, this._q, o)); }
  orderByChild(k){ return this._with({ orderByChild: k }); }
  startAt(v){ return this._with({ startAt: v }); }
  endAt(v){ return this._with({ endAt: v }); }
  equalTo(v){ return this._with({ equalTo: v }); }
  limitToLast(n){ return this._with({ limitToLast: n }); }
  limitToFirst(n){ return this._with({ limitToFirst: n }); }
  push(v){
    const r = this.child(this._db.pushId());
    if(v === undefined) return r;
    const p = r.set(v).then(() => r); p.key = r.key; return p;
  }
  set(v){ return this._db.write([{ s: this._s, v }]); }
  update(obj){ return this._db.write(Object.entries(obj).map(([k, v]) => ({ s: this._s.concat(segs(k)), v }))); }
  remove(){ return this.set(null); }
  once(){ return this._db.read(this); }
  on(ev, fn, errFn){ this._db.listen(this, ev, fn, errFn); return fn; }
  off(ev, fn){ this._db.unlisten(this, ev, fn); }
  onDisconnect(){
    const db = this._db, key = this._s.join('/');
    return {
      remove: () => { db.disc.set(key, { s: this._s, v: null }); return Promise.resolve(); },
      set: v => { db.disc.set(key, { s: this._s, v }); return Promise.resolve(); },
      cancel: () => { db.disc.delete(key); return Promise.resolve(); }
    };
  }
  async transaction(fn){
    const cur = clone(getAt(this._db.tree, this._s));
    const next = fn(cur);
    if(next === undefined) return { committed: false, snapshot: new Snap(this._db, this._s, cur) };
    await this.set(next);
    return { committed: true, snapshot: new Snap(this._db, this._s, getAt(this._db.tree, this._s)) };
  }
}

class DemoDB {
  constructor(){
    this.tree = {}; this.listeners = []; this.disc = new Map(); this.hooks = []; this.rules = null; this.getAuth = () => null;
    this.tab = Math.random().toString(36).slice(2); this.queue = []; this.draining = false; this.seq = 0;
    try{ this.tree = JSON.parse(localStorage.getItem(DB_KEY) || '{}') || {}; }catch(e){ this.tree = {}; }
    this.bc = ('BroadcastChannel' in self) ? new BroadcastChannel('vd-demo-sync') : null;
    if(this.bc) this.bc.onmessage = e => { const m = e.data; if(m && m.ops && m.tab !== this.tab){ this.apply(m.ops); this.hooks.forEach(h => h(m.ops, false)); } };
    addEventListener('pagehide', () => { if(this.disc.size){ const ops = [...this.disc.values()]; this.disc.clear(); this.write(ops, true); } });
  }
  ref(p){ return new Ref(this, segs(p)); }
  pushId(){ return Date.now().toString(36).padStart(9, '0') + (this.seq++ % 1296).toString(36).padStart(2, '0') + Math.random().toString(36).slice(2, 8); }
  get(p){ return clone(getAt(this.tree, segs(p))); }
  // ".info/connected" and ".info/serverTimeOffset" are answered locally, as Firebase does.
  raw(s){ return s[0] === '.info' ? (s[1] === 'connected' ? true : 0) : getAt(this.tree, s); }
  denied(why){ return Object.assign(new Error('PERMISSION_DENIED: ' + why), { code: 'PERMISSION_DENIED' }); }

  write(ops, admin){
    const now = Date.now();
    const res = ops.map(o => ({ s: o.s, v: resolveSentinels(clone(o.v), now) }));
    if(this.rules && !admin){
      let after = clone(this.tree) || {};
      for(const o of res) after = setAt(after, o.s, 0, o.v) || {};
      const why = this.rules.checkWrite(this.getAuth(), res, this.tree, after, now);
      if(why){ if(self.__VD_DENIALS) self.__VD_DENIALS.push('write ' + why); return Promise.reject(this.denied(why)); }
    }
    this.apply(res);
    try{ localStorage.setItem(DB_KEY, JSON.stringify(this.tree)); }catch(e){}
    if(this.bc) this.bc.postMessage({ ops: res, tab: this.tab });
    this.hooks.forEach(h => h(res, true));
    return Promise.resolve();
  }
  admin(updates){ return this.write(Object.entries(updates).map(([k, v]) => ({ s: segs(k), v })), true); }

  apply(ops){
    for(const o of ops) this.tree = setAt(this.tree, o.s, 0, o.v) || {};
    this.queue.push(ops);
    if(this.draining) return;
    this.draining = true;
    while(this.queue.length){
      const batch = this.queue.shift();
      for(const L of this.listeners.slice()){
        if(batch.some(o => related(o.s, L.s))) this.fire(L);
      }
    }
    this.draining = false;
  }
  canRead(ref){
    if(!this.rules || ref._s[0] === '.info') return null;
    const why = this.rules.checkRead(this.getAuth(), ref._s, ref._q, this.tree, Date.now());
    if(why && self.__VD_DENIALS) self.__VD_DENIALS.push('read ' + why);
    return why;
  }
  read(ref){
    const why = this.canRead(ref);
    if(why) return Promise.reject(this.denied(why));
    const { value, keys } = ref._q ? applyQuery(this.raw(ref._s), ref._q) : { value: this.raw(ref._s) };
    return Promise.resolve(new Snap(this, ref._s, clone(value), keys));
  }
  listen(ref, ev, fn, errFn){
    const why = this.canRead(ref);
    if(why){ setTimeout(() => errFn && errFn(this.denied(why)), 0); return; }
    const L = { s: ref._s, q: ref._q, ev, fn, fired: false, prev: null };
    this.listeners.push(L);
    setTimeout(() => { if(!L.fired && this.listeners.includes(L)) this.fire(L); }, 0);
  }
  unlisten(ref, ev, fn){
    const key = ref._s.join('/');
    this.listeners = this.listeners.filter(L => !(L.s.join('/') === key && (!ev || L.ev === ev) && (!fn || L.fn === fn)));
  }
  fire(L){
    const raw = this.raw(L.s);
    if(L.ev === 'value'){
      const { value, keys } = L.q ? applyQuery(raw, L.q) : { value: raw };
      const json = JSON.stringify(value);
      if(L.fired && json === L.prev) return;
      L.fired = true; L.prev = json;
      try{ L.fn(new Snap(this, L.s, clone(value), keys)); }catch(e){ console.error(e); }
      return;
    }
    const { value, keys } = applyQuery(raw, L.q);
    const map = {}; keys.forEach(k => map[k] = JSON.stringify(value[k]));
    const prev = L.prev || {}; L.fired = true; L.prev = map;
    const call = (k, json) => { try{ L.fn(new Snap(this, L.s.concat(k), JSON.parse(json))); }catch(e){ console.error(e); } };
    if(L.ev === 'child_added') keys.forEach(k => { if(!(k in prev)) call(k, map[k]); });
    else if(L.ev === 'child_removed') Object.keys(prev).forEach(k => { if(!(k in map)) call(k, prev[k]); });
    else if(L.ev === 'child_changed') keys.forEach(k => { if(k in prev && prev[k] !== map[k]) call(k, map[k]); });
  }
}
const related = (a, b) => { const n = Math.min(a.length, b.length); for(let i = 0; i < n; i++) if(a[i] !== b[i]) return false; return true; };

/* ---------- files (voice notes and photos) live in IndexedDB so every tab can read them ---------- */
let idbP = null;
const idb = () => idbP || (idbP = new Promise((res, rej) => { const r = indexedDB.open('vd-demo-blobs', 1); r.onupgradeneeded = () => r.result.createObjectStore('b'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
const idbDo = async (mode, fn) => { const d = await idb(); return new Promise((res, rej) => { const rq = fn(d.transaction('b', mode).objectStore('b')); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); }); };
const urlCache = new Map();

/* ---------- sample people, so the demo isn't an empty room ---------- */
const SAMPLES = [
  ['sample01', 'Aanya', 27, 'woman', 'men', 'Bengaluru', 'Product designer. I will pause a film to explain why a shot is good, and I am not sorry.', ['Films', 'Filter coffee', 'Trekking']],
  ['sample02', 'Kabir', 29, 'man', 'women', 'Mumbai', 'Sound engineer by day. My watchlist is 400 titles long and growing faster than I can get through it.', ['Indie music', 'Cooking', 'Football']],
  ['sample03', 'Meher', 25, 'woman', 'everyone', 'Pune', 'Law student. Looking for someone to yell at reality TV with.', ['Reality TV', 'Board games', 'Chai']],
  ['sample04', 'Rohan', 31, 'man', 'women', 'Delhi', 'I run, I bake bread badly, and I have opinions about every Batman.', ['Running', 'Baking', 'Comics']],
  ['sample05', 'Zoya', 28, 'woman', 'men', 'Hyderabad', 'Data person. Tell me the last thing you watched that made you text someone about it.', ['Documentaries', 'Badminton', 'Biryani']],
  ['sample06', 'Arjun', 26, 'man', 'everyone', 'Kolkata', 'Photographer. Happiest on a long call with something playing in the background.', ['Photography', 'Anime', 'Street food']],
  ['sample07', 'Ishaan', 30, 'man', 'men', 'Chennai', 'Architect. Slow mornings, loud playlists, long walks.', ['Architecture', 'Vinyl', 'Swimming']],
  ['sample08', 'Tara', 24, 'nonbinary', 'everyone', 'Goa', 'Illustrator. I will send you a voice note instead of typing. Fair warning.', ['Drawing', 'Podcasts', 'Beaches']]
];
const REPLIES = ['Ha, okay, I like that.', 'This is a sample profile, so I can only say a few things. Open a second tab and sign in as someone else to try calls and screen sharing with a real person.', 'Want to watch something? Paste a YouTube link in the room.', 'Good question. Ask me again on a call.', 'Send me a voice note, I like hearing how people talk.'];
export const isSample = uid => /^sample\d\d$/.test(uid || '');
export function sampleArt(n){
  const P = [['#D23A62', '#3C3399'], ['#2B7FC9', '#1E8E5A'], ['#C9741F', '#D23A62'], ['#3C3399', '#0F8A8A'], ['#8B3FCF', '#D23A62'], ['#1E8E5A', '#C9741F'], ['#0F8A8A', '#3C3399'], ['#B8336A', '#C9741F']][(n - 1) % 8];
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 500"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + P[0] + '"/><stop offset="1" stop-color="' + P[1] + '"/></linearGradient></defs>'
    + '<rect width="400" height="500" fill="url(#g)"/><circle cx="' + (300 - n * 12) + '" cy="110" r="150" fill="#fff" opacity=".08"/>'
    + '<circle cx="200" cy="205" r="78" fill="#fff" opacity=".88"/><path d="M52 500c0-98 66-168 148-168s148 70 148 168z" fill="#fff" opacity=".88"/></svg>';
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

const CATALOG = [
  { id: 'coffee', emoji: '☕', title: 'Coffee on me', amount: 250, blurb: 'A café voucher for their next cup.' },
  { id: 'dessert', emoji: '🍰', title: 'Dessert run', amount: 400, blurb: 'Something sweet, delivered.' },
  { id: 'movie', emoji: '🎬', title: 'Movie night', amount: 500, blurb: 'A ticket voucher for a film of their choice.' },
  { id: 'dinner', emoji: '🍜', title: 'Dinner in', amount: 750, blurb: 'A food-delivery voucher for a proper meal.' },
  { id: 'flowers', emoji: '💐', title: 'Flowers', amount: 900, blurb: 'A florist voucher.' },
  { id: 'treat', emoji: '🎁', title: 'Pick your own', amount: 1500, blurb: 'A shopping voucher they can spend anywhere.' }
];

export function createDemoBackend(){
  const db = new DemoDB();
  const accounts = () => { try{ return JSON.parse(localStorage.getItem(ACC_KEY) || '[]'); }catch(e){ return []; } };
  const subs = [];
  const auth = {
    user: null,
    accounts,
    async init(){
      let uid = null; try{ uid = sessionStorage.getItem(UID_KEY); }catch(e){}
      const acc = accounts().find(a => a.uid === uid);
      this.user = acc ? { uid: acc.uid, email: acc.name.toLowerCase().replace(/[^a-z0-9]/g, '') + '@demo.local', name: acc.name } : null;
      return this.user;
    },
    async demoSignIn(name, uid){
      const list = accounts(); let acc = uid ? list.find(a => a.uid === uid) : null;
      if(!acc){ acc = { uid: 'demo' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36), name: String(name).slice(0, 30) }; list.push(acc); localStorage.setItem(ACC_KEY, JSON.stringify(list)); }
      try{ sessionStorage.setItem(UID_KEY, acc.uid); }catch(e){}
      await this.init(); subs.forEach(f => f(this.user)); return this.user;
    },
    async signOut(){ try{ sessionStorage.removeItem(UID_KEY); }catch(e){} this.user = null; },
    async refreshToken(){},
    onChange(fn){ subs.push(fn); }
  };
  db.getAuth = () => auth.user ? { uid: auth.user.uid, token: { email: auth.user.email, firebase: { sign_in_provider: 'password' }, plusUntil: db.get('entitlements/' + auth.user.uid + '/plusUntil') || 0 } } : null;

  // Sample people answer once or twice, and a closed room is emptied (the server does this in the real app).
  let replyN = 0;
  db.hooks.push((ops, local) => {
    for(const o of ops){
      const s = o.s;
      if(local && s[0] === 'rooms' && s[2] === 'chat' && s.length === 4 && o.v && auth.user && o.v.cid === auth.user.uid && o.v.type !== 'sys'){
        const other = s[1].split('_').find(u => u !== auth.user.uid);
        if(isSample(other)){
          const room = s[1], me = auth.user.uid;
          setTimeout(() => db.admin({ ['rooms/' + room + '/typing/' + other]: { name: 'x', at: Date.now() } }), 500);
          setTimeout(() => {
            if(db.get('rooms/' + room + '/meta/closed')) return;
            const text = REPLIES[replyN++ % REPLIES.length], at = Date.now();
            db.admin({ ['rooms/' + room + '/typing/' + other]: null, ['rooms/' + room + '/chat/' + db.pushId()]: { type: 'text', text, cid: other, at },
              ['matches/' + me + '/' + room + '/last']: text.slice(0, 80), ['matches/' + me + '/' + room + '/lastAt']: at, ['matches/' + me + '/' + room + '/lastBy']: other });
          }, 1900);
        }
      }
      if(local && s[0] === 'rooms' && s[2] === 'meta' && s[3] === 'closed' && o.v === true){
        const room = s[1];
        db.admin({ ['rooms/' + room + '/chat']: null, ['rooms/' + room + '/watch']: null, ['rooms/' + room + '/call']: null, ['rooms/' + room + '/typing']: null, ['rooms/' + room + '/presence']: null, ['rooms/' + room + '/seen']: null, ['rooms/' + room + '/rate']: null, ['rooms/' + room + '/reactions']: null });
      }
    }
  });

  const member = (room, uid) => { const m = db.get('rooms/' + room + '/meta'); return !!(m && !m.closed && (m.a === uid || m.b === uid)); };
  const fail = msg => { throw new Error(msg); };

  async function callFn(name, data){
    const uid = auth.user && auth.user.uid; if(!uid) fail('Please sign in first.');
    data = data || {}; const now = Date.now();
    switch(name){
      case 'getIceServers': return { iceServers: [] };
      case 'getGiftCatalog': return { items: CATALOG, currency: 'INR', symbol: '₹', maxPerDay: 3, demo: true };
      case 'createGiftOrder': {
        const item = CATALOG.find(i => i.id === data.itemId); if(!item) fail('That gift isn’t available.');
        const room = String(data.room || ''); if(!member(room, uid)) fail('You can only send gifts inside one of your rooms.');
        const all = db.get('gifts') || {};
        if(Object.values(all).filter(g => g.from === uid && g.status !== 'created' && g.at > now - DAY).length >= 3) fail('You’ve reached today’s limit of 3 gifts. Try again tomorrow.');
        const m = db.get('rooms/' + room + '/meta'); const to = m.a === uid ? m.b : m.a;
        const giftId = db.pushId();
        await db.admin({ ['gifts/' + giftId]: { from: uid, to, room, itemId: item.id, title: item.title, emoji: item.emoji, amount: item.amount, currency: 'INR', note: String(data.note || '').slice(0, 120), status: 'created', at: now } });
        return { demo: true, giftId, amount: item.amount };
      }
      case 'verifyGiftPayment': {
        const g = db.get('gifts/' + data.giftId); if(!g || g.from !== uid) fail('Payment could not be verified.');
        if(g.status !== 'created') return { ok: true };
        const text = '🎁 ' + g.title;
        await db.admin({ ['gifts/' + data.giftId + '/status']: 'paid', ['gifts/' + data.giftId + '/paidAt']: now,
          ['rooms/' + g.room + '/chat/' + db.pushId()]: { type: 'gift', giftId: data.giftId, title: g.title, emoji: g.emoji, amount: g.amount, note: g.note || null, cid: uid, to: g.to, at: now },
          ['matches/' + uid + '/' + g.room + '/last']: text, ['matches/' + uid + '/' + g.room + '/lastAt']: now, ['matches/' + uid + '/' + g.room + '/lastBy']: uid,
          ['matches/' + g.to + '/' + g.room + '/last']: text, ['matches/' + g.to + '/' + g.room + '/lastAt']: now, ['matches/' + g.to + '/' + g.room + '/lastBy']: uid });
        // In the real app an admin (or your voucher provider) delivers the code. The demo delivers a made-up one after a few seconds.
        setTimeout(() => db.admin({ ['giftCodes/' + data.giftId]: { to: g.to, code: 'DEMO-' + Math.random().toString(36).slice(2, 6).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase(), note: 'Demo code. Not a real voucher.', at: Date.now() }, ['gifts/' + data.giftId + '/status']: 'delivered' }), 3500);
        return { ok: true };
      }
      case 'demoSetPlus': {
        const until = data.on ? now + 30 * DAY : 0;
        await db.admin({ ['entitlements/' + uid]: { plusUntil: until, plus: !!data.on, sources: { demo: { until, at: now } } } });
        return { plusUntil: until };
      }
      case 'deleteMyMessages': {
        const room = String(data.room || ''); const chat = db.get('rooms/' + room + '/chat') || {}; const up = {}; let n = 0;
        for(const [k, m] of Object.entries(chat)) if(m.cid === uid && m.type !== 'gift'){ up['rooms/' + room + '/chat/' + k] = null; n++; }
        if(n) await db.admin(up); return { deleted: n };
      }
      case 'deleteAccount': {
        const up = { ['profiles/' + uid]: null, ['users/' + uid]: null, ['blocks/' + uid]: null, ['entitlements/' + uid]: null, ['online/' + uid]: null, ['rings/' + uid]: null };
        for(const [room, m] of Object.entries(db.get('matches/' + uid) || {})){ up['rooms/' + room] = null; up['matches/' + uid + '/' + room] = null; if(m.with) up['matches/' + m.with + '/' + room] = null; }
        await db.admin(up);
        localStorage.setItem(ACC_KEY, JSON.stringify(accounts().filter(a => a.uid !== uid)));
        return {};
      }
      case 'createWebSubscription': case 'verifyWebSubscription': case 'cancelWebSubscription':
        fail('Payments are switched off in demo mode. Use “Turn on Plus (demo)” on the You tab to try Plus features.');
    }
    fail('Unknown function ' + name);
  }

  const files = {
    async upload(path, blob){ await idbDo('readwrite', st => st.put(blob, path)); urlCache.set(path, URL.createObjectURL(blob)); return { url: 'demo-blob:' + path, path }; },
    async url(u){
      if(u.startsWith('sample:')) return sampleArt(+u.slice(7));
      if(!u.startsWith('demo-blob:')) return u;
      const path = u.slice(10); if(urlCache.has(path)) return urlCache.get(path);
      const blob = await idbDo('readonly', st => st.get(path)); if(!blob) throw new Error('gone');
      const o = URL.createObjectURL(blob); urlCache.set(path, o); return o;
    },
    async remove(path){ urlCache.delete(path); await idbDo('readwrite', st => st.delete(path)); }
  };

  return { db, auth, callFn, files, reset(){ localStorage.removeItem(DB_KEY); localStorage.removeItem(ACC_KEY); localStorage.removeItem('vd-underage'); try{ sessionStorage.removeItem(UID_KEY); indexedDB.deleteDatabase('vd-demo-blobs'); }catch(e){} } };
}
