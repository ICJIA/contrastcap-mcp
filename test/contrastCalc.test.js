import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as contrastCalc from '../src/engine/contrastCalc.js';
import {
  relativeLuminance,
  contrastRatio,
  requiredRatio,
  meetsThreshold,
  parseRgbString,
  rgbToHex,
} from '../src/engine/contrastCalc.js';

describe('relativeLuminance', () => {
  it('returns 1.0 for white', () => {
    assert.equal(relativeLuminance('#ffffff'), 1);
  });
  it('returns 0 for black', () => {
    assert.equal(relativeLuminance('#000000'), 0);
  });
  it('returns ~0.2159 for 50% gray', () => {
    const L = relativeLuminance('#808080');
    assert.ok(Math.abs(L - 0.2159) < 0.001, `got ${L}`);
  });
  it('accepts 3-char hex', () => {
    assert.equal(relativeLuminance('#fff'), 1);
    assert.equal(relativeLuminance('#000'), 0);
  });
  it('rejects invalid hex', () => {
    assert.throws(() => relativeLuminance('xyz'));
    assert.throws(() => relativeLuminance('#gg0000'));
  });
});

describe('contrastRatio', () => {
  it('black on white is 21:1', () => {
    assert.equal(contrastRatio('#000000', '#ffffff'), 21);
  });
  it('same color is 1:1', () => {
    assert.equal(contrastRatio('#ffffff', '#ffffff'), 1);
    assert.equal(contrastRatio('#808080', '#808080'), 1);
  });
  it('classic AA boundary #767676 on white is ~4.54', () => {
    const r = contrastRatio('#767676', '#ffffff');
    assert.ok(Math.abs(r - 4.54) < 0.05, `got ${r}`);
  });
  it('is symmetric', () => {
    assert.equal(contrastRatio('#ff0000', '#00ff00'), contrastRatio('#00ff00', '#ff0000'));
  });
});

describe('requiredRatio', () => {
  it('AA normal = 4.5', () => {
    assert.equal(requiredRatio(false, 'AA'), 4.5);
  });
  it('AA large = 3', () => {
    assert.equal(requiredRatio(true, 'AA'), 3);
  });
  it('AAA normal = 7', () => {
    assert.equal(requiredRatio(false, 'AAA'), 7);
  });
  it('AAA large = 4.5', () => {
    assert.equal(requiredRatio(true, 'AAA'), 4.5);
  });
  it('defaults to AA when level omitted', () => {
    assert.equal(requiredRatio(false), 4.5);
  });
});

describe('meetsThreshold', () => {
  it('AA normal: 4.5 passes, 4.49 fails', () => {
    assert.equal(meetsThreshold(4.5, false, 'AA'), true);
    assert.equal(meetsThreshold(4.49, false, 'AA'), false);
  });
  it('AA large: 3.0 passes, 2.99 fails', () => {
    assert.equal(meetsThreshold(3.0, true, 'AA'), true);
    assert.equal(meetsThreshold(2.99, true, 'AA'), false);
  });
  it('AAA normal: 7.0 passes, 6.99 fails', () => {
    assert.equal(meetsThreshold(7.0, false, 'AAA'), true);
    assert.equal(meetsThreshold(6.99, false, 'AAA'), false);
  });
});

describe('parseRgbString', () => {
  it('parses rgb()', () => {
    assert.deepEqual(parseRgbString('rgb(10, 20, 30)'), { r: 10, g: 20, b: 30 });
  });
  it('parses rgba()', () => {
    assert.deepEqual(parseRgbString('rgba(255, 0, 128, 0.5)'), { r: 255, g: 0, b: 128 });
  });
  it('handles whitespace', () => {
    assert.deepEqual(parseRgbString('rgb( 1 , 2 , 3 )'), { r: 1, g: 2, b: 3 });
  });
  it('rejects nonsense', () => {
    assert.throws(() => parseRgbString('blue'));
  });
});

// Tailwind v4 defines its palette in oklch(), so getComputedStyle reports
// "oklch(…)" on such pages; before 0.2.2 every one of those elements threw
// "Invalid rgb string" (`element`) or was silently skipped (`page`).
describe('parseRgbString — CSS Color 4 forms', () => {
  const hex = (c) => contrastCalc.cssColorToHex(c);
  it('parses oklch() to the sRGB Tailwind v4 publishes', () => {
    assert.equal(hex('oklch(0.707 0.165 254.624)'), '#51a2ff'); // blue-400
    assert.equal(hex('oklch(0.623 0.214 259.815)'), '#2b7fff'); // blue-500
  });
  it('accepts a percentage lightness, an alpha and "none"', () => {
    assert.equal(hex('oklch(70.7% 0.165 254.624 / 0.5)'), '#51a2ff');
    assert.equal(hex('oklch(1 0 none)'), '#ffffff');
    assert.equal(hex('oklch(0 0 0)'), '#000000');
  });
  it('parses oklab()', () => {
    assert.equal(hex('oklab(0.62796 0.22486 0.12585)'), '#ff0000');
  });
  it('parses modern space-separated rgb()', () => {
    assert.deepEqual(parseRgbString('rgb(10 20 30 / 0.5)'), { r: 10, g: 20, b: 30 });
    assert.deepEqual(parseRgbString('rgb(100% 0% 50%)'), { r: 255, g: 0, b: 128 });
  });
  it('parses color(srgb …)', () => {
    assert.deepEqual(parseRgbString('color(srgb 1 0.5 0 / 0.2)'), { r: 255, g: 128, b: 0 });
  });
  it('still rejects what it cannot convert', () => {
    assert.throws(() => parseRgbString('color(display-p3 1 0 0)'));
    assert.throws(() => parseRgbString('lab(50 20 30)'));
    assert.throws(() => parseRgbString('oklch(0.5 0.1)'));
  });
});

describe('cssColorToHex', () => {
  // axe-core reports violation colors as hex (Color.toHexString()), while
  // getComputedStyle yields rgb()/rgba() — both formats must be accepted.
  it('accepts 6-digit hex as reported by axe', () => {
    assert.equal(contrastCalc.cssColorToHex('#999999'), '#999999');
  });
  it('normalizes uppercase and 3-digit hex', () => {
    assert.equal(contrastCalc.cssColorToHex('#ABC'), '#aabbcc');
  });
  it('accepts rgb() as reported by getComputedStyle', () => {
    assert.equal(contrastCalc.cssColorToHex('rgb(153, 153, 153)'), '#999999');
  });
  it('accepts rgba()', () => {
    assert.equal(contrastCalc.cssColorToHex('rgba(255, 0, 128, 0.5)'), '#ff0080');
  });
  it('rejects nonsense', () => {
    assert.throws(() => contrastCalc.cssColorToHex('blue'));
    assert.throws(() => contrastCalc.cssColorToHex(null));
  });
});

describe('rgbToHex', () => {
  it('converts 0,0,0 to #000000', () => {
    assert.equal(rgbToHex(0, 0, 0), '#000000');
  });
  it('converts 255,255,255 to #ffffff', () => {
    assert.equal(rgbToHex(255, 255, 255), '#ffffff');
  });
  it('pads single hex digits', () => {
    assert.equal(rgbToHex(1, 2, 3), '#010203');
  });
  it('clamps out-of-range', () => {
    assert.equal(rgbToHex(300, -10, 128), '#ff0080');
  });
});
