import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { auditPage } from '../src/tools/auditPage.js';
import { checkElementContrast } from '../src/tools/checkElementContrast.js';
import { closeBrowser } from '../src/browser.js';

// Regression: a page with a definite axe violation (solid low-contrast text)
// must not crash the audit. axe reports violation colors as hex strings
// ("#999999"), not rgb() — the audit previously died with "Invalid rgb string"
// on the first definite violation it tried to format.
const FIXTURE = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>e2e fixture</title></head>
<body style="margin:0">
  <p id="good" style="color:#000000;background:#ffffff;font-size:16px;padding:8px">Good contrast black on white</p>
  <p id="bad" style="color:#999999;background:#ffffff;font-size:14px;padding:8px">Low contrast gray on white</p>
  <!-- As wide as its words, so that the pale end lies behind them. -->
  <div style="background:linear-gradient(90deg,#222222,#888888);padding:8px;width:fit-content">
    <p id="grad" style="color:#ffffff;font-size:16px;margin:0">White text on wide dark gradient</p>
  </div>
  <p id="aaa-gap" style="color:#767676;background:#ffffff;font-size:14px;padding:8px">Passes AA at 4.54 but fails AAA</p>
  <!-- Tailwind v4 style: oklch text over a gradient, so axe marks it "needs review". -->
  <div style="background:linear-gradient(90deg,oklch(0.13 0.028 261.692),oklch(0.21 0.034 264.665));padding:8px">
    <p id="oklch-grad" style="color:oklch(0.707 0.165 254.624);font-size:16px;margin:0">Blue-400 text on a dark oklch gradient</p>
  </div>
  <!-- A child with its own color must not be sampled as the parent's background. -->
  <div style="background:linear-gradient(90deg,#000000,#1a1a1a);padding:8px">
    <h2 id="two-tone" style="color:#ffffff;font:900 64px/1 Arial,sans-serif;width:520px;margin:0">WWW <span style="color:#3b82f6">MMMMMMMMMM MMMMMMMMMM</span></h2>
  </div>
  <!-- Chart labels: painted with fill, whatever color says. -->
  <svg width="300" height="120" style="display:block;color:#000000">
    <image href="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" width="300" height="120" preserveAspectRatio="none"/>
    <rect width="300" height="120" fill="#ffffff"/>
    <text id="svg-good" x="10" y="20" font-size="11" style="fill:#666666">20,000</text>
    <text id="svg-bad" x="10" y="60" font-size="11" fill="#bbbbbb">30,000</text>
  </svg>
