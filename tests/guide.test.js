'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const parse = require('../src/core/epg-parser.js'), Match = require('../src/core/match.js');
const player = process.env.PLAYER || path.join(__dirname, '..', '..', 'IPTV');
const theirs = path.join(player, 'src/js/epg-parser.js');

const T = h => '202612' + String(17 + Math.floor(h / 24)).padStart(2, '0') + String(h % 24).padStart(2, '0') + '0000 +0000';
const xml = chans => '<?xml version="1.0" encoding="UTF-8"?><tv>'
  + chans.map(([id, name]) => '<channel id="' + id + '"><display-name>' + name + '</display-name></channel>').join('')
  + chans.map(([id]) => '<programme start="' + T(10) + '" stop="' + T(11) + '" channel="' + id + '"><title>' + id + ' show</title></programme>'
    + '<programme start="' + T(200) + '" stop="' + T(201) + '" channel="' + id + '"><title>too late</title></programme>').join('') + '</tv>';
const ch = (name, group, id, tvgName) => ({ id: id || '', name, group, tvgName: tvgName || '' });
const LO = Date.UTC(2026, 11, 17, 0), HI = LO + 3 * 864e5;

async function build(channels, files, gz) {
  const list = { format: 'iptv-channels', v: 1, channels }, b = Match.createBuilder(list);
  for (const f of files) {
    const buf = gz ? zlib.gzipSync(xml(f)) : Buffer.from(xml(f));
    b.add(await parse(new Uint8Array(buf).buffer, LO, HI, Match.want(list), false));
  }
  return b.result();
}
const chosen = g => Object.fromEntries(g.assign.map(a => [a[1], [a[3], a[4]]]));

test('parser is the player\'s plus the marked lines', { skip: !fs.existsSync(theirs) && 'player repo not found (set PLAYER=path)' }, () => {
  const mine = fs.readFileSync(path.join(__dirname, '../src/core/epg-parser.js'), 'utf8').split('\n').filter(l => !l.includes('// +tools'));
  assert.strictEqual(mine.join('\n').trim(), fs.readFileSync(theirs, 'utf8').trim());
});

test('match order and country preference, gzip, over two files', async () => {
  const g = await build([
    ch('PT: One', 'PT - A', 'one.pt'),
    ch('QA: beIN MAX 1 FHD', 'Arabs - x', 'beinmax1.qa'),
    ch('PT: News', 'PT - A'),
    ch('ES: Only Abroad', 'ES - A'),
    ch('PT: Film', 'PT - A', '', 'PT: Cinema'),
    ch('PT: Unknown', 'PT - A')
  ], [
    [['one.pt', 'Uno'], ['beIN.Max.1.HD.qa', 'whatever'], ['News.us2', 'News']],
    [['News.pt', 'News'], ['Only.Abroad.uk', 'Only Abroad'], ['Cinema.pt', 'Cinema'], ['Extra.pt', 'Extra']]
  ], true);
  assert.deepStrictEqual(chosen(g), {
    'PT: One': ['one.pt', 'id'], 'QA: beIN MAX 1 FHD': ['beIN.Max.1.HD.qa', 'loose-id'],
    'PT: News': ['News.pt', 'name'], 'ES: Only Abroad': ['Only.Abroad.uk', 'other-country'], 'PT: Film': ['Cinema.pt', 'name']
  });
  assert.strictEqual(g.stats.none, 1);
});

test('only used channels and programmes inside the window are kept', async () => {
  const g = await build([ch('One', 'g', 'one.pt')], [[['one.pt', 'One'], ['two.pt', 'Two']]]);
  assert.deepStrictEqual(g.prog.map(p => p[0]), ['one.pt']);
  assert.deepStrictEqual(g.prog[0][1].map(p => p[2]), ['one.pt show']);
});

test('a non-Latin name is not matched on its digits', async () => {
  const g = await build([ch('Россия 1', 'Россия'), ch('1', 'g')], [[['1.pt', '1']]]);
  assert.deepStrictEqual(g.assign.map(a => a[1]), ['1']);
});

test('assignTo sets epgId only on the matching channel', async () => {
  const g = await build([ch('One', 'g', 'one.pt')], [[['one.pt', 'One']]]);
  const chans = [{ name: 'One', group: 'g', tvgId: 'one.pt' }, { name: 'One', group: 'h', tvgId: 'one.pt' }];
  assert.strictEqual(Match.assignTo(chans, g), 1);
  assert.deepStrictEqual(chans.map(c => c.epgId), ['one.pt', null]);
});

test('without the same country, a country with the same language comes first', async () => {
  const g = await build([ch('DE: Kino', 'DE - x')], [[['Kino.be', 'Kino'], ['Kino.at', 'Kino']]]);
  assert.deepStrictEqual(chosen(g)['DE: Kino'], ['Kino.at', 'other-country']);
});

test('tvg-id spellings with spaces and @HD keep their country', async () => {
  for (const id of ['star movies.pt', 'starmovies@HD.pt', 'StarMovies.pt@HD']) {
    const g = await build([ch('PT: Star Movies', 'PT - x', id)], [[['Star.Movies.(hr).cz', 'Star Movies'], ['Star.Movies.HD.pt', 'x']]]);
    assert.deepStrictEqual(chosen(g)['PT: Star Movies'], ['Star.Movies.HD.pt', 'loose-id'], id);
  }
});

test('a country code before the name, in any usual form', async () => {
  for (const name of ['PT: Kino', 'PT | Kino', 'PT - Kino', '|PT| Kino', '[PT] Kino', '(PT) Kino', 'PT Kino']) {
    const g = await build([ch(name, 'g')], [[['Kino.es', 'Kino'], ['Kino.pt', 'Kino']]]);
    assert.deepStrictEqual(chosen(g)[name], ['Kino.pt', 'name'], name);
  }
});

const Refresh = require('../src/core/refresh.js');
test('ticked countries limit the channels; channels without a country stay', () => {
  const list = { format: 'iptv-channels', v: 1, channels: [ch('PT: a', 'PT - x'), ch('UK: b', 'UK - x'), ch('Plain', 'Misc'), ch('x', 'g', 'x.es')] };
  assert.deepStrictEqual(Refresh.limitToCountries(list, ['pt']).channels.map(c => c.name), ['PT: a', 'Plain']);
  assert.strictEqual(Refresh.limitToCountries(list, null), list);
});

test('fill: only same-country name matches, only without tvg-id or override', async () => {
  const g = await build([ch('PT: Star Crime', 'PT - x'), ch('UK: Kino', 'UK - x'), ch('Kino2', 'Misc'), ch('PT: Has id', 'PT - x', 'old.pt')],
    [[['Star.Crime.pt', 'Star Crime'], ['Kino.pt', 'Kino'], ['Kino2.pt', 'Kino2'], ['Has.Id.pt', 'Has Id']]]);
  const chans = [{ name: 'PT: Star Crime', group: 'PT - x', tvgId: '' }, { name: 'UK: Kino', group: 'UK - x', tvgId: '' },
    { name: 'Kino2', group: 'Misc', tvgId: '' }, { name: 'PT: Has id', group: 'PT - x', tvgId: 'old.pt' }];
  assert.deepStrictEqual(Match.fillable(chans, g).map(p => [p[0].name, p[1]]), [['PT: Star Crime', 'Star.Crime.pt']]);
  assert.ok(chans.every(c => !c.guideId));
});
