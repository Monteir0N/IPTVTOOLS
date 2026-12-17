'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const K = require('../src/core/keys.js');
const player = process.env.PLAYER || path.join(__dirname, '..', '..', 'IPTV');
const file = path.join(player, 'src/js/app/40-state-helpers-search.js');

test('norm is the same as in the player', { skip: !fs.existsSync(file) && 'player repo not found (set PLAYER=path)' }, () => {
  const line = s => s.split('\n').map(l => l.trim()).find(l => l.startsWith('const norm ='));
  assert.strictEqual(line(fs.readFileSync(path.join(__dirname, '../src/core/keys.js'), 'utf8')), line(fs.readFileSync(file, 'utf8')));
});

test('favKey', () => {
  assert.strictEqual(K.favKey({ tvgId: 'A.pt', group: 'x', name: 'y' }), 'id:a.pt');
  assert.strictEqual(K.favKey({ tvgId: '', group: 'News', name: 'PT: RTP 1 FHD' }), 'nm:news|rtp1');
});
