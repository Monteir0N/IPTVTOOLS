'use strict';
const test = require('node:test'), assert = require('node:assert'), zlib = require('zlib');
const parse = require('../src/core/epg-parser.js'), R = require('../src/core/refresh.js');

const NOW = Date.UTC(2026, 11, 17, 12), H = 36e5;
const stamp = t => new Date(t).toISOString().replace(/\D/g, '').slice(0, 14) + ' +0000';
const xml = (ids, at) => '<tv>' + ids.map(id => '<channel id="' + id + '"><display-name>' + id.split('.')[0] + '</display-name></channel>').join('')
  + ids.map(id => '<programme start="' + stamp(at + H) + '" stop="' + stamp(at + 40 * H) + '" channel="' + id + '"><title>t</title></programme>').join('') + '</tv>';

const ch = (name, id) => ({ id: id || '', name, group: 'g', tvgName: '' });
const LIST = { format: 'iptv-channels', v: 1, channels: [ch('PT: a', 'a.pt'), ch('PT: b', 'b.pt'), ch('ES: c', 'c.es')] };
const INDEX = ['PT1', 'ES1', 'US2', 'US_LOCALS1', 'BEIN1'].map(c => '<a href="epg_ripper_' + c + '.xml.gz">x</a>').join('\n');

function world() {
  const w = { saved: {}, down: new Set(), loaded: [], files: { PT1: ['a.pt', 'b.pt'], ES1: ['c.es'] }, now: NOW };
  w.run = extra => R.run(Object.assign({
    list: LIST, playlistId: 'p1', minChannels: 1, now: w.now,
    store: { get: async k => w.saved[k], set: async (k, v) => { w.saved[k] = JSON.parse(JSON.stringify(v)); } },
    loadIndex: async () => { if (w.down.has('index')) throw new Error('HTTP 500'); return INDEX; },
    loadFile: async (url, lo, hi, want) => {
      const code = /ripper_(\w+)\.xml/.exec(url)[1];
      w.loaded.push(code);
      if (w.down.has(code)) throw new Error('failed: ' + url + '?token=secret');
      return parse(new Uint8Array(zlib.gzipSync(xml(w.files[code] || [], w.now))).buffer, lo, hi, want, false);
    }
  }, extra));
  return w;
}
const ids = r => r.guide.assign.map(a => a[3]).sort();

test('picks files by country; US locals only when asked', () => {
  const names = R.parseIndex(INDEX);
  const list = { channels: [ch('US: x'), ch('US: y'), ch('PT: z'), ch('ZZ: q'), ch('QA: beIN 1')] };
  assert.deepStrictEqual(R.pickFiles(names, list, { minChannels: 1 }),
    { files: ['epg_ripper_US2.xml.gz', 'epg_ripper_PT1.xml.gz', 'epg_ripper_BEIN1.xml.gz'], missing: ['zz', 'qa'] });
  assert.ok(R.pickFiles(names, list, { minChannels: 1, usLocals: true }).files.includes('epg_ripper_US_LOCALS1.xml.gz'));
});

test('builds, then stays quiet for a day', async () => {
  const w = world();
  let r = await w.run();
  assert.deepStrictEqual([r.status, ids(r)], ['updated', ['a.pt', 'b.pt', 'c.es']]);
  w.loaded = []; w.now += 23 * H;
  assert.strictEqual((await w.run()).status, 'fresh');
  assert.deepStrictEqual(w.loaded, []);
  w.now += 2 * H;
  assert.strictEqual((await w.run()).status, 'updated');
});

test('one file fails: its channels keep the old programmes; no address in the message', async () => {
  const w = world();
  await w.run();
  w.now += 25 * H; w.down.add('ES1');
  const r = await w.run();
  assert.deepStrictEqual([r.status, ids(r)], ['partial', ['a.pt', 'b.pt', 'c.es']]);
  assert.deepStrictEqual(r.errors, ['epg_ripper_ES1.xml.gz: failed: epgshare01.online']);
});

test('everything fails: the last good guide stays, and the next try waits an hour', async () => {
  const w = world();
  const good = (await w.run()).guide;
  w.now += 25 * H; ['index', 'PT1', 'ES1'].forEach(x => w.down.add(x));
  const r = await w.run();
  assert.strictEqual(r.status, 'kept');
  assert.deepStrictEqual(r.guide, good);
  w.loaded = []; w.now += H / 2;
  assert.strictEqual((await w.run()).status, 'fresh');
  assert.deepStrictEqual(w.loaded, []);
  w.down.clear(); w.now += H;
  assert.strictEqual((await w.run()).status, 'updated');
});

test('a guide that suddenly loses most channels is not accepted', async () => {
  const w = world();
  await w.run();
  w.now += 25 * H; w.files = { PT1: ['a.pt'], ES1: ['unrelated.es'] };
  const r = await w.run();
  assert.deepStrictEqual([r.status, ids(r)], ['kept', ['a.pt', 'b.pt', 'c.es']]);
});

test('nothing at all is reported as failed', async () => {
  const w = world(); ['index'].forEach(x => w.down.add(x));
  assert.deepStrictEqual([(await w.run()).status], ['failed']);
});
