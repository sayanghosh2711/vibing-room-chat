// Signing in, and everything that follows you around once you have: your profile, your plan, your blocks.
import { $, el, S, APP, hasBad, ageFromDob, toast, emit, isPlus } from './core.js';
import { B, ref, auth, TS, serverNow } from './backend.js';
import { syncPlusFlag } from './account.js';

const loginStatus = t => { $('loginStatus').textContent = t || ''; };
function authErr(e){
  const map = {
    'auth/invalid-credential': 'That email and password don’t match.', 'auth/wrong-password': 'That email and password don’t match.',
    'auth/user-not-found': 'There’s no account with that email. Choose “Create account”.', 'auth/email-already-in-use': 'That email already has an account. Choose “Sign in”.',
    'auth/weak-password': 'Use a password with at least 8 characters.', 'auth/invalid-email': 'That email doesn’t look right.',
    'auth/popup-closed-by-user': '', 'auth/cancelled-popup-request': '', 'auth/user-cancelled': '',
    'auth/network-request-failed': 'No internet connection.', 'auth/too-many-requests': 'Too many tries. Wait a minute and try again.',
    'auth/operation-not-allowed': 'This sign-in option isn’t switched on yet (Firebase → Authentication → Sign-in method).',
    'auth/unauthorized-domain': 'This website isn’t on the allowed list yet (Firebase → Authentication → Settings → Authorized domains).',
    'auth/account-exists-with-different-credential': 'You already signed up a different way with this email. Use that one.'
  };
  const c = (e && e.code) || '';
  return c in map ? map[c] : 'Sign-in didn’t work. Please try again.';
}

function showLogin(){
  $('boot').hidden = true; $('loginView').hidden = false;
  $('brandName').textContent = APP;
  if(B.mode === 'demo'){
    $('demoLogin').hidden = false;
    const box = $('demoAccounts'); box.textContent = '';
    const accs = auth.demoAccounts();
    if(accs.length) box.append(el('p', { class: 'muted', text: 'Continue as' }), ...accs.map(a => el('button', { class: 'btn small', text: a.name, onclick: () => auth.demoSignIn(a.name, a.uid) })));
    const go = () => { const n = $('demoName').value.trim(); if(!n){ loginStatus('Enter a first name.'); return; } if(hasBad(n)){ loginStatus('Please choose a different name.'); return; } S.suggestedName = n; auth.demoSignIn(n); };
    $('demoGo').onclick = go; $('demoName').addEventListener('keydown', e => { if(e.key === 'Enter') go(); });
  } else {
    $('fbLogin').hidden = false;
    if(auth.redirectError) loginStatus(authErr(auth.redirectError));
    const run = async fn => { try{ await fn(); }catch(e){ loginStatus(authErr(e)); } };
    $('googleBtn').onclick = () => { loginStatus('Signing in…'); run(() => auth.google()); };
    const creds = () => ({ email: $('emailIn').value.trim(), pw: $('pwIn').value });
    $('signInEmail').onclick = () => { const { email, pw } = creds(); if(!email || !pw){ loginStatus('Enter your email and password.'); return; } loginStatus('Signing in…'); run(() => auth.emailSignIn(email, pw)); };
    $('createEmail').onclick = () => { const { email, pw } = creds(); if(!email){ loginStatus('Enter your email.'); return; } if(pw.length < 8){ loginStatus('Use a password with at least 8 characters.'); return; } loginStatus('Creating your account…'); run(() => auth.emailCreate(email, pw)); };
    $('resetPw').onclick = () => { const { email } = creds(); if(!email){ loginStatus('Enter your email first.'); return; } run(async () => { await auth.reset(email); loginStatus('Check your email for a link to reset your password.'); }); };
    $('pwIn').addEventListener('keydown', e => { if(e.key === 'Enter') $('signInEmail').click(); });
  }
  auth.onSignIn(() => location.reload());        // start fresh once signed in
}

// Returns 'login' (not signed in), 'banned', 'setup' (signed in, no profile yet) or 'ready'.
export async function startSession(){
  const user = await auth.init();
  if(!user){ showLogin(); return 'login'; }
  S.uid = user.uid; S.email = user.email; S.suggestedName = S.suggestedName || (user.name || '').split(' ')[0];

  const [banned, priv, profile] = await Promise.all([
    ref('banned/' + S.uid).once('value').then(s => s.val() === true).catch(() => false),
    ref('users/' + S.uid).once('value').then(s => s.val() || {}).catch(() => ({})),
    ref('profiles/' + S.uid).once('value').then(s => s.val()).catch(() => null)
  ]);
  if(banned){
    $('boot').hidden = true; $('loginView').hidden = false; $('demoLogin').hidden = true; $('fbLogin').hidden = true;
    loginStatus('This account has been removed from ' + APP + ' for breaking the rules. If you think this is a mistake, contact us.');
    $('loginStatus').append(el('br'), el('button', { class: 'linkbtn', text: 'Sign out', onclick: async () => { await auth.signOut(); location.reload(); } }));
    return 'banned';
  }
  S.priv = priv; S.profile = profile; if(profile) S.profiles.set(S.uid, profile);

  // Plan: written only by the server. The sign-in token is refreshed so the database rules see it too.
  ref('entitlements/' + S.uid).on('value', async s => {
    const v = s.val() || {}, before = isPlus();
    S.entitlement = v; S.plusUntil = v.plusUntil || 0;
    await auth.refreshToken();
    syncPlusFlag(); emit('plus');
    if(!before && isPlus() && S.started) toast('Plus is on. Enjoy!');
  }, () => {});
  ref('blocks/' + S.uid).on('value', s => { S.blocks = s.val() || {}; emit('blocks'); }, () => {});
  ref('banned').on('value', s => {
    S.banned = s.val() || {};
    if(S.banned[S.uid]){ emit('signing-out'); auth.signOut().then(() => location.reload()); }
    emit('blocks');
  }, () => {});
  ref('users/' + S.uid + '/notice').on('value', s => { const n = s.val(); if(n && n.text){ toast(String(n.text), 8000); s.ref.remove().catch(() => {}); } }, () => {});
  return profile ? 'ready' : 'setup';
}

// Once there's a profile: show me as online, and keep my age and "last active" current.
export function goOnline(){
  S.started = true;
  const on_ = ref('online/' + S.uid);
  ref('.info/connected').on('value', s => { if(s.val()){ on_.onDisconnect().remove(); on_.set(TS()).catch(() => {}); } });
  const touch = () => ref('profiles/' + S.uid + '/lastActive').set(TS()).catch(() => {});
  touch(); setInterval(() => { if(document.visibilityState === 'visible') touch(); }, 5 * 60000);
  const age = ageFromDob(S.priv.dob, serverNow());
  if(age >= 18 && age <= 99 && S.profile && age !== S.profile.age){ S.profile.age = age; ref('profiles/' + S.uid + '/age').set(age).catch(() => {}); }
  syncPlusFlag();
}
