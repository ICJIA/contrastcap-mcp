import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { auditPage } from '../src/tools/auditPage.js';
import { checkElementContrast } from '../src/tools/checkElementContrast.js';
import { measureDrawnColors } from '../src/engine/drawnColors.js';
import { closeBrowser, withPage } from '../src/browser.js';

// Until 0.3.0 the text color came from the style sheet, and fifteen points
// stood for the background: a text faded by anything else, or crossed by a
// narrow dark band, was given the ratio it would have without.
const P = 'style="margin:0;font:16px/24px Arial';
const WORDS = 'Plain words to read';
const CASES = {
  opacity: `<p id="it" ${P};color:#000;opacity:.4">${WORDS}</p>`,
  'parent opacity': `<div style="opacity:.4"><p id="it" ${P}">${WORDS}</p></div>`,
  filter: `<p id="it" ${P};filter:opacity(.4)">${WORDS}</p>`,
  'pale layer': `<div style="position:relative"><p id="it" ${P}">${WORDS}</p><div style="position:absolute;inset:0;background:#ffffff99"></div></div>`,
  'svg opacity': `<svg width="300" height="40"><text id="it" x="5" y="20" opacity=".4">${WORDS}</text></svg>`,
  'dark band': `<p id="it" ${P};width:140px;background:linear-gradient(90deg,#fff 50px,#000 50px,#000 54px,#fff 54px)">${WORDS}</p>`,
  'fade-out': `<div style="position:relative;width:200px"><p id="it" ${P}">${WORDS}</p><div style="position:absolute;inset:0;background:linear-gradient(90deg,#fff0 40px,#fff 90px)"></div></div>`,
};
const FINE = `<p id="it" ${P};width:600px;background:linear-gradient(90deg,#fff 400px,#000 400px)">${WORDS}</p>`;
// Linux smooths letters in red, green and blue apart: the edge of something in front can cover the red of a pixel only.
const red = (width) => `<div style="position:relative;width:300px"><p id="it" ${P}">${WORDS}</p><div style="position:absolute;top:0;bottom:0;left:0;width:20px;background:#fff"></div><div style="position:absolute;top:0;bottom:0;left:20px;width:${width}px;background:#f00;mix-blend-mode:lighten"></div></div>`;
const COVERED = `<div style="position:relative"><p id="it" ${P}">${WORDS}</p><div style="position:absolute;inset:0;background:#fff"></div></div>`;

describe('colors as drawn (requires Chromium)', () => {
  let server;
  let url;
  before(async () => {
    server = createServer((req, res) => {
      const name = decodeURIComponent(req.url.slice(1));
      if (name === 's.css') {
        res.writeHead(200, { 'content-type': 'text/css' });
        return res.end('.g{background:linear-gradient(90deg,#fff,#ddd)}');
      }
      const strict = name === 'strict';
      res.writeHead(200, { 'content-type': 'text/html', ...(strict ? { 'content-security-policy': "default-src 'self'" } : {}) });
      const body = strict ? `<link rel="stylesheet" href="/s.css"><div class="g"><p id="it">${WORDS}</p></div>` : CASES[name] ?? { fine: FINE, covered: COVERED, 'red edge': red(1), 'red layer': red(40) }[name];
      res.end(`<!doctype html><html lang="en"><title>t</title><body>${body}</body></html>`);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${server.address().port}/`;
  });
  after(async () => {
    await closeBrowser();
    await new Promise((resolve) => server.close(resolve));
  });

  for (const name of Object.keys(CASES)) {
    it(`fails a text that is hard to read because of: ${name}`, async () => {
      const el = await checkElementContrast({ url: url + encodeURIComponent(name), selector: '#it' });
      assert.equal(el.pass, false, JSON.stringify(el));
      assert.ok(el.ratio < 3, `got ${el.ratio}`);
    });
  }

  it('says that the text is faded, and suggests no color that would be faded too', async () => {
    const el = await checkElementContrast({ url: `${url}opacity`, selector: '#it' });
    assert.equal(el.suggestion, undefined);
    assert.match(el.note, /#000000.*drawn as #9/);
    const page = await auditPage(`${url}pale%20layer`, 'AA');
    assert.equal(page.failures.length, 1, JSON.stringify(page));
    assert.match(page.failures[0].note, /drawn as/);
  });

  it('reads only what lies behind the words', async () => {
    const el = await checkElementContrast({ url: `${url}fine`, selector: '#it' });
    assert.equal(el.ratio, 21);
    assert.equal(el.backgroundSource, 'pixel-sample');
  });

  it('leaves out an edge that covers one of red, green and blue, and counts a layer that does', async () => {
    const edge = await checkElementContrast({ url: `${url}red%20edge`, selector: '#it' });
    assert.equal(edge.ratio, 21, JSON.stringify(edge));
    const layer = await checkElementContrast({ url: `${url}red%20layer`, selector: '#it' });
    assert.equal(layer.pass, false, JSON.stringify(layer));
  });

  it('gives no ratio for a text that is covered', async () => {
    await assert.rejects(checkElementContrast({ url: `${url}covered`, selector: '#it' }), /could not be read/);
  });

  it('puts the page back, also where its security policy forbids style attributes', async () => {
    await withPage(async (page) => {
      await page.goto(`${url}strict`);
      await page.evaluate(() => { document.getElementById('it').style.color = 'rgb(0, 0, 200)'; });
      const state = async () => [await page.content(), await page.evaluate(() => getComputedStyle(document.getElementById('it')).color)];
      const was = await state();
      assert.ok(await measureDrawnColors(page, await page.$('#it'), performance.now() + 5000));
      assert.deepEqual(await state(), was);
      // Out of time: an error, and the page is put back all the same.
      await assert.rejects(measureDrawnColors(page, await page.$('#it'), performance.now()));
      assert.deepEqual(await state(), was);
    });
  });
});
