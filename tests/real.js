'use strict';
// Local check against a real playlist:  node tests/real.js <playlist> [path to the player repo]
// Prints counts only, never addresses.
const fs = require('fs'), path = require('path');
const M = require('../src/core/m3u.js');
const text = fs.readFileSync(process.argv[2], 'utf8');
const doc = M.readM3U(text), ch = M.channels(doc);
console.log('round trip identical:', M.serializeM3U(doc) === text);
console.log('channels:', ch.length, ' broken entries:', ch.filter(c => c.broken).length);
if (process.argv[3]) {
  const src = fs.readFileSync(path.join(process.argv[3], 'src/js/app/70-playlist-manager-backup.js'), 'utf8');
  const fn = src.slice(src.indexOf('function parseM3U'), src.indexOf('return out;', src.indexOf('function parseM3U'))) + 'return out; }';
  const player = new Function('var playlistEpg; ' + fn + ' return parseM3U;')()(text, 'http://base.invalid/list.m3u');
  const key = c => JSON.stringify([c.name, c.group, c.tvgId, c.tvgName, c.logo, new URL(c.url, 'http://base.invalid/list.m3u').href]);
  const mine = new Set(ch.filter(c => !c.broken).map(key));
  const theirs = player.map(key);
  console.log('player reads:', player.length, ' identical to ours:', theirs.filter(k => mine.has(k)).length,
    ' differing:', theirs.filter(k => !mine.has(k)).length);
}
