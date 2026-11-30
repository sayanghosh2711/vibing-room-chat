// One doorway to the server. The rest of the app never talks to Firebase directly.
//   mode 'firebase' : config.js is filled in → real Firebase (database, sign-in, storage, functions)
//   mode 'demo'     : config.js is empty     → the in-browser demo backend (js/demo-backend.js)
import { SET, loadScript } from './core.js';
import { createDemoBackend } from './demo-backend.js';

const cfg = window.FIREBASE_CONFIG || {};
const FB_VER = '10.12.2';
export const B = { mode: (cfg.apiKey && cfg.databaseURL) ? 'firebase' : 'demo', db: null, offset: 0, demo: null };
let storage = null, fns = null;

export const serverNow = () => Date.now() + B.offset;
export const TS = () => B.mode === 'firebase' ? firebase.database.ServerValue.TIMESTAMP : { '.sv': 'timestamp' };
export const db = () => B.db;
export const ref = path => B.db.ref(path);

export async function initBackend(){
  if(B.mode === 'demo'){
    B.demo = createDemoBackend(); B.db = B.demo.db;
    // QA only: "?rules=1" makes the demo backend enforce firebase/database.rules.json (needs the repo root served).
    if(new URLSearchParams(location.search).has('rules')){
      const [m, json] = await Promise.all([import('/tests/rules-sim.js'), fetch('/firebase/database.rules.json').then(r => r.json())]);
      B.db.rules = m.createRules(json);
    }
    return;
  }
  const base = 'https://www.gstatic.com/firebasejs/' + FB_VER + '/firebase-';
  await loadScript(base + 'app-compat.js');
  await Promise.all(['database', 'auth', 'functions', 'storage'].map(n => loadScript(base + n + '-compat.js')));
  firebase.initializeApp(cfg);
  if(SET.appCheckSiteKey){
    try{ await loadScript(base + 'app-check-compat.js'); firebase.appCheck().activate(SET.appCheckSiteKey, true); }
    catch(e){ console.warn('App Check not started', e); }
  }
  B.db = firebase.database();
  B.db.ref('.info/serverTimeOffset').on('value', s => { B.offset = s.val() || 0; });
  try{ storage = firebase.storage(); }catch(e){ console.warn('Storage not available', e); }
  fns = firebase.app().functions(SET.functionsRegion || 'asia-southeast1');
}

/* ---------- sign-in ---------- */
const shape = u => (u && !u.isAnonymous) ? { uid: u.uid, email: u.email || '', name: u.displayName || '' } : null;
export const auth = {
  user: null,
  async init(){
    if(B.mode === 'demo'){ this.user = await B.demo.auth.init(); return this.user; }
    const a = firebase.auth();
    let redirectError = null;
    await a.getRedirectResult().catch(e => { redirectError = e; });
    const u = await new Promise(res => { const un = a.onAuthStateChanged(x => { un(); res(x); }); });
    this.user = shape(u); this.redirectError = redirectError;
    return this.user;
  },
  // Calls fn once, the first time someone signs in after the page loaded signed-out.
  onSignIn(fn){
    if(B.mode === 'demo') B.demo.auth.onChange(u => { if(u) fn(); });
    else firebase.auth().onAuthStateChanged(u => { if(u && !u.isAnonymous) fn(); });
  },
  async google(){
    const p = new firebase.auth.GoogleAuthProvider();
    try{ await firebase.auth().signInWithPopup(p); }
    catch(e){ if(e && (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment')) await firebase.auth().signInWithRedirect(p); else throw e; }
  },
  emailSignIn: (email, pw) => firebase.auth().signInWithEmailAndPassword(email, pw),
  async emailCreate(email, pw){ const r = await firebase.auth().createUserWithEmailAndPassword(email, pw); r.user.sendEmailVerification().catch(() => {}); },
  reset: email => firebase.auth().sendPasswordResetEmail(email),
  demoSignIn: (name, uid) => B.demo.auth.demoSignIn(name, uid),
  demoAccounts: () => B.demo.auth.accounts(),
  async signOut(){ if(B.mode === 'demo') await B.demo.auth.signOut(); else await firebase.auth().signOut().catch(() => {}); },
  // After Plus changes, the sign-in token is refreshed so the database rules see the new plan.
  async refreshToken(){ if(B.mode === 'firebase'){ const u = firebase.auth().currentUser; if(u) await u.getIdToken(true).catch(() => {}); } }
};

/* ---------- server functions ---------- */
export async function callFn(name, data){
  if(B.mode === 'demo') return B.demo.callFn(name, data);
  if(!fns) throw new Error('The server isn’t available. Check your connection and reload.');
  const r = await fns.httpsCallable(name)(data || {});
  return r.data;
}

/* ---------- files: voice notes and profile photos ---------- */
export async function uploadBlob(path, blob, contentType){
  if(B.mode === 'demo') return B.demo.files.upload(path, blob);
  if(!storage) throw new Error('File storage isn’t set up yet.');
  const r = storage.ref(path);
  await r.put(blob, { contentType });
  return { url: await r.getDownloadURL(), path: r.fullPath };
}
// Turns a stored address into one an <img> or <audio> can play.
export async function mediaUrl(u){ if(!u) throw new Error('missing'); return B.mode === 'demo' ? B.demo.files.url(u) : u; }
export async function deleteBlob(path){
  try{ if(B.mode === 'demo') await B.demo.files.remove(path); else if(storage) await storage.ref(path).delete(); }catch(e){}
}
// Shows a photo in an <img>, falling back quietly if it can't be loaded.
export function setImg(img, u){ if(!u){ img.removeAttribute('src'); return; } mediaUrl(u).then(x => { img.src = x; }).catch(() => { img.removeAttribute('src'); img.classList.add('broken'); }); }
