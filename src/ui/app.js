/* app.js - the page: DOM, storage and downloads. All the logic is in ../core. */
(async () => {
  'use strict';
  const VERSION = '0.6.0'; // guide limited to ticked countries; fill missing tvg-ids
  const $ = s => document.querySelector(s);
  const host = window.mhub || null;
  const el = (tag, props, ...kids) => {
    const e = document.createElement(tag);
    Object.assign(e, props || {});
    for (const k of kids) if (k) e.append(k);
    return e;
  };

  // ---------- storage: everything in IndexedDB (rules and guide can exceed the host's per-value limit) ----------
  const mem = new Map();
  const db = await new Promise(res => {
    try {
      const r = indexedDB.open('iptv-tools', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result); r.onerror = () => res(null);
    } catch (e) { res(null); }
  });
  const tx = (mode, fn) => new Promise((res, rej) => {
    const t = db.transaction('kv', mode), r = fn(t.objectStore('kv'));
    t.oncomplete = () => res(r.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
  const store = {
    get: async k => db ? tx('readonly', s => s.get(k)) : mem.get(k),
    set: async (k, v) => { if (db) await tx('readwrite', s => s.put(v, k)); else mem.set(k, v); }
  };

  // ---------- log (host names only) ----------
  const logLines = ['version ' + VERSION + (host ? ' · mHub host' : ' · plain browser') + (db ? '' : ' · no IndexedDB: nothing will be kept')];
  const hostOf = u => { try { return new URL(u).host; } catch (e) { return '?'; } };
  const clean = s => String((s && s.message) || s).replace(/\bhttps?:\/\/\S+/g, u => hostOf(u));
  const log = s => { logLines.push(new Date().toTimeString().slice(0, 8) + ' ' + clean(s)); $('#log').textContent = logLines.join('\n'); };
  const status = s => { $('#status').textContent = s; };

  // ---------- state ----------
  let text = '', channels = [], pid = '', label = '';
  let rules = Rules.empty(), guide = null, record = null, suggester = null, countries = null, usLocals = false, busy = false;
  let shown = 100, lastFill = null;
  const openGroups = new Set();
  const kept = () => Rules.apply(channels, rules).channels;
  const hash = s => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };

  async function save() {
    await store.set('rules:' + pid, rules);
    renderTop();
  }
  function renderTop() {
    $('#version').textContent = 'v' + VERSION;
    $('#summary').textContent = channels.length ? label + ' · ' + kept().length + ' of ' + channels.length + ' channels kept' : '';
  }

  // ---------- opening ----------
  async function openText(body, id, name) {
    const doc = M3U.readM3U(body), chs = M3U.channels(doc);
    if (!chs.length) { status('No channels found in this file.'); return; }
    text = body; channels = chs; pid = hash(id); label = name; openGroups.clear(); shown = 100;
    rules = Rules.empty();
    try { const saved = await store.get('rules:' + pid); if (saved) rules = Rules.load(saved); }
    catch (e) { log('saved rules not readable: ' + e.message); }
    const prefs = (await store.get('prefs:' + pid)) || {};
    countries = prefs.countries || null; usLocals = !!prefs.usLocals;
    record = (await store.get('guide:' + pid)) || null;
    lastFill = (await store.get('fill:' + pid)) || null;
    guide = record && record.guide;
    const cat = await store.get('catalog:' + pid);
    suggester = cat ? Suggest.create(cat) : null;
    const broken = chs.filter(c => c.broken).length;
    log('opened ' + name + ': ' + chs.length + ' channels, ' + broken + ' cut in two');
    status(chs.length + ' channels' + (broken ? ', ' + broken + ' broken entries (export can repair them)' : ''));
    renderTop(); tab('groups');
    if (guide && Refresh.isDue(record, Refresh.signature(guideList(), prefsFor()), Date.now())) refresh(false);
  }

  async function openUrl(url) {
    status('Loading from ' + hostOf(url) + '…');
    try {
      const res = await (host ? host.fetch(url) : fetch(url));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      await openText(await res.text(), url, hostOf(url));
      const recent = ((await store.get('recent')) || []).filter(r => r.url !== url);
      recent.unshift({ url: url, name: hostOf(url) });
      await store.set('recent', recent.slice(0, 8));
      renderRecent();
    } catch (e) {
      log('open failed (' + hostOf(url) + '): ' + clean(e));
      status('Could not load it: ' + clean(e) + (host ? '' : '. A plain browser may block this address; choose a file instead.'));
    }
  }

  async function renderRecent() {
    const list = (await store.get('recent')) || [];
    $('#recent').replaceChildren(...list.map((r, i) => el('li', { className: 'line' },
      el('span', { className: 'grow', textContent: r.name }),
      el('button', { textContent: 'Open', onclick: () => openUrl(r.url) }),
      el('button', { textContent: 'Forget', onclick: async () => { list.splice(i, 1); await store.set('recent', list); renderRecent(); } }))));
  }

  // ---------- groups ----------
  function shownGroups() {
    const q = $('#gsearch').value.trim().toLowerCase();
    return Rules.groups(channels, $('#gsort').value).filter(g => !q || g.name.toLowerCase().includes(q));
  }
  function renderGroups() {
    const byGroup = new Map();
    for (const c of channels) { let l = byGroup.get(c.group); if (!l) byGroup.set(c.group, l = []); l.push(c); }
    const off = new Set(rules.excludeChannels.map(a => JSON.stringify(a)));
    $('#groups').replaceChildren(...shownGroups().map(g => {
      const keep = !rules.excludeGroups.includes(g.name), list = byGroup.get(g.name);
      const out = list.filter(c => off.has(JSON.stringify([c.group, c.name]))).length;
      const li = el('li', null, el('div', { className: 'line' },
        el('input', { type: 'checkbox', checked: keep, ariaLabel: 'Keep ' + g.name, onchange: async e => { Rules.setGroup(rules, g.name, e.target.checked); await save(); renderGroups(); } }),
        el('span', { className: 'grow', textContent: (g.name || '(no group)') + ' · ' + g.count + (keep && out ? ' (' + out + ' left out)' : '') }),
        el('button', { textContent: openGroups.has(g.name) ? 'Hide' : 'Channels', onclick: () => { if (!openGroups.delete(g.name)) openGroups.add(g.name); renderGroups(); } })));
      if (openGroups.has(g.name)) {
        li.append(el('ul', null, ...list.map(c => el('li', { className: 'line' },
          el('input', { type: 'checkbox', disabled: !keep, checked: keep && !off.has(JSON.stringify([c.group, c.name])), ariaLabel: 'Keep ' + c.name,
            onchange: async e => { Rules.setChannel(rules, c, e.target.checked); await save(); renderGroups(); } }),
          el('span', { className: 'grow', textContent: c.name })))));
      }
      return li;
    }));
  }

  // ---------- guide ids ----------
  function assignments() {
    const m = new Map();
    if (guide) for (const a of guide.assign) m.set(JSON.stringify([a[0], a[1], a[2]]), a);
    return c => m.get(JSON.stringify([c.group, c.name, c.guideId || c.tvgId || '']));
  }
  function renderFix() {
    const filter = $('#ffilter').value, q = $('#fsearch').value.trim().toLowerCase(), of = assignments();
    const seen = new Set();
    const list = kept().filter(c => {
      const k = JSON.stringify([c.group, c.name]);
      if (seen.has(k)) return false;
      seen.add(k);
      if (q && !(c.name + ' ' + c.group).toLowerCase().includes(q)) return false;
      const a = of(c);
      if (filter === 'noid') return !c.tvgId && !c.guideId;
      if (filter === 'noguide') return !a;
      if (filter === 'other') return !!a && a[4] === 'other-country';
      if (filter === 'edited') return !!c.guideId;
      return true;
    });
    $('#fcount').textContent = list.length + ' channels' + (guide ? '' : ' · download the guide (Guide tab) to see matches and suggestions');
    $('#fmore').hidden = list.length <= shown;
    const fill = guide ? Match.fillable(kept(), guide).length : 0;
    $('#ffill').disabled = !fill;
    $('#ffill').textContent = 'Fill missing tvg-ids' + (guide ? ' (' + fill + ')' : '');
    $('#fundo').hidden = !(lastFill && lastFill.length);
    $('#fix').replaceChildren(...list.slice(0, shown).map(c => fixRow(c, of(c))));
  }
  function fixRow(c, a) {
    const input = el('input', { value: c.guideId, placeholder: c.tvgId || 'guide id', ariaLabel: 'Guide id for ' + c.name, className: 'grow' });
    const picks = el('div', { className: 'bar' });
    const set = async id => {
      Rules.setGuideId(rules, c, id.trim()); c.guideId = id.trim(); await save();
      status(id.trim() ? 'Saved. Download the guide again to see its programmes.' : 'Removed.');
      renderFix();
    };
    const offer = list => picks.replaceChildren(...(list.length ? list.map(s => el('button', { textContent: s.id + (s.name ? ' · ' + s.name : ''), onclick: () => set(s.id) }))
      : [el('small', { textContent: 'nothing similar' })]));
    input.onchange = () => set(input.value);
    input.oninput = () => { if (suggester && input.value.trim().length > 2) offer(suggester.search(input.value)); };
    return el('li', null,
      el('div', null, c.name, el('small', { textContent: c.group + ' · tvg-id: ' + (c.tvgId || 'none') + ' · guide: ' + (a ? a[3] + (a[4] === 'other-country' ? ' (another country)' : '') : 'none') })),
      el('div', { className: 'line' }, input,
        el('button', { textContent: 'Suggest', disabled: !suggester, onclick: () => offer(suggester.forChannel(c)) })),
      picks);
  }

  // ---------- guide ----------
  const prefsFor = () => ({ countries: countries || defaults().countries, usLocals: usLocals });
  const channelList = () => Rules.channelList(kept());
  const guideList = () => Refresh.limitToCountries(channelList(), prefsFor().countries);
  function countryCounts() {
    const m = new Map();
    for (const c of channelList().channels) { const k = Match.channelCountry(c); if (k) m.set(k, (m.get(k) || 0) + 1); }
    return Array.from(m).sort((a, b) => b[1] - a[1]);
  }
  function defaults() { return { countries: countryCounts().filter(e => e[1] >= 20).map(e => e[0]) }; }
  function renderGuide() {
    const chosen = prefsFor().countries;
    const age = record && record.at ? Math.round((Date.now() - record.at) / 36e5) : null;
    $('#ginfo').textContent = guide ? 'Guide saved ' + age + ' h ago: ' + guide.assign.length + ' channels matched, ' + guide.stats['other-country'] + ' from another country.' : 'No guide yet.';
    $('#countries').replaceChildren(...countryCounts().map(e => el('label', { className: 'row' },
      el('input', { type: 'checkbox', value: e[0], checked: chosen.includes(e[0]), onchange: async x => {
        const set = new Set(prefsFor().countries);
        if (x.target.checked) set.add(e[0]); else set.delete(e[0]);
        countries = Array.from(set);
        await store.set('prefs:' + pid, { countries: countries, usLocals: usLocals });
      } }),
      el('span', { textContent: e[0].toUpperCase() + ' (' + e[1] + ')' }))));
    $('#uslocals').checked = usLocals;
    $('#refresh').disabled = busy || !channels.length;
  }

  function runWorker(msg) {
    return new Promise((resolve, reject) => {
      let w;
      try {
        const src = 'const parseXmltv=' + parseXmltv.toString() + ';(' + epgWorkerMain.toString() + ')();';
        w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      } catch (e) { resolve({ noWorker: true }); return; }
      w.onmessage = m => { w.terminate(); m.data.err ? reject(new Error(m.data.err)) : resolve(m.data); };
      w.onerror = () => { w.terminate(); resolve({ noWorker: true }); };
      w.postMessage(msg);
    });
  }
  // Same three routes as the player: direct in a worker, through the host's stream proxy, through mhub.fetch.
  async function loadFile(url, lo, hi, want) {
    const base = { lo: lo, hi: hi, want: want }, name = url.split('/').pop();
    let r = await runWorker(Object.assign({ url: url }, base));
    if (r.data) { log(name + ': direct'); return r.data; }
    if (host && host.openStream && !r.noWorker) {
      let s = null;
      try {
        s = await host.openStream({ url: url, cors: true });
        r = await runWorker(Object.assign({ url: s.url }, base));
        if (r.data) { log(name + ': host proxy'); return r.data; }
      } catch (e) { log(name + ': proxy failed: ' + clean(e)); }
      finally { if (s && host.closeStream) host.closeStream(s.url); }
    }
    const res = await (host ? host.fetch(url) : fetch(url));
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const buf = await res.arrayBuffer();
    const w = await runWorker(Object.assign({ buf: buf.slice(0) }, base));
    log(name + ': ' + (host ? 'mhub.fetch' : 'fetch'));
    return w.data || parseXmltv(buf, lo, hi, want, true);
  }
  async function loadIndex(url) {
    const res = await (host ? host.fetch(url) : fetch(url));
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.text();
  }

  async function refresh(force) {
    if (busy || !channels.length) return;
    busy = true; $('#refresh').disabled = true;
    const mine = pid;
    status('Downloading the guide…');
    try {
      const r = await Refresh.run(Object.assign({
        list: guideList(), playlistId: mine, store: store, loadIndex: loadIndex, loadFile: loadFile, force: force,
        onProgress: (i, n, f) => status('Guide file ' + (i + 1) + ' of ' + n + ': ' + f)
      }, prefsFor()));
      r.errors.forEach(e => log('guide: ' + e));
      if (mine === pid) {
        guide = r.guide; record = await store.get('guide:' + pid);
        const cat = await store.get('catalog:' + pid);
        suggester = cat ? Suggest.create(cat) : null;
        status({ fresh: 'The guide is up to date.', updated: 'Guide updated.', partial: 'Guide updated; some files failed (see Log).',
          kept: 'Download failed; the previous guide is kept (see Log).', failed: 'Could not get the guide (see Log).' }[r.status]);
      }
    } catch (e) { log('guide: ' + clean(e)); status('Guide failed: ' + clean(e)); }
    busy = false;
    renderGuide();
    if ($('#t-fix').classList.contains('on')) renderFix();
  }

  // ---------- save / export ----------
  function download(name, body, type) {
    const a = el('a', { href: URL.createObjectURL(new Blob([body], { type: type })), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    status('Saved ' + name);
  }
  function renderSave() {
    const u = Rules.apply(channels, rules).unused;
    $('#rinfo').textContent = rules.excludeGroups.length + ' groups and ' + rules.excludeChannels.length + ' channels left out, ' + rules.guideIds.length + ' guide ids set.';
    $('#unused').replaceChildren(...u.excludeGroups.map(g => 'group ' + g).concat(u.excludeChannels.concat(u.guideIds).map(a => a[0] + ' / ' + a[1]))
      .slice(0, 50).map(s => el('li', { textContent: 'No longer in the playlist: ' + s })));
    for (const id of ['#expM3U', '#expRules', '#expList']) $(id).disabled = !channels.length;
  }

  // ---------- wiring ----------
  function tab(name) {
    for (const b of $('#tabs').children) b.classList.toggle('on', b.dataset.tab === name);
    for (const s of document.querySelectorAll('section')) s.classList.toggle('on', s.id === 't-' + name);
    if (name === 'groups') renderGroups();
    if (name === 'fix') renderFix();
    if (name === 'guide') renderGuide();
    if (name === 'save') renderSave();
  }
  $('#tabs').onclick = e => { if (e.target.dataset.tab) tab(e.target.dataset.tab); };
  $('#showUrl').onchange = e => { $('#url').type = e.target.checked ? 'text' : 'password'; };
  $('#openUrl').onclick = () => { const u = $('#url').value.trim(); if (u) openUrl(u); };
  $('#file').onchange = async e => { const f = e.target.files[0]; if (f) await openText(await f.text(), 'file:' + f.name, f.name); };
  $('#gsearch').oninput = renderGroups;
  $('#gsort').onchange = renderGroups;
  const bulk = async keep => { for (const g of shownGroups()) Rules.setGroup(rules, g.name, keep); await save(); renderGroups(); };
  $('#gall').onclick = () => bulk(true);
  $('#gnone').onclick = () => bulk(false);
  $('#ffilter').onchange = $('#fsearch').oninput = () => { shown = 100; renderFix(); };
  $('#ffill').onclick = async () => {
    const todo = guide ? Match.fillable(kept(), guide) : [];
    if (!todo.length) return;
    todo.forEach(p => { Rules.setGuideId(rules, p[0], p[1]); p[0].guideId = p[1]; });
    lastFill = todo.map(p => [p[0].group, p[0].name, p[1]]);
    await store.set('fill:' + pid, lastFill);
    await save();
    status(todo.length + ' tvg-ids filled (same-country matches only). Export the M3U to use them.');
    renderFix();
  };
  $('#fundo').onclick = async () => {
    const ids = new Map((lastFill || []).map(a => [JSON.stringify([a[0], a[1]]), a[2]]));
    let n = 0;
    rules.guideIds = rules.guideIds.filter(a => {
      if (ids.get(JSON.stringify([a[0], a[1]])) !== a[2]) return true;
      n++; return false;
    });
    channels.forEach(c => { if (ids.get(JSON.stringify([c.group, c.name])) === c.guideId) c.guideId = ''; });
    lastFill = null; await store.set('fill:' + pid, null);
    await save();
    status(n + ' filled ids removed.');
    renderFix();
  };
  $('#fmore').onclick = () => { shown += 100; renderFix(); };
  $('#uslocals').onchange = async e => { usLocals = e.target.checked; await store.set('prefs:' + pid, { countries: countries, usLocals: usLocals }); };
  const setCountries = async list => { countries = list; await store.set('prefs:' + pid, { countries: list, usLocals: usLocals }); renderGuide(); };
  $('#cnone').onclick = () => setCountries([]);
  $('#call').onclick = () => setCountries(countryCounts().map(e => e[0]));
  $('#refresh').onclick = () => refresh(true);
  $('#expM3U').onclick = () => download('playlist-edited.m3u', Rules.exportM3U(text, rules, { repair: $('#repair').checked }), 'audio/x-mpegurl');
  $('#expRules').onclick = () => download('rules.json', JSON.stringify(rules), 'application/json');
  $('#expList').onclick = () => download('channels.json', JSON.stringify(channelList()), 'application/json');
  $('#impRules').onchange = async e => {
    const f = e.target.files[0];
    if (!f || !channels.length) return;
    try { rules = Rules.load(await f.text()); await save(); renderSave(); status('Rules imported.'); }
    catch (x) { status('Not imported: ' + x.message); }
    e.target.value = '';
  };

  renderTop(); renderRecent(); tab('open'); log('ready');
})();
