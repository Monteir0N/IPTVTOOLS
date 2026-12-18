/* refresh.js - decides when to rebuild the guide, which epgshare01 files to read, and keeps the last good one.
   No DOM and no network of its own: the caller passes the storage and the loaders (io). Needs match.js. */
var Refresh = (function () {
  'use strict';
  var M = typeof require === 'function' ? require('./match.js') : Match;
  var BASE = 'https://epgshare01.online/epgshare01/';
  var DAY = 864e5, HOUR = 36e5, MIN_CHANNELS = 20;

  // File names in the site's directory listing.
  function parseIndex(html) {
    var out = [], re = /href="(epg_ripper_[A-Za-z0-9_.-]+\.xml\.gz)"/g, m;
    while ((m = re.exec(html))) if (out.indexOf(m[1]) < 0) out.push(m[1]);
    return out;
  }

  // One entry per country with enough channels, biggest first. US local stations only when asked (55 MB gzipped).
  function pickFiles(names, list, opts) {
    var count = new Map(), bein = false;
    list.channels.forEach(function (c) {
      var k = M.channelCountry(c);
      if (k) count.set(k, (count.get(k) || 0) + 1);
      if (!bein && /bein/i.test(c.name)) bein = true;
    });
    var files = [], missing = [], chosen = opts && opts.countries;
    function take(re) {
      var hit = names.filter(function (n) { return re.test(n) && files.indexOf(n) < 0; });
      Array.prototype.push.apply(files, hit);
      return hit.length;
    }
    Array.from(count).filter(function (e) { return chosen ? chosen.indexOf(e[0]) >= 0 : e[1] >= ((opts && opts.minChannels) || MIN_CHANNELS); })
      .sort(function (a, b) { return b[1] - a[1]; })
      .forEach(function (e) {
        if (!take(new RegExp('^epg_ripper_' + e[0].toUpperCase() + '\\d+\\.xml\\.gz$'))) missing.push(e[0]);
      });
    if (bein && (!chosen || chosen.indexOf('qa') >= 0)) take(/^epg_ripper_BEIN\d+\.xml\.gz$/);
    if (opts && opts.usLocals) take(/^epg_ripper_US_LOCALS\d+\.xml\.gz$/);
    return { files: files, missing: missing };
  }

  // Only channels of the chosen countries, plus channels with no country marked. Ticking a country limits the guide too.
  function limitToCountries(list, countries) {
    if (!countries) return list;
    return { format: list.format, v: list.v, channels: list.channels.filter(function (c) {
      var k = M.channelCountry(c);
      return !k || countries.indexOf(k) >= 0;
    }) };
  }

  function signature(list, opts) {
    var s = JSON.stringify([list.channels, !!(opts && opts.usLocals), (opts && opts.countries) || null]), h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return list.channels.length + ':' + h;
  }

  // Due when there is no guide, the channels changed or it is a day old; after a failure wait an hour.
  function isDue(rec, sig, now, force) {
    if (force || !rec) return true;
    if (rec.tried && now - rec.tried < HOUR) return false;
    return !rec.guide || rec.sig !== sig || now - rec.at >= DAY;
  }

  function safe(e) { // host names only, never whole addresses
    return String((e && e.message) || e).replace(/\bhttps?:\/\/([^\/\s?#]*@)?([^\/\s?#]+)\S*/g, '$2').slice(0, 120);
  }

  function upcoming(guide, lo) {
    return guide.prog.some(function (p) { return p[1].some(function (x) { return x[1] > lo; }); });
  }

  // Some files failed: keep what the previous guide knew for channels that are now missing or worse.
  function carryOver(next, prev, lo) {
    var key = function (a) { return JSON.stringify([a[0], a[1], a[2]]); };
    var have = new Map(next.assign.map(function (a, i) { return [key(a), i]; }));
    var prog = new Map(next.prog), old = new Map(prev.prog);
    prev.assign.forEach(function (a) {
      var i = have.get(key(a));
      if (i !== undefined && !(next.assign[i][4] === 'other-country' && a[4] !== 'other-country')) return;
      var rest = prog.get(a[3]) || (old.get(a[3]) || []).filter(function (x) { return x[1] > lo; });
      if (!rest.length) return;
      prog.set(a[3], rest);
      if (i === undefined) next.assign.push(a); else next.assign[i] = a;
    });
    var used = new Set(next.assign.map(function (a) { return a[3]; }));
    next.prog = Array.from(prog).filter(function (p) { return used.has(p[0]); });
  }

  /* o: { list, playlistId, store: {get, set}, loadIndex(url) -> html, loadFile(url, lo, hi, want) -> parseXmltv result,
          now?, force?, usLocals?, minChannels?, onProgress?(done, total, file) }
     -> { status: 'fresh' | 'updated' | 'partial' | 'kept' | 'failed', guide, errors: [text] } */
  async function run(o) {
    var now = o.now || Date.now(), lo = now - 6 * HOUR, hi = now + 3 * DAY, key = 'guide:' + o.playlistId;
    var rec = (await o.store.get(key)) || null, sig = signature(o.list, o), errors = [];
    var prev = rec && rec.guide;
    if (!isDue(rec, sig, now, o.force)) return { status: 'fresh', guide: prev || null, errors: errors };

    async function keep(status) {
      await o.store.set(key, { at: rec ? rec.at : 0, sig: rec ? rec.sig : '', names: rec ? rec.names : [], guide: prev || null, tried: now });
      return { status: prev ? status : 'failed', guide: prev || null, errors: errors };
    }

    var names = [];
    try { names = parseIndex(await o.loadIndex(BASE)); } catch (e) { errors.push('index: ' + safe(e)); }
    if (!names.length) names = (rec && rec.names) || [];
    var picked = pickFiles(names, o.list, o);
    if (!picked.files.length) { if (!errors.length) errors.push('no guide file for these channels'); return keep('kept'); }

    var builder = M.createBuilder(o.list), want = M.want(o.list), ok = 0, catalog = new Map();
    want.all = true;
    for (var i = 0; i < picked.files.length; i++) { // one at a time: the files are large once unpacked
      var f = picked.files[i];
      if (o.onProgress) o.onProgress(i, picked.files.length, f);
      try {
        var parsed = await o.loadFile(BASE + f, lo, hi, want);
        builder.add(parsed); ok++;
        (parsed.all || []).forEach(function (c) { if (!catalog.has(c[0])) catalog.set(c[0], c[1]); });
      }
      catch (e) { errors.push(f + ': ' + safe(e)); }
    }
    if (!ok) return keep('kept');

    var guide = builder.result();
    if (errors.length && prev) carryOver(guide, prev, lo);
    if (!guide.assign.length) { errors.push('the new guide is empty'); return keep('kept'); }
    if (prev && rec.sig === sig && guide.assign.length < prev.assign.length / 2 && upcoming(prev, now)) {
      errors.push('the new guide has less than half the channels of the old one');
      return keep('kept');
    }
    if (!errors.length) await o.store.set('catalog:' + o.playlistId, Array.from(catalog));
    await o.store.set(key, { at: now, sig: sig, names: names, guide: guide, tried: errors.length ? now : 0 });
    return { status: errors.length ? 'partial' : 'updated', guide: guide, errors: errors };
  }

  return { limitToCountries: limitToCountries, BASE: BASE, parseIndex: parseIndex, pickFiles: pickFiles, signature: signature, isDue: isDue, run: run };
})();
if (typeof module !== 'undefined') module.exports = Refresh;
