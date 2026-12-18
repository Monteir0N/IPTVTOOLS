'use strict';
// The built page in Chromium with a fake mHub host.
const test = require('node:test'), assert = require('node:assert'), zlib = require('zlib'), fs = require('fs');
const { compose } = require('../build.js');
let chromium = null;
try { chromium = require('playwright').chromium; } catch (e) {}

const stamp = t => new Date(t).toISOString().replace(/\D/g, '').slice(0, 14) + ' +0000';
const xml = chans => {
  const now = Date.now();
  return '<tv>' + chans.map(c => '<channel id="' + c[0] + '"><display-name>' + c[1] + '</display-name></channel>').join('')
    + chans.map(c => '<programme start="' + stamp(now) + '" stop="' + stamp(now + 36e5) + '" channel="' + c[0] + '"><title>t</title></programme>').join('') + '</tv>';
};
const gz = chans => zlib.gzipSync(xml(chans));
let PLAY = '#EXTM3U\n';
for (let i = 0; i < 22; i++) PLAY += '#EXTINF:-1 tvg-id="c' + i + '.pt" group-title="PT - A",PT: Chan ' + i + '\nhttp://user:pass@example.invalid/' + i + '\n';
PLAY += '#EXTINF:-1 group-title="PT - B",PT: Star Movies\nhttp://example.invalid/s\n#EXTINF:-1 group-title="PT - B",PT: <img src=x onerror=window.bad=1>\nhttp://example.invalid/x\n';
const GUIDE = [['c0.pt', 'Chan 0'], ['Star.Movies.HD.pt', 'Star Movies']];
const INDEX = '<a href="epg_ripper_PT1.xml.gz">x</a>';

async function open(opts) {
  const browser = await chromium.launch(), context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await context.route('**/*', route => {
    const u = route.request().url();
    if (u === 'http://tool.test/') return route.fulfill({ contentType: 'text/html', body: compose() });
    if (opts.direct && u.endsWith('.xml.gz')) return route.fulfill({ body: gz(GUIDE), headers: { 'access-control-allow-origin': '*' } });
    return u.startsWith('blob:') ? route.continue() : route.abort();
  });
  if (opts.host) await page.addInitScript(d => {
    window.calls = [];
    window.mhub = { fetch: async url => {
      window.calls.push(url);
      if (url.endsWith('.xml.gz')) return new Response(Uint8Array.from(atob(d.file), c => c.charCodeAt(0)));
      return new Response(url.includes('list') ? d.play : d.index);
    } };
  }, { play: PLAY, index: INDEX, file: gz(GUIDE).toString('base64') });
  await page.goto('http://tool.test/');
  return { browser, page, errors };
}
const openPlaylist = async page => {
  await page.fill('#url', 'http://user:secret@prov.invalid/list.m3u');
  await page.click('#openUrl');
  await page.waitForSelector('#groups li');
};
const tab = (page, name) => page.click('#tabs [data-tab=' + name + ']');
const download = async (page, button) => {
  const [d] = await Promise.all([page.waitForEvent('download'), page.click(button)]);
  return fs.readFileSync(await d.path(), 'utf8');
};
const skip = !chromium && 'playwright not installed';

test('leave a group and a channel out, export, rules survive a reload', { skip }, async () => {
  const t = await open({ host: true }), p = t.page;
  try {
    await openPlaylist(p);
    await tab(p, 'save');
    assert.strictEqual(await download(p, '#expM3U'), PLAY);
    await tab(p, 'groups');
    await p.click('[aria-label="Keep PT - B"]');
    await p.click('#groups li button');
    await p.click('[aria-label="Keep PT: Chan 3"]');
    await p.waitForFunction(() => document.querySelector('#summary').textContent.includes('21 of 24'), null, { timeout: 5000 });
    await p.reload(); await openPlaylist(p);
    await p.waitForFunction(() => document.querySelector('#summary').textContent.includes('21 of 24'), null, { timeout: 5000 });
    await tab(p, 'save');
    const out = await download(p, '#expM3U');
    assert.ok(!out.includes('Star Movies') && !out.includes(',PT: Chan 3\n') && out.includes(',PT: Chan 30') === false && out.includes(',PT: Chan 13\n'));
    assert.strictEqual(out.split('#EXTINF').length - 1, 21);
    assert.ok(!(await download(p, '#expList')).includes('http'));
    assert.deepStrictEqual(t.errors, []);
  } finally { await t.browser.close(); }
});

