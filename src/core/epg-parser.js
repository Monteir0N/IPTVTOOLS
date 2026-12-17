/* XMLTV parser. Self-contained on purpose (no outside references): its source text is
   copied into a Web Worker so parsing never blocks the page; the same function is the
   main-thread fallback if a worker cannot be created (slow=true makes it yield to the UI).
   `want` = { ids: [lowercase tvg-ids], names: [normalized channel names] } of the playlist:
   only programmes of channels that match are kept, so the result stays small. */
async function parseXmltv(buf, lo, hi, want, slow) {
  const tick = () => new Promise(r => setTimeout(r, 0));
  /* Channel-name key used to match playlist channels to guide channels (must be identical in both copies):
     lower-case; keep "(2)"-style numbers; drop other (...) and [...] tags; drop a leading country tag such as
     "PT:", "PT |", "UK - "; drop quality words (hd, fhd, uhd, sd, 4k, hevc, 720p...); keep only letters and digits. */
  const norm = s => (s || '').toLowerCase().replace(/\((\d+)\)/g, ' $1 ').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/^\s*(?:pt|es|fr|uk|gb|us|de|it|br|nl|be|ch|at|pl|ro|tr|ru|ar|mx|ca|au|in|pk|ae|sa|eg|ma|dz|tn|ie|se|no|dk|fi|gr|cz|sk|hu|bg|rs|hr|si|ua|il|ir|iq|jp|kr|cn|hk|tw|th|vn|id|my|ph|sg|za|ng|ke|ao|mz|cv|pe|cl|co|ve|uy|py|bo|ec|cu|do|pr|latam|ww)\s*(?::|\||-|\u2013)\s*/, '').replace(/\b(hd|fhd|uhd|sd|4k|hevc|\d{3,4}p)\b/g, '').replace(/[^a-z0-9]/g, '');
  const loose = id => { const m = /^(.*?)\.([a-z]{2})\d?$/.exec(String(id).toLowerCase().replace(/@[a-z0-9]+/, '')); if (!m) return ''; const k = m[1].replace(/[^a-z0-9]/g, '').replace(/(fhd|uhd|hd|sd)$/, ''); return k ? k + '|' + (m[2] === 'gb' ? 'uk' : m[2]) : ''; }; // +tools
  let u8 = new Uint8Array(buf);
  if (u8[0] === 0x1f && u8[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') throw new Error('gzip EPG not supported here, use an uncompressed .xml');
    u8 = new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  }
  if (slow) await tick();
  let td;
  try {
    const m = /encoding\s*=\s*["']([\w-]+)/i.exec(new TextDecoder('latin1').decode(u8.subarray(0, 200)));
    td = new TextDecoder(m ? m[1] : 'utf-8');
  } catch (e) { td = new TextDecoder(); }
  const text = td.decode(u8);
  u8 = null;
  if (slow) await tick();
  if (text.indexOf('<programme') < 0 && text.indexOf('<channel') < 0) throw new Error('EPG is not valid XMLTV');

  const xt = s => { // 20261212020000 +0000
    const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*([+-]\d{4}|Z)?/.exec(s || '');
    if (!m) return 0;
    let t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    const tz = m[7];
    if (tz && tz !== 'Z') t -= (tz[0] === '-' ? -1 : 1) * (+tz.slice(1, 3) * 60 + +tz.slice(3, 5)) * 60000;
    return t;
  };
  const dec = s => {
    const c = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(s);
    if (c) return c[1];
    return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => {
      e = e.toLowerCase();
      if (e === 'amp') return '&'; if (e === 'lt') return '<'; if (e === 'gt') return '>';
      if (e === 'quot') return '"'; if (e === 'apos') return "'";
      const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(n); } catch (x) { return ''; }
    });
  };
  const attrs = s => {
    const a = {};
    for (const m of s.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) a[m[1]] = m[2] !== undefined ? m[2] : m[3];
    return a;
  };
  const titleRe = /<title\b[^>]*>([\s\S]*?)<\/title>/;
  const descRe = /<desc\b[^>]*>([\s\S]*?)<\/desc>/;
  const dnRe = /<display-name\b[^>]*>([\s\S]*?)<\/display-name>/g;

  const wantIds = new Set((want && want.ids) || []);
  const wantNames = new Set((want && want.names) || []);
  const wantLoose = new Set((want && want.loose) || []); // +tools
  const all = want && want.all ? [] : null; // +tools: every channel of the file, for suggestions
  const keep = new Set(), ids = [], names = [], prog = new Map();
  let n = 0;

  for (const m of text.matchAll(/<channel\b([^>]*)>([\s\S]*?)<\/channel>/g)) {
    if (slow && (++n % 200) === 0) await tick();
    const id = attrs(m[1]).id; if (!id) continue;
    let k = wantIds.has(id.toLowerCase()) || wantNames.has(norm(id));
    if (wantLoose.has(loose(id))) k = true; // +tools
    const list = [];
    for (const d of m[2].matchAll(dnRe)) {
      const nm = dec(d[1]); list.push(nm);
      if (wantNames.has(norm(nm))) k = true;
    }
    if (all) all.push([id, list[0] || '']); // +tools
    if (!k) continue;
    keep.add(id); ids.push(id);
    for (const nm of list) names.push([nm, id]);
  }

  n = 0;
  for (const m of text.matchAll(/<programme\b([^>]*)>([\s\S]*?)<\/programme>/g)) {
    if (slow && (++n % 500) === 0) await tick();
    const a = attrs(m[1]);
    if (!a.channel || !keep.has(a.channel)) continue;
    const s = xt(a.start), e = xt(a.stop);
    if (!s || !e || e < lo || s > hi) continue;
    let l = prog.get(a.channel); if (!l) prog.set(a.channel, l = []);
    const t = titleRe.exec(m[2]), d = descRe.exec(m[2]);
    l.push([s, e, t ? dec(t[1]) : '', d ? dec(d[1]).slice(0, 300) : '']);
  }
  for (const l of prog.values()) l.sort((x, y) => x[0] - y[0]);
  if (all) return { ids, names, prog: [...prog], all }; // +tools
  return { ids, names, prog: [...prog] };
}

/* Worker entry. Given {url} it downloads the guide itself (plain fetch, off the page thread);
   given {buf} it parses a buffer the page already has. Reports {netFail} when the download
   is not possible (CORS, network, HTTP error) so the page can try another route. */
function epgWorkerMain() {
  self.onmessage = async e => {
    const d = e.data;
    try {
      let buf = d.buf, tF = 0;
      if (d.url) {
        const t0 = performance.now();
        try {
          const res = await fetch(d.url, { credentials: 'omit' });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          buf = await res.arrayBuffer();
        } catch (err) { self.postMessage({ netFail: String((err && err.message) || err) }); return; }
        tF = performance.now() - t0;
      }
      const t1 = performance.now();
      const data = await parseXmltv(buf, d.lo, d.hi, d.want, false);
      self.postMessage({ data, tFetch: tF, tParse: performance.now() - t1, size: buf.byteLength });
    } catch (err) { self.postMessage({ err: String((err && err.message) || err) }); }
  };
}

if (typeof module !== 'undefined') module.exports = parseXmltv; // +tools
