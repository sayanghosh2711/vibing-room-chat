// A small evaluator for Firebase Realtime Database security rules. QA ONLY.
// It lets the in-browser demo backend enforce firebase/database.rules.json, so the app's real reads and
// writes are checked against the real rules without a Firebase project.
//
// It follows Firebase's model:
//   .read / .write  cascade: allowed if the rule at the path OR any ancestor is true.
//   .validate       does not cascade: every .validate on the way down to the written path, and inside the
//                   written data, must be true wherever the new data exists. (Deletes skip validation.)
//   A multi-path update is checked path by path, with newData showing the result of the whole update.
// It is deliberately strict: where Firebase's behaviour is ambiguous it refuses, so passing here is a
// meaningful signal. It is not a substitute for testing against the Firebase emulator before launch.

const getAt = (node, s) => { for(const k of s){ if(node == null || typeof node !== 'object') return null; node = node[k]; } return node === undefined ? null : node; };

class RSnap {
  constructor(tree, s){ this._t = tree; this._s = s; }
  val(){ const v = getAt(this._t, this._s); return v === undefined ? null : v; }
  child(p){ return new RSnap(this._t, this._s.concat(String(p).split('/').filter(Boolean))); }
  parent(){ return new RSnap(this._t, this._s.slice(0, -1)); }
  exists(){ return this.val() !== null; }
  hasChild(p){ return this.child(p).exists(); }
  hasChildren(list){ const v = this.val(); if(!v || typeof v !== 'object') return false; return list ? list.every(k => this.hasChild(k)) : Object.keys(v).length > 0; }
  isString(){ return typeof this.val() === 'string'; }
  isNumber(){ return typeof this.val() === 'number'; }
  isBoolean(){ return typeof this.val() === 'boolean'; }
}

// The string helpers rules can call.
const SP = String.prototype;
if(!SP.matches) Object.defineProperty(SP, 'matches', { value(re){ return re.test(this); } });
if(!SP.contains) Object.defineProperty(SP, 'contains', { value(x){ return this.includes(x); } });
if(!SP.beginsWith) Object.defineProperty(SP, 'beginsWith', { value(x){ return this.startsWith(x); } });

export function createRules(json){
  const rulesRoot = json.rules || {};
  const cache = new Map();
  function run(expr, scope, vars){
    if(typeof expr === 'boolean') return expr;
    let fn = cache.get(expr);
    if(!fn){ fn = new Function('auth', 'root', 'data', 'newData', 'now', 'query', '$vars', 'with($vars){ return (' + expr + '); }'); cache.set(expr, fn); }
    try{ return fn(scope.auth, scope.root, scope.data, scope.newData, scope.now, scope.query || {}, vars) === true; }
    catch(e){ return false; }             // e.g. auth is null: Firebase treats an error as "false"
  }
  // The rule nodes on the way down to a path: [{ node, vars, depth }] (stops where the rules stop).
  function chain(s){
    const out = [{ node: rulesRoot, vars: {}, depth: 0 }]; let node = rulesRoot, vars = {};
    for(let i = 0; i < s.length; i++){
      const next = step(node, s[i], vars); if(!next) break;
      node = next.node; vars = next.vars; out.push({ node, vars, depth: i + 1 });
    }
    return out;
  }
  function step(node, key, vars){
    if(node && typeof node[key] === 'object' && !key.startsWith('.')) return { node: node[key], vars };
    const wild = node && Object.keys(node).find(k => k.startsWith('$'));
    return wild ? { node: node[wild], vars: { ...vars, [wild]: key } } : null;
  }
  const path = s => '/' + s.join('/');

  function checkWrite(auth, ops, before, after, now){
    for(const op of ops){
      const s = op.s, links = chain(s);
      const scopeAt = d => ({ auth, now, root: new RSnap(before, []), data: new RSnap(before, s.slice(0, d)), newData: new RSnap(after, s.slice(0, d)) });
      if(!links.some(l => '.write' in l.node && run(l.node['.write'], scopeAt(l.depth), l.vars))) return 'no .write rule allows ' + path(s);
      for(const l of links){
        if('.validate' in l.node && getAt(after, s.slice(0, l.depth)) !== null && !run(l.node['.validate'], scopeAt(l.depth), l.vars)) return '.validate failed at ' + path(s.slice(0, l.depth)) + ' (writing ' + path(s) + ')';
      }
      // inside the data being written
      const last = links[links.length - 1];
      if(last.depth === s.length){
        const bad = validateBelow(last.node, last.vars, s, auth, before, after, now);
        if(bad) return bad + ' (writing ' + path(s) + ')';
      }
    }
    return null;
  }
  function validateBelow(node, vars, s, auth, before, after, now){
    const val = getAt(after, s);
    if(val === null || typeof val !== 'object') return null;
    for(const key of Object.keys(val)){
      const next = step(node, key, vars); if(!next) continue;
      const cs = s.concat(key);
      if('.validate' in next.node && !run(next.node['.validate'], { auth, now, root: new RSnap(before, []), data: new RSnap(before, cs), newData: new RSnap(after, cs) }, next.vars)) return '.validate failed at ' + path(cs);
      const bad = validateBelow(next.node, next.vars, cs, auth, before, after, now);
      if(bad) return bad;
    }
    return null;
  }
  function checkRead(auth, s, query, tree, now){
    const links = chain(s);
    const ok = links.some(l => '.read' in l.node && run(l.node['.read'], { auth, now, query, root: new RSnap(tree, []), data: new RSnap(tree, s.slice(0, l.depth)), newData: new RSnap(tree, s.slice(0, l.depth)) }, l.vars));
    return ok ? null : 'no .read rule allows ' + path(s);
  }
  return { checkWrite, checkRead };
}