</body>
</html>`;

const NO_FILL = `<!doctype html><title>no fill</title><svg width="300" height="60"><text id="svg-none" x="10" y="40" font-size="20" fill="none" stroke="#000000">40,000</text></svg>`;

describe('auditPage e2e (requires Chromium)', () => {
  let server;
  let url;

  before(async () => {
    server = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(req.url === '/no-fill' ? NO_FILL : FIXTURE);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${server.address().port}/`;
  });

  after(async () => {
    await closeBrowser();
    await new Promise((resolve) => server.close(resolve));
  });

  it('measures SVG text by its fill, and never takes its glyphs for background', async () => {
    const good = await checkElementContrast({ url, selector: '#svg-good' });
    assert.equal(good.foreground, '#666666');
    assert.equal(good.background, '#ffffff');
    assert.equal(good.pass, true);
    const bad = await checkElementContrast({ url, selector: '#svg-bad' });
    assert.equal(bad.foreground, '#bbbbbb');
    assert.equal(bad.background, '#ffffff');
    assert.equal(bad.pass, false);
    // Text with no fill has no one color: an error, not a made-up ratio.
    await assert.rejects(checkElementContrast({ url: `${url}no-fill`, selector: '#svg-none' }));
    const page = await auditPage(url, 'AA');
    assert.ok(!page.failures.some((f) => f.text === '20,000'), 'a readable chart label must not be a failure');
  });

  it('completes on a page with a definite axe violation and reports it', async () => {
    const result = await auditPage(url, 'AA');

    const bad = result.failures.find(f => f.foreground === '#999999');
    assert.ok(bad, `expected a failure with foreground #999999, got: ${JSON.stringify(result.failures)}`);
    assert.equal(bad.background, '#ffffff');
    assert.ok(bad.ratio < 4.5, `expected failing ratio, got ${bad.ratio}`);
    assert.ok(/^#[0-9a-f]{6}$/.test(bad.suggestion), `expected hex suggestion, got ${bad.suggestion}`);

    // The pixel-sampling path must still resolve the gradient element too.
    const grad = result.failures.find(f => f.selector === '#grad');
    assert.ok(grad, 'expected the gradient element to be resolved via pixel sampling');
    assert.equal(grad.backgroundSource, 'pixel-sample-over-image');

    assert.equal(result.axePassCount >= 1, true, 'the good element should pass via axe');
  });

  it('AAA audit fails elements that pass AA but miss the 7:1 threshold', async () => {
    // #aaa-gap is #767676 on white — 4.54:1. Passes AA (4.5) but must fail
    // AAA (7.0). axe's default `color-contrast` rule only checks AA, so an
    // AAA audit must run `color-contrast-enhanced` instead.
    const result = await auditPage(url, 'AAA');

    const gap = result.failures.find(f => f.foreground === '#767676');
    assert.ok(gap, `expected #767676-on-white to fail AAA, failures: ${JSON.stringify(result.failures.map(f => f.selector))}`);
    assert.equal(gap.required, 7);
    assert.ok(gap.ratio > 4 && gap.ratio < 5, `expected ~4.54 ratio, got ${gap.ratio}`);

    // axe's enhanced rule "passes" indeterminate backgrounds with
    // contrastRatio: null instead of marking them incomplete — the gradient
    // element must still be pixel-resolved and fail the 7:1 bar at AAA.
    const grad = result.failures.find(f => f.selector === '#grad');
    assert.ok(grad, `expected the gradient element to fail AAA via pixel sampling, failures: ${JSON.stringify(result.failures.map(f => f.selector))}`);
    assert.equal(grad.required, 7);
    assert.equal(grad.backgroundSource, 'pixel-sample-over-image');
  });

  // Regression (0.2.2): getComputedStyle reports oklch() for Tailwind v4
  // colors. `element` threw "Invalid rgb string" and `page` silently counted
  // the element as skipped.
  it('resolves oklch() text colors instead of skipping them', async () => {
    // It passes, so it is not itemized; before the fix it was counted as skipped.
    const result = await auditPage(url, 'AA');
    assert.equal(result.skippedCount, 0, 'no element should be skipped');
    assert.ok(![...result.failures, ...result.warnings].some(f => f.selector === '#oklch-grad' && f.ratio < 4.5));

    const el = await checkElementContrast({ url, selector: '#oklch-grad' });
    // Tailwind publishes #51a2ff; Chromium's canvas conversion may round a
    // channel differently (#50a2ff), so allow ±2 per channel.
    const ch = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
    const [want, got] = [ch('#51a2ff'), ch(el.foreground)];
    assert.ok(want.every((v, i) => Math.abs(v - got[i]) <= 2), `expected ≈#51a2ff, got ${el.foreground}`);
    assert.equal(el.pass, true);
  });

  // Regression (0.2.2): only the element's own text was hidden before the
  // background screenshot, so a differently-colored child's glyphs were read
  // as background (white headline rated 3.2:1 against its own blue words).
  it('does not sample a colored child as the background', async () => {
    const el = await checkElementContrast({ url, selector: '#two-tone' });
    assert.ok(el.ratio > 15, `expected white on near-black (>15:1), got ${el.ratio} against ${el.background}`);
    assert.equal(el.pass, true);
  });
});
