/* suggest.js - likely guide channels for one playlist channel. Pure. catalog = [[id, display name]]. Needs match.js. */
var Suggest = (function () {
  'use strict';
  var M = typeof require === 'function' ? require('./match.js') : Match;

  function create(catalog) {
    var rows = catalog.map(function (c) {
      var base = M.looseId(c[0]).split('|')[0];
      return { id: c[0], name: c[1], country: M.idCountry(c[0]), keys: [M.nameKey(c[1]), base].filter(Boolean), text: (c[0] + ' ' + c[1]).toLowerCase() };
    });
    function top(scored, n) {
      return scored.sort(function (a, b) { return b[0] - a[0] || a[1].id.length - b[1].id.length; })
        .slice(0, n).map(function (x) { return { id: x[1].id, name: x[1].name, country: x[1].country }; });
    }
    // 3 same key, 2 one starts with the other, 1 one contains the other; +0.5 same country.
    function forChannel(c, n) {
      var keys = M.nameKeys(c.name).concat(M.nameKeys(c.tvgName)), country = M.channelCountry(c), out = [];
      rows.forEach(function (r) {
        var best = 0;
        keys.forEach(function (a) {
          r.keys.forEach(function (b) {
            var s = a === b ? 3 : Math.min(a.length, b.length) < 4 ? 0 : (a.indexOf(b) === 0 || b.indexOf(a) === 0) ? 2
              : (a.indexOf(b) >= 0 || b.indexOf(a) >= 0) ? 1 : 0;
            if (s > best) best = s;
          });
        });
        if (best) out.push([best + (country && r.country === country ? 0.5 : 0), r]);
      });
      return top(out, n || 6);
    }
    function search(text, n) { // every word must appear in the id or the name
      var words = String(text).toLowerCase().split(/\s+/).filter(Boolean);
      if (!words.length) return [];
      return top(rows.filter(function (r) { return words.every(function (w) { return r.text.indexOf(w) >= 0; }); })
        .map(function (r) { return [0, r]; }), n || 8);
    }
    return { forChannel: forChannel, search: search };
  }
  return { create: create };
})();
if (typeof module !== 'undefined') module.exports = Suggest;
