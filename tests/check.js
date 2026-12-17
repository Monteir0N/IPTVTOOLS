'use strict';
// No ?? and no ?. in src/ (the player's rule, for old WebViews).
const fs = require('fs'), path = require('path');
let bad = 0;
(function walk(d) {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) { walk(p); continue; }
    fs.readFileSync(p, 'utf8').split('\n').forEach((l, i) => {
      if (/\?\?|\?\.[A-Za-z_$[(]/.test(l)) { bad++; console.log('FAIL ' + p + ':' + (i + 1)); }
    });
  }
})(path.join(__dirname, '..', 'src'));
console.log(bad ? bad + ' problem(s)' : 'check: no ?? or ?.');
process.exit(bad ? 1 : 0);