test('guide through mhub.fetch, suggestion, set id, log without passwords', { skip }, async () => {
  const t = await open({ host: true }), p = t.page;
  try {
    await openPlaylist(p);
    await tab(p, 'guide');
    await p.click('#cnone');
    await p.waitForFunction(() => !document.querySelector('#countries input').checked);
    await p.click('#call');
    await p.waitForFunction(() => document.querySelector('#countries input').checked);
    await p.click('#refresh');
    await p.waitForFunction(() => document.querySelector('#ginfo').textContent.startsWith('Guide saved'));
    await tab(p, 'fix');
    const row = p.locator('#fix li', { hasText: 'PT: Star Movies' });
    await row.getByRole('button', { name: 'Suggest' }).click();
    await row.getByRole('button', { name: /Star\.Movies\.HD\.pt/ }).click();
    await tab(p, 'guide'); await p.click('#refresh');
    await p.waitForFunction(() => document.querySelector('#status').textContent === 'Guide updated.');
    await tab(p, 'fix');
    await p.selectOption('#ffilter', 'edited');
    assert.match(await p.textContent('#fix li small'), /guide: Star\.Movies\.HD\.pt/);
    await tab(p, 'log');
    const log = await p.textContent('#log');
    assert.ok(log.includes('mhub.fetch') && !log.includes('secret') && !log.includes('http'), log);
    assert.strictEqual(await p.evaluate(() => window.bad), undefined);
    assert.deepStrictEqual(t.errors, []);
  } finally { await t.browser.close(); }
});

test('plain browser: a file, and the guide read directly in the worker', { skip }, async () => {
  const t = await open({ direct: true }), p = t.page;
  try {
    await p.setInputFiles('#file', { name: 'a.m3u', mimeType: 'text/plain', buffer: Buffer.from(PLAY) });
    await p.waitForSelector('#groups li');
    await tab(p, 'guide');
    await p.evaluate(() => { const real = window.fetch; window.fetch = u => String(u).endsWith('/') ? Promise.resolve(new Response('<a href="epg_ripper_PT1.xml.gz">x</a>')) : real(u); });
    await p.click('#refresh');
    await p.waitForFunction(() => document.querySelector('#ginfo').textContent.startsWith('Guide saved'));
    await tab(p, 'log');
    assert.match(await p.textContent('#log'), /PT1\.xml\.gz: direct/);
    assert.deepStrictEqual(t.errors, []);
  } finally { await t.browser.close(); }
});

test('fill missing tvg-ids, export carries them, undo removes them', { skip }, async () => {
  const t = await open({ host: true }), p = t.page;
  try {
    await openPlaylist(p);
    await tab(p, 'guide'); await p.click('#refresh');
    await p.waitForFunction(() => document.querySelector('#ginfo').textContent.startsWith('Guide saved'));
    await tab(p, 'fix');
    assert.strictEqual(await p.textContent('#ffill'), 'Fill missing tvg-ids (1)');
    await p.click('#ffill');
    await p.waitForFunction(() => document.querySelector('#status').textContent.startsWith('1 tvg-ids filled'));
    await tab(p, 'save');
    const out = await download(p, '#expM3U');
    assert.ok(out.includes('tvg-id="Star.Movies.HD.pt" group-title="PT - B",PT: Star Movies') || /tvg-id="Star\.Movies\.HD\.pt"[^\n]*,PT: Star Movies\n/.test(out));
    await tab(p, 'fix'); await p.click('#fundo');
    await p.waitForFunction(() => document.querySelector('#status').textContent.startsWith('1 filled ids removed'));
    await tab(p, 'save');
    assert.strictEqual(await download(p, '#expM3U'), PLAY);
    assert.deepStrictEqual(t.errors, []);
  } finally { await t.browser.close(); }
});
