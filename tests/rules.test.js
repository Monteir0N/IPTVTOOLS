'use strict';
const test = require('node:test'), assert = require('node:assert');
const M = require('../src/core/m3u.js'), R = require('../src/core/rules.js');

// 60 channels; neighbours share tvg-ids, group names and channel names on purpose.
function sample() {
  let t = '#EXTM3U\n# keep me\n';
  for (let i = 0; i < 60; i++) {
    t += '#EXTINF:-1 tvg-id="' + (i % 3 ? 'id' + (i % 5) + '.pt' : '') + '" group-title="G' + (i % 4) + '",Ch ' + (i % 20) + '\n'
      + (i % 7 ? '' : '#EXTVLCOPT:http-referrer=http://example.invalid/\n') + 'http://example.invalid/' + i + '\n';
  }
  return t;
}
const list = text => M.channels(M.readM3U(text));

test('no rules: export equals the original', () => {
  assert.strictEqual(R.exportM3U(sample(), R.empty()), sample());
});

test('exclusions never drop other channels', () => {
  const all = list(sample());
  let seed = 1;
  const rnd = n => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 200; round++) {
    const r = R.empty(), a = all[rnd(all.length)], b = all[rnd(all.length)], g = 'G' + rnd(4);
    R.setChannel(r, a, false); R.setChannel(r, b, false);
    if (round % 2) R.setGroup(r, g, false);
    const gone = c => (round % 2 && c.group === g) || [a, b].some(x => x.group === c.group && x.name === c.name);
    const want = all.filter(c => !gone(c)).map(c => c.url);
    assert.deepStrictEqual(R.apply(list(sample()), r).channels.map(c => c.url), want);
    assert.deepStrictEqual(list(R.exportM3U(sample(), r)).map(c => c.url), want);
  }
});

test('a guide id touches only its group + name, and never tvgId', () => {
  const all = list(sample()), r = R.empty();
  R.setGuideId(r, all[1], 'new.pt');
  const out = R.apply(list(sample()), r).channels;
  out.forEach((c, i) => {
    const hit = c.group === all[1].group && c.name === all[1].name;
    assert.strictEqual(c.guideId, hit ? 'new.pt' : '');
    assert.strictEqual(c.tvgId, all[i].tvgId);
  });
  list(R.exportM3U(sample(), r)).forEach((c, i) => {
    const hit = c.group === all[1].group && c.name === all[1].name;
    assert.strictEqual(c.tvgId, hit ? 'new.pt' : all[i].tvgId);
  });
});

test('rules survive save/load, can be undone, and report what no longer matches', () => {
  const r = R.empty(), c = list(sample())[0];
  R.setGroup(r, 'Gone', false); R.setChannel(r, c, false); R.setGuideId(r, c, 'x');
  const back = R.load(JSON.stringify(Object.assign({ extra: 1 }, r)));
  assert.strictEqual(back.extra, 1);
  assert.deepStrictEqual(R.apply(list(sample()), back).unused.excludeGroups, ['Gone']);
  R.setGroup(back, 'Gone', true); R.setChannel(back, c, true); R.setGuideId(back, c, '');
  assert.deepStrictEqual([back.excludeGroups, back.excludeChannels, back.guideIds], [[], [], []]);
  assert.throws(() => R.load('{}'));
  assert.throws(() => R.load({ format: 'iptv-rules', v: 1, excludeGroups: [1] }));
});

test('group counts and channel list', () => {
  const all = list(sample());
  assert.deepStrictEqual(R.groups(all).map(g => g.count), [15, 15, 15, 15]);
  const cl = R.channelList(all);
  assert.strictEqual(cl.format, 'iptv-channels');
  assert.ok(!JSON.stringify(cl).includes('http'));
});
