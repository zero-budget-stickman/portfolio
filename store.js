/* Saving for the portfolio. Visitors read data.json. The owner signs in with a GitHub
   token (kept only in that browser) and edits are committed to the two repositories. */
(function(){
  const OWNER = 'zero-budget-stickman';
  const SITE = { repo:'portfolio', path:'data.json' };           // public
  const DRAFTS = { repo:'portfolio-drafts', path:'texts.json' }; // private working copies
  const KEY = 'portfolio-token';
  const token = () => { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } };
  const url = f => 'https://api.github.com/repos/' + OWNER + '/' + f.repo + '/contents/' + f.path;
  const head = () => ({ Authorization:'Bearer ' + token(), Accept:'application/vnd.github+json' });
  const enc = s => { const b = new TextEncoder().encode(s); let o = ''; b.forEach(c => o += String.fromCharCode(c)); return btoa(o); };
  const dec = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));

  async function read(f){
    const r = await fetch(url(f), { headers:head(), cache:'no-store' });
    if (!r.ok) throw Object.assign(new Error('GitHub said ' + r.status + ' for ' + f.repo), { status:r.status });
    const j = await r.json();
    let body;
    if (j.content) body = dec(j.content);
    else {                                   // GitHub leaves the content out above 1 MB
      const big = await fetch(url(f), { headers:Object.assign(head(), { Accept:'application/vnd.github.raw+json' }), cache:'no-store' });
      if (!big.ok) throw new Error('GitHub said ' + big.status + ' for ' + f.repo);
      body = await big.text();
    }
    return { sha:j.sha, data:JSON.parse(body) };
  }

  let badge, pending = 0;
  function status(t){
    if (!badge) {
      badge = document.createElement('div'); badge.setAttribute('role', 'status');
      badge.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:99;font:600 13px Archivo,system-ui;background:var(--card);color:var(--ink);border:1px solid var(--rule);padding:6px 10px';
      document.body.appendChild(badge);
    }
    badge.textContent = t; badge.hidden = !t;
  }
  addEventListener('beforeunload', e => { if (pending) { e.preventDefault(); e.returnValue = ''; } });

  /* one queue per file: changes made close together go up as a single commit */
  function queue(f){
    let ops = [], waiting = [], timer = null, chain = Promise.resolve();
    async function flush(){
      const batch = ops, done = waiting; ops = []; waiting = []; timer = null;
      try {
        for (let tries = 0; ; tries++) {
          const cur = await read(f);
          batch.forEach(op => op(cur.data));
          const r = await fetch(url(f), { method:'PUT', headers:head(), body:JSON.stringify({
            message:'Edit from the site', sha:cur.sha, content:enc(JSON.stringify(cur.data, null, 1)) }) });
          if (r.ok) break;
          if (r.status !== 409 || tries > 3) throw new Error('GitHub said ' + r.status);
        }
        done.forEach(d => d.ok());
      } catch (e) {
        ops = batch.concat(ops);             // keep the change for the next save
        status('Not saved: ' + e.message + '. Make another edit to retry.');
        done.forEach(d => d.no(e));
        pending -= done.length; return;
      }
      pending -= done.length;
      if (!pending) { status('Saved. The public page updates in a minute or two.'); setTimeout(() => { if (!pending) status(''); }, 4000); }
    }
    return op => new Promise((ok, no) => {
      ops.push(op); waiting.push({ ok, no }); pending++; status('Saving…');
      clearTimeout(timer); timer = setTimeout(() => { chain = chain.then(flush); }, 1500);
    });
  }

  /* pictures are separate files in the private repository */
  const imgFile = n => ({ repo:DRAFTS.repo, path:'img/' + n });
  async function putImage(name, b64){
    pending++; status('Uploading image…');
    try {
      for (let tries = 0; ; tries++) {
        const r = await fetch(url(imgFile(name)), { method:'PUT', headers:head(), body:JSON.stringify({ message:'Add a picture', content:b64 }) });
        if (r.ok) break;
        if (r.status !== 409 || tries > 3) throw new Error('GitHub said ' + r.status);
        await new Promise(ok => setTimeout(ok, 1000));
      }
      status('');
    } catch (e) { status('Image not saved: ' + e.message); throw e; }
    finally { pending--; }
  }
  async function getImage(name){
    const r = await fetch(url(imgFile(name)), { headers:Object.assign(head(), { Accept:'application/vnd.github.raw+json' }) });
    if (!r.ok) throw new Error('GitHub said ' + r.status);
    return URL.createObjectURL(await r.blob());
  }

  /* copy a picture into the public repository (or take it out again) */
  const pubFile = n => ({ repo:SITE.repo, path:'pubimg/' + n });
  async function publishImage(name){
    pending++; status('Sharing image…');
    try {
      const src = await fetch(url(imgFile(name)), { headers:head(), cache:'no-store' });
      if (!src.ok) throw new Error('GitHub said ' + src.status);
      let b64 = (await src.json()).content;
      if (!b64) {
        const blob = await (await fetch(url(imgFile(name)), { headers:Object.assign(head(), { Accept:'application/vnd.github.raw+json' }) })).blob();
        b64 = await new Promise(ok => { const f = new FileReader(); f.onload = () => ok(f.result.split(',')[1]); f.readAsDataURL(blob); });
      }
      for (let tries = 0; ; tries++) {
        const r = await fetch(url(pubFile(name)), { method:'PUT', headers:head(), body:JSON.stringify({ message:'Share a picture', content:b64.replace(/\s/g, '') }) });
        if (r.ok || r.status === 422) break;           // 422: already there
        if (r.status !== 409 || tries > 3) throw new Error('GitHub said ' + r.status);
        await new Promise(ok => setTimeout(ok, 1000));
      }
      status('');
    } catch (e) { status('Image not shared: ' + e.message); throw e; }
    finally { pending--; }
  }
  // which of these pictures have not reached the public repository
  async function missingImages(names){
    if (!names.length) return [];
    const r = await fetch(url({ repo:SITE.repo, path:'pubimg' }), { headers:head(), cache:'no-store' });
    if (r.status === 404) return names.slice();
    if (!r.ok) throw new Error('GitHub said ' + r.status);
    const have = (await r.json()).map(x => x.name);
    return names.filter(n => have.indexOf(n) < 0);
  }
  async function unpublishImage(name){
    const r = await fetch(url(pubFile(name)), { headers:head(), cache:'no-store' });
    if (!r.ok) return;
    const sha = (await r.json()).sha;
    await fetch(url(pubFile(name)), { method:'DELETE', headers:head(), body:JSON.stringify({ message:'Stop sharing a picture', sha }) });
  }

  function makeStore(pub, drafts){
    const save = { site:queue(SITE), drafts:queue(DRAFTS) };
    const bag = name => name === 'texts' ? drafts : pub;
    const q = name => name === 'texts' ? save.drafts : save.site;
    const snap = v => ({ exists:v !== undefined, data:() => JSON.parse(JSON.stringify(v)) });
    return {
      putImage, getImage, publishImage, unpublishImage, missingImages,
      collection: name => ({ get: async () => {
        if (name === 'texts' && !drafts) throw new Error('private');
        return { docs:Object.values(bag(name)[name] || {}).map(snap) };
      } }),
      doc: path => {
        const [name, id] = path.split('/');
        const change = fn => {
          const copyFn = d => { d[name] = d[name] || {}; fn(d[name]); };
          copyFn(bag(name));
          return q(name)(copyFn);
        };
        return {
          get: async () => snap((bag(name)[name] || {})[id]),
          set: v => { const c = JSON.stringify(v); return change(o => { o[id] = JSON.parse(c); }); },
          delete: () => change(o => { delete o[id]; })
        };
      }
    };
  }

  function signIn(){
    const d = document.createElement('dialog');
    d.style.cssText = 'max-width:420px;background:var(--card);color:var(--ink);border:1px solid var(--rule);padding:20px';
    d.innerHTML = '<form method="dialog"><p>Owner sign-in. Paste your GitHub token. It stays in this browser.</p>' +
      '<input type="password" aria-label="GitHub token" autocomplete="off" style="width:100%;padding:8px">' +
      '<p><button value="ok">Sign in</button> <button value="out">Sign out</button> <button value="">Cancel</button></p></form>';
    document.body.appendChild(d);
    d.addEventListener('close', () => {
      const v = d.querySelector('input').value.trim();
      history.replaceState(null, '', location.pathname);
      try {
        if (d.returnValue === 'ok' && v) localStorage.setItem(KEY, v);
        if (d.returnValue === 'out') localStorage.removeItem(KEY);
      } catch (e) { alert('This browser is blocking storage, so sign-in cannot be kept.'); }
      if (d.returnValue) location.reload(); else d.remove();
    });
    d.showModal();
  }
  const check = () => { if (location.hash === '#signin') signIn(); };
  addEventListener('hashchange', check); addEventListener('DOMContentLoaded', check);

  window.siteStore = { open: async function(){
    if (token()) {
      try {
        const [pub, drafts] = await Promise.all([read(SITE), read(DRAFTS)]);
        return makeStore(pub.data, drafts.data);
      } catch (e) {
        status('Sign-in did not work (' + e.message + '). Add #signin to the address to try again.');
      }
    }
    const r = await fetch('data.json', { cache:'no-store' });
    return r.ok ? makeStore(await r.json(), null) : null;
  } };
})();
