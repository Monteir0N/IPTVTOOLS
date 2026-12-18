/* match.js - which guide channel belongs to which playlist channel, over several guide files. Pure.
   Order: override / tvg-id, then id ignoring punctuation (same country), then cleaned name, then tvg-name.
   For names the same country wins; another country is used only when there is nothing else. */
var Match = (function () {
  'use strict';
  var K = typeof require === 'function' ? require('./keys.js') : typeof Keys !== 'undefined' ? Keys : { norm: norm };
  var NOT_LATIN = /[^\u0000-\u024F\u2000-\u2BFF]/;

  // Countries sharing a language: tried in this order before any other country.
  var NEAR = { de: 'at ch', at: 'de ch', ch: 'de at fr it', fr: 'be ch ca', be: 'fr nl', nl: 'be', pt: 'br', br: 'pt',
    es: 'mx ar co cl pe', mx: 'ar co cl pe es', ar: 'mx co cl pe es', us: 'ca uk', ca: 'us uk fr', uk: 'ie us', ie: 'uk' };

  function cc(x) { x = String(x || '').toLowerCase(); return x === 'gb' ? 'uk' : x; }
  // "@HD" style quality marks can sit before or after the country: name@HD.pt, name.pt@HD
  function plain(id) { return String(id || '').toLowerCase().replace(/@[a-z0-9]+/, ''); }
  function idCountry(id) { var m = /\.([a-z]{2})\d?$/.exec(plain(id)); return m ? cc(m[1]) : ''; }
  function looseId(id) {
    var m = /^(.*?)\.([a-z]{2})\d?$/.exec(plain(id));
    if (!m) return '';
    var k = m[1].replace(/[^a-z0-9]/g, '').replace(/(fhd|uhd|hd|sd)$/, '');
    return k ? k + '|' + cc(m[2]) : '';
  }
  // Country code written before the name: "PT: x", "PT | x", "PT - x", "|PT| x", "[PT] x", "(PT) x", and "PT x"
  // for codes that are not also common words.
  var PREFIX = /^\s*(?:\|\s*([A-Z]{2})\s*\||\[([A-Z]{2})\]|\(([A-Z]{2})\)|([A-Z]{2})\s*[:|\-]|(PT|ES|FR|UK|DE|BR|NL|BE|PL|RO|TR|MX|CH|GR|HU|CZ|BG|RS|HR|DK|SE|FI)(?=\s))\s*[:|\-]?\s*/;
  function namePrefix(s) {
    var m = PREFIX.exec(s || '');
    return m ? { code: cc(m[1] || m[2] || m[3] || m[4] || m[5]), rest: s.slice(m[0].length) } : null;
  }
  // The code before the name, else at the start of the group, else the tvg-id suffix.
  function channelCountry(c) {
    var p = namePrefix(c.name);
    if (p) return p.code;
    var m = /^\s*([A-Z]{2})\s*(?:-|\||:)/.exec(c.group);
    return m ? cc(m[1]) : idCountry(c.id);
  }
  // norm() keeps only a-z and 0-9, so a Cyrillic or Arabic name can shrink to "1". Never match on that.
  function nameKey(s) {
    var k = K.norm(s);
    return k && !(NOT_LATIN.test(s) && !/[a-z]{2}/.test(k)) ? k : '';
  }
  // The player's key first, then the key without a leading country code the player does not remove.
  function nameKeys(s) {
    if (!s) return [];
    var p = namePrefix(s), a = nameKey(s), b = p ? nameKey(p.rest) : '';
    return [a, b === a ? '' : b].filter(Boolean);
  }

  // What the parser must keep from each guide file.
  function want(list) {
    var ids = new Set(), names = new Set(), loose = new Set();
    list.channels.forEach(function (c) {
      if (c.id) { ids.add(c.id.toLowerCase()); if (looseId(c.id)) loose.add(looseId(c.id)); }
      [c.name, c.tvgName].forEach(function (s) { nameKeys(s).forEach(function (k) { names.add(k); }); });
    });
    return { ids: Array.from(ids), names: Array.from(names), loose: Array.from(loose) };
  }

  function createBuilder(list) {
    var byId = new Map(), byLoose = new Map(), byName = new Map(), prog = new Map();
    function push(m, k, id) { if (!k) return; var l = m.get(k); if (!l) m.set(k, l = []); if (l.indexOf(id) < 0) l.push(id); }

    // parsed = result of parseXmltv for one file. Add files in order of preference: the first one with an id wins.
    function add(parsed) {
      var fresh = new Set();
      parsed.prog.forEach(function (p) { if (!prog.has(p[0])) { prog.set(p[0], p[1]); fresh.add(p[0]); } });
      fresh.forEach(function (id) {
        byId.set(id.toLowerCase(), id);
        push(byLoose, looseId(id), id);
        push(byName, nameKey(id), id);
      });
      parsed.names.forEach(function (n) { if (fresh.has(n[1])) push(byName, nameKey(n[0]), n[1]); });
    }

    function find(c) {
      var country = channelCountry(c), id = c.id && byId.get(c.id.toLowerCase());
      if (id) return [id, 'id'];
      var l = c.id && byLoose.get(looseId(c.id));
      if (l) return [l[0], 'loose-id'];
      var lists = [c.name, c.tvgName].map(function (s) {
        return nameKeys(s).reduce(function (all, k) { return all.concat(byName.get(k) || []); }, []);
      });
      for (var i = 0; i < 2; i++) {
        var same = lists[i].filter(function (x) { return !country || idCountry(x) === country; });
        if (same.length) return [same[0], 'name'];
      }
      var all = lists[0].concat(lists[1]), near = (NEAR[country] || '').split(' ');
      for (var j = 0; j < near.length; j++) {
        var hit = near[j] && all.find(function (x) { return idCountry(x) === near[j]; });
        if (hit) return [hit, 'other-country'];
      }
      var any = all[0];
      return any ? [any, 'other-country'] : null;
    }

    function result() {
      var assign = [], used = new Set(), stats = { total: list.channels.length, id: 0, 'loose-id': 0, name: 0, 'other-country': 0, none: 0 };
      list.channels.forEach(function (c) {
        var hit = find(c);
        if (!hit) { stats.none++; return; }
        stats[hit[1]]++;
        used.add(hit[0]);
        assign.push([c.group, c.name, c.id, hit[0], hit[1]]);
      });
      return {
        format: 'iptv-guide', v: 1, assign: assign, stats: stats,
        prog: Array.from(used, function (id) { return [id, prog.get(id)]; })
      };
    }
    return { add: add, result: result };
  }

  // Sets c.epgId (or null) on playlist channels from a finished guide. Returns how many have one.
  function assignTo(channels, guide) {
    var m = new Map(), n = 0;
    guide.assign.forEach(function (a) { m.set(JSON.stringify([a[0], a[1], a[2]]), a[3]); });
    channels.forEach(function (c) {
      c.epgId = m.get(JSON.stringify([c.group, c.name, c.guideId || c.tvgId || ''])) || null;
      if (c.epgId) n++;
    });
    return n;
  }

  // Channels with no tvg-id and no override whose guide entry was found by name in the SAME country.
  // -> [[channel, guide id]]. Nothing is changed.
  function fillable(channels, guide) {
    var m = new Map(), seen = new Set(), out = [];
    guide.assign.forEach(function (a) { if (a[4] === 'name' && !a[2]) m.set(JSON.stringify([a[0], a[1]]), a[3]); });
    channels.forEach(function (c) {
      var k = JSON.stringify([c.group, c.name]), id = m.get(k), cn = channelCountry({ name: c.name, group: c.group, id: '' });
      if (c.tvgId || c.guideId || !id || seen.has(k) || !cn || idCountry(id) !== cn) return;
      seen.add(k);
      out.push([c, id]);
    });
    return out;
  }

  return { fillable: fillable, want: want, createBuilder: createBuilder, assignTo: assignTo, looseId: looseId, idCountry: idCountry, channelCountry: channelCountry, nameKey: nameKey, nameKeys: nameKeys };
})();
if (typeof module !== 'undefined') module.exports = Match;
