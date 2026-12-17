/* keys.js - channel keys. norm() and favKey() are copies of the player's; tests/keys.test.js keeps them in step.
   When merged into the player, delete this file and use the player's own. */
var Keys = (function () {
  'use strict';
  const norm = s => (s || '').toLowerCase().replace(/\((\d+)\)/g, ' $1 ').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/^\s*(?:pt|es|fr|uk|gb|us|de|it|br|nl|be|ch|at|pl|ro|tr|ru|ar|mx|ca|au|in|pk|ae|sa|eg|ma|dz|tn|ie|se|no|dk|fi|gr|cz|sk|hu|bg|rs|hr|si|ua|il|ir|iq|jp|kr|cn|hk|tw|th|vn|id|my|ph|sg|za|ng|ke|ao|mz|cv|pe|cl|co|ve|uy|py|bo|ec|cu|do|pr|latam|ww)\s*(?::|\||-|\u2013)\s*/, '').replace(/\b(hd|fhd|uhd|sd|4k|hevc|\d{3,4}p)\b/g, '').replace(/[^a-z0-9]/g, '');
  function favKey(c) { return c.tvgId ? 'id:' + c.tvgId.toLowerCase() : 'nm:' + norm(c.group) + '|' + norm(c.name); }
  return { norm: norm, favKey: favKey };
})();
if (typeof module !== 'undefined') module.exports = Keys;
