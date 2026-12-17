/* m3u.js 0.1.0 - lossless M3U/M3U8 reader and writer. Pure (no DOM, no network).
   Rule: serializeM3U(readM3U(text)) === text, byte for byte, unless something was edited on purpose.
   Channel fields (name, group, tvgId, tvgName, logo, url) are read the same way as the player's parseM3U. */
var M3U = (function () {
  'use strict';
  var OPTION = /^\s*#(EXTVLCOPT|EXTHTTP|KODIPROP|EXTGRP)\b/i;

  // True when the line ends inside an attribute value: key="value<line break>
  function openAttr(line) {
    var re = /[\w-]+="/g, m;
    while ((m = re.exec(line))) {
      var end = line.indexOf('"', re.lastIndex);
      if (end < 0) return true;
      re.lastIndex = end + 1;
    }
    return false;
  }

  function splitLines(text) {
    var out = [], re = /([^\n]*?)(\r?\n|$)/g, m;
    while (re.lastIndex < text.length && (m = re.exec(text))) out.push({ raw: m[1], eol: m[2] });
    return out;
  }

  function describe(entry) {
    var i = entry.inf, ls = entry.lines;
    var l = ls.slice(i, i + entry.infCount).map(function (x) { return x.raw; }).join('').trim();
    var a = {}, re = /([\w-]+)="([^"]*)"/g, m;
    while ((m = re.exec(l))) a[m[1].toLowerCase()] = m[2];
    var q = l.lastIndexOf('",');
    var name = (q >= 0 ? l.slice(q + 2) : l.slice(l.indexOf(',') + 1)).trim();
    entry.name = name || a['tvg-name'] || 'Channel';
    entry.group = a['group-title'] || '';
    entry.tvgId = a['tvg-id'] || '';
    entry.tvgName = a['tvg-name'] || '';
    entry.logo = a['tvg-logo'] || '';
    entry.attrs = a;
  }

  /* -> { bom, items }  where an item is either
        { type: 'other', lines }                      header, comments, blank lines, anything unknown
        { type: 'channel', lines, inf, infCount, url, broken, name, group, tvgId, ... }  */
  function readM3U(text) {
    var bom = text.charCodeAt(0) === 0xFEFF ? '\uFEFF' : '';
    var lines = splitLines(bom ? text.slice(1) : text);
    var items = [], free = [], cur = null;
    function other(list) {
      if (!list.length) return;
      var last = items[items.length - 1];
      if (last && last.type === 'other') Array.prototype.push.apply(last.lines, list);
      else items.push({ type: 'other', lines: list.slice() });
    }
    // Option lines right before an #EXTINF belong to that channel; everything else stays where it is.
    function takeOptions() {
      var k = free.length;
      while (k > 0 && OPTION.test(free[k - 1].raw)) k--;
      var opts = free.slice(k);
      other(free.slice(0, k));
      free = [];
      return opts;
    }
    for (var n = 0; n < lines.length; n++) {
      var t = lines[n].raw.trim();
      if (t.indexOf('#EXTINF') === 0) {
        if (cur) { other(cur.lines); cur = null; } // an #EXTINF without address: keep as is
        var opts = takeOptions();
        cur = { type: 'channel', lines: opts.concat([lines[n]]), inf: opts.length, infCount: 1, url: '', broken: false };
        var joined = t;
        while (openAttr(joined) && n + 1 < lines.length && cur.infCount < 4 && lines[n + 1].raw.trim().charAt(0) !== '#') {
          joined += lines[++n].raw;
          cur.lines.push(lines[n]);
          cur.infCount++;
          cur.broken = true;
        }
      } else if (cur) {
        cur.lines.push(lines[n]);
        if (t && t.charAt(0) !== '#') {
          cur.url = t;
          describe(cur);
          items.push(cur);
          cur = null;
        }
      } else free.push(lines[n]);
    }
    if (cur) other(cur.lines);
    other(free);
    return { bom: bom, items: items };
  }

  function serializeM3U(doc, keep) {
    var out = [doc.bom];
    doc.items.forEach(function (it) {
      if (keep && it.type === 'channel' && !keep(it)) return;
      it.lines.forEach(function (l) { out.push(l.raw, l.eol); });
    });
    return out.join('');
  }

  function channels(doc) { return doc.items.filter(function (it) { return it.type === 'channel'; }); }

  // Joins an #EXTINF that was cut in two by a line break. Returns true if it changed something.
  function repairEntry(entry) {
    if (!entry.broken) return false;
    var part = entry.lines.slice(entry.inf, entry.inf + entry.infCount);
    var line = { raw: part.map(function (x) { return x.raw; }).join(''), eol: part[part.length - 1].eol };
    entry.lines.splice(entry.inf, entry.infCount, line);
    entry.infCount = 1;
    entry.broken = false;
    describe(entry);
    return true;
  }

  // Changes (or adds) one attribute of one channel. An edited broken entry is repaired first.
  function setAttr(entry, key, value) {
    repairEntry(entry);
    var v = String(value).replace(/["\r\n]/g, '');
    var line = entry.lines[entry.inf];
    var re = new RegExp('(\\s' + key.replace(/[^\w-]/g, '') + '=")[^"]*(")', 'i');
    if (re.test(line.raw)) line.raw = line.raw.replace(re, function (_, a, b) { return a + v + b; });
    else line.raw = line.raw.replace(/#EXTINF:\s*-?[\d.]*/, function (h) { return h + ' ' + key + '="' + v + '"'; });
    describe(entry);
  }

  return { readM3U: readM3U, serializeM3U: serializeM3U, channels: channels, repairEntry: repairEntry, setAttr: setAttr };
})();
if (typeof module !== 'undefined') module.exports = M3U;
