// Profiles of other people: fetching, avatars and the full-profile overlay.
import { $, el, S, colorFor, clean } from './core.js';
import { ref, setImg } from './backend.js';

// Firebase returns short lists as arrays and sparse ones as objects; this accepts both.
export const list = v => Array.isArray(v) ? v.filter(x => x != null) : Object.values(v || {});
export const roomIdOf = (a, b) => [a, b].sort().join('_');

const WANT = { women: 'woman', men: 'man' };
// Would `seeker` want to see `target`? ("Everyone" sees everyone; non-binary people are shown to those who chose "Everyone".)
export const fits = (seeker, target) => !!seeker && !!target && (seeker.seeking === 'everyone' || WANT[seeker.seeking] === target.gender);

export async function getProfile(uid, fresh){
  if(!uid) return null;
  if(!fresh && S.profiles.has(uid)) return S.profiles.get(uid);
  try{
    const p = (await ref('profiles/' + uid).once('value')).val();
    S.profiles.set(uid, p); return p;
  }catch(e){ return S.profiles.get(uid) || null; }
}
export const nameOf = p => p && p.name ? clean(p.name) : 'Someone';
export const mainPhoto = p => list(p && p.photos)[0] || null;

// Fills a <span class="av"> with a photo, or the person's initial on their colour.
export function fillAvatar(node, uid, p){
  node.textContent = ''; node.style.background = colorFor(uid);
  node.append(el('span', { class: 'ini', text: (nameOf(p)[0] || '?').toUpperCase() }));
  const ph = mainPhoto(p);
  if(ph){ const img = el('img', { alt: '' }); img.onerror = () => img.remove(); setImg(img, ph); node.append(img); }
  node.classList.toggle('on', !!S.online[uid]);
  node.dataset.uid = uid;
}
// Keeps every avatar's "light on" ring in step with who's online.
export function refreshOnline(uid){ document.querySelectorAll('.av[data-uid="' + CSS.escape(uid) + '"]').forEach(n => n.classList.toggle('on', !!S.online[uid])); }

// A photo strip you can tap through (left / right halves), used on Discover and in the profile overlay.
export function photoStrip(uid, p){
  const photos = list(p && p.photos); let i = 0;
  const box = el('div', { class: 'photo', style: 'background:' + colorFor(uid) });
  const ini = el('span', { class: 'ini', text: (nameOf(p)[0] || '?').toUpperCase() });
  const img = el('img', { alt: photos.length ? nameOf(p) + '’s photo' : '', hidden: !photos.length });
  img.onerror = () => { img.hidden = true; };
  const dots = el('div', { class: 'dots', hidden: photos.length < 2 }, photos.map(() => el('i')));
  const show = n => { i = (n + photos.length) % photos.length; img.hidden = false; setImg(img, photos[i]); [...dots.children].forEach((d, k) => d.classList.toggle('on', k === i)); };
  box.append(ini, img, dots);
  if(photos.length){ show(0); }
  if(photos.length > 1){
    box.append(el('button', { class: 'ph-nav prev', 'aria-label': 'Previous photo', onclick: () => show(i - 1) }), el('button', { class: 'ph-nav next', 'aria-label': 'Next photo', onclick: () => show(i + 1) }));
  }
  return box;
}

export function profileDetails(p){
  const kids = [];
  if(p.city) kids.push(el('p', { class: 'city', text: clean(p.city) }));
  if(p.bio) kids.push(el('p', { class: 'bio', text: clean(p.bio) }));
  const ints = list(p.interests);
  if(ints.length) kids.push(el('ul', { class: 'chips static' }, ints.map(t => el('li', { text: clean(String(t)) }))));
  return kids;
}

// Full profile in an overlay. actions: [{ label, fn, primary, danger }]
export function showProfile(uid, p, actions){
  const body = $('pvBody'); body.textContent = '';
  body.append(
    photoStrip(uid, p),
    el('div', { class: 'pv-info' },
      el('h3', {}, nameOf(p), p.age ? el('span', { class: 'age', text: ' ' + p.age }) : null, p.sample ? el('span', { class: 'tag', text: 'Sample profile' }) : null),
      profileDetails(p),
      el('div', { class: 'row' }, (actions || []).map(a => el('button', { class: 'btn' + (a.primary ? ' primary' : '') + (a.danger ? ' danger' : ''), text: a.label, onclick: () => { closeProfile(); a.fn(); } })))
    ));
  $('profileView').hidden = false;
}
export function closeProfile(){ $('profileView').hidden = true; }
