'use strict';
const test = require('node:test'), assert = require('node:assert');
const M = require('../src/core/m3u.js');

const FULL = [
  '#EXTM3U url-tvg="http://example.invalid/guide.xml" x-extra="1"',
  '# a comment that must stay',
  '',
  '#EXTINF:-1 tvg-id="a.pt" tvg-chno="7" weird.attr="x" group-title="News",PT: A, the first',
  '#EXTVLCOPT:http-user-agent=Agent/1',
  '#EXTHTTP:{"Referer":"http://example.invalid/"}',
  'http://example.invalid/a|User-Agent=x',
  '#KODIPROP:inputstream=x',
  '#EXTINF:-1 group-title="News",B',
  'http://example.invalid/b',
  '',
  '#EXTINF:-1,C without attributes',
  'http://example.invalid/c',
  '#trailing comment'
];
const BROKEN = '#EXTM3U\n#EXTINF:-1 tvg-id="x.qa\n" tvg-name="X" group-title="G",X\nhttp://example.invalid/x\n';
const VARIANTS = {
  lf: FULL.join('\n') + '\n', crlf: FULL.join('\r\n') + '\r\n', noFinalEol: FULL.join('\n'),
  bom: '\uFEFF' + FULL.join('\n'), mixed: FULL.join('\r\n') + '\n\n  \n', empty: '', headerOnly: '#EXTM3U\n',
  noUrl: '#EXTM3U\n#EXTINF:-1,A\n#EXTINF:-1,B\nhttp://example.invalid/b\n#EXTINF:-1,C\n', broken: BROKEN
};

test('round trip is byte identical', () => {
  for (const [k, v] of Object.entries(VARIANTS)) assert.strictEqual(M.serializeM3U(M.readM3U(v)), v, k);
});

test('channels and their fields', () => {
  const c = M.channels(M.readM3U(VARIANTS.lf));
  assert.deepStrictEqual(c.map(x => x.name), ['PT: A, the first', 'B', 'C without attributes']);
  assert.strictEqual(c[0].tvgId, 'a.pt');
  assert.strictEqual(c[0].group, 'News');
  assert.strictEqual(c[0].url, 'http://example.invalid/a|User-Agent=x');
});

test('leaving a channel out removes its own lines only', () => {
  const doc = M.readM3U(VARIANTS.lf);
  const out = M.serializeM3U(doc, c => c.name !== 'B');
  const gone = ['#KODIPROP:inputstream=x', '#EXTINF:-1 group-title="News",B', 'http://example.invalid/b'];
  assert.strictEqual(out, FULL.filter(l => !gone.includes(l)).join('\n') + '\n');
});

test('editing a tvg-id changes that one line', () => {
  for (const name of ['B', 'PT: A, the first', 'C without attributes']) {
    const doc = M.readM3U(VARIANTS.crlf);
    M.setAttr(M.channels(doc).find(c => c.name === name), 'tvg-id', 'new.pt');
    const a = VARIANTS.crlf.split('\r\n'), b = M.serializeM3U(doc).split('\r\n');
    const diff = a.map((l, i) => i).filter(i => a[i] !== b[i]);
    assert.strictEqual(a.length, b.length);
    assert.strictEqual(diff.length, 1, name);
    assert.ok(b[diff[0]].includes('tvg-id="new.pt"') && b[diff[0]].endsWith(',' + name), b[diff[0]]);
  }
});

test('a value cannot break the line', () => {
  const doc = M.readM3U(VARIANTS.lf), c = M.channels(doc)[1];
  M.setAttr(c, 'tvg-id', 'a"b\nc$&');
  assert.strictEqual(c.tvgId, 'abc$&');
  assert.strictEqual(M.channels(M.readM3U(M.serializeM3U(doc))).length, 3);
});

test('a line break inside an attribute is detected and repaired only on request', () => {
  const doc = M.readM3U(BROKEN), c = M.channels(doc)[0];
  assert.ok(c.broken);
  assert.deepStrictEqual([c.name, c.tvgId, c.url], ['X', 'x.qa', 'http://example.invalid/x']);
  assert.ok(M.repairEntry(c));
  assert.strictEqual(M.serializeM3U(doc), '#EXTM3U\n#EXTINF:-1 tvg-id="x.qa" tvg-name="X" group-title="G",X\nhttp://example.invalid/x\n');
});
