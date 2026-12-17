/* rules.js - edits applied on top of a live playlist. Pure (no DOM, no storage). Format: SPEC.md.
   Works on any channel object with {group, name, tvgId, tvgName}: the player's and M3U's. */
var Rules = (function () {
  'use strict';
  var M = typeof require === 'function' ? require('./m3u.js') : M3U;

  function key(group, name) { return JSON.stringify([group, name]); }

  function empty() { return { format: 'iptv-rules', v: 1, excludeGroups: [], excludeChannels: [], guideIds: [] }; }

  // Accepts an object or JSON text. Unknown fields are kept; wrong formats throw.
  function load(input) {
    var r = typeof input === 'string' ? JSON.parse(input) : JSON.parse(JSON.stringify(input));
    if (!r || r.format !== 'iptv-rules' || r.v !== 1) throw new Error('Not an iptv-rules v1 file');
    var e = empty();
    Object.keys(e).forEach(function (k) { if (r[k] === undefined) r[k] = e[k]; });
    var str = function (x) { return typeof x === 'string'; };
    var row = function (n) { return function (a) { return Array.isArray(a) && a.length === n && a.every(str); }; };
    if (!Array.isArray(r.excludeGroups) || !r.excludeGroups.every(str) ||
        !Array.isArray(r.excludeChannels) || !r.excludeChannels.every(row(2)) ||
        !Array.isArray(r.guideIds) || !r.guideIds.every(row(3))) throw new Error('Damaged iptv-rules file');
    return r;
  }

  function index(r) {
    var x = { groups: new Set(r.excludeGroups), channels: new Set(), ids: new Map() };
    r.excludeChannels.forEach(function (a) { x.channels.add(key(a[0], a[1])); });
    r.guideIds.forEach(function (a) { x.ids.set(key(a[0], a[1]), a[2]); });
    return x;
  }

  function excluded(x, c) { return x.groups.has(c.group) || x.channels.has(key(c.group, c.name)); }

  /* -> { channels, removed, unused }
     channels: the ones kept, in order, the same objects; c.guideId is set ('' = no override) and nothing else changes.
     unused: rules that matched no channel (renamed or gone at the provider). They are kept, only reported. */
  function apply(list, rules) {
    var x = index(rules), seenG = new Set(), seenC = new Set(), out = [];
    list.forEach(function (c) {
      var k = key(c.group, c.name);
      seenG.add(c.group); seenC.add(k);
      if (excluded(x, c)) return;
      c.guideId = x.ids.get(k) || '';
      out.push(c);
    });
    return {
      channels: out,
      removed: list.length - out.length,
      unused: {
        excludeGroups: rules.excludeGroups.filter(function (g) { return !seenG.has(g); }),
        excludeChannels: rules.excludeChannels.filter(function (a) { return !seenC.has(key(a[0], a[1])); }),
        guideIds: rules.guideIds.filter(function (a) { return !seenC.has(key(a[0], a[1])); })
      }
    };
  }

  function setGroup(r, group, keep) {
    r.excludeGroups = r.excludeGroups.filter(function (g) { return g !== group; });
    if (!keep) r.excludeGroups.push(group);
  }
  function setChannel(r, c, keep) {
    r.excludeChannels = r.excludeChannels.filter(function (a) { return a[0] !== c.group || a[1] !== c.name; });
    if (!keep) r.excludeChannels.push([c.group, c.name]);
  }
  function setGuideId(r, c, id) {
    r.guideIds = r.guideIds.filter(function (a) { return a[0] !== c.group || a[1] !== c.name; });
    if (id) r.guideIds.push([c.group, c.name, String(id)]);
  }

  function groups(list, sort) {
    var m = new Map();
    list.forEach(function (c) { m.set(c.group, (m.get(c.group) || 0) + 1); });
    var out = Array.from(m, function (e) { return { name: e[0], count: e[1] }; });
    var byName = function (a, b) { return a.name.localeCompare(b.name); };
    return out.sort(sort === 'size' ? function (a, b) { return b.count - a.count || byName(a, b); } : byName);
  }

  // What the guide step needs to know. No addresses, no logos.
  function channelList(list) {
    var seen = new Set(), out = [];
    list.forEach(function (c) {
      var item = { id: c.guideId || c.tvgId || '', name: c.name, tvgName: c.tvgName || '', group: c.group };
      var k = JSON.stringify(item);
      if (!seen.has(k)) { seen.add(k); out.push(item); }
    });
    return { format: 'iptv-channels', v: 1, channels: out };
  }

  // New playlist text with the rules applied. opts.repair also joins entries cut by a line break.
  function exportM3U(text, rules, opts) {
    var doc = M.readM3U(text), x = index(rules);
    M.channels(doc).forEach(function (c) {
      if (opts && opts.repair) M.repairEntry(c);
      var id = x.ids.get(key(c.group, c.name));
      if (id && !excluded(x, c)) M.setAttr(c, 'tvg-id', id);
    });
    return M.serializeM3U(doc, function (c) { return !excluded(x, c); });
  }

  return { empty: empty, load: load, apply: apply, setGroup: setGroup, setChannel: setChannel,
    setGuideId: setGuideId, groups: groups, channelList: channelList, exportM3U: exportM3U };
})();
if (typeof module !== 'undefined') module.exports = Rules;
