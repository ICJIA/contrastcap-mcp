// WCAG 2.1 relative luminance and contrast ratio math.

function parseHex(hex) {
  if (typeof hex !== 'string') throw new Error('Invalid hex color');
  let h = hex.trim();
  if (h.startsWith('#')) h = h.slice(1);
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  if (h.length !== 6 || !/^[0-9a-f]{6}$/i.test(h)) throw new Error('Invalid hex color');
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}

function channelLum(c255) {
  const c = c255 / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex) {
  const { r, g, b } = parseHex(hex);
  return 0.2126 * channelLum(r) + 0.7152 * channelLum(g) + 0.0722 * channelLum(b);
}

export function relativeLuminanceRgb(r, g, b) {
  return 0.2126 * channelLum(r) + 0.7152 * channelLum(g) + 0.0722 * channelLum(b);
}

export function contrastRatio(hex1, hex2) {
  const L1 = relativeLuminance(hex1);
  const L2 = relativeLuminance(hex2);
  const lighter = Math.max(L1, L2);
  const darker  = Math.min(L1, L2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function requiredRatio(isLargeText, level = 'AA') {
  if (level === 'AAA') return isLargeText ? 4.5 : 7;
  return isLargeText ? 3 : 4.5; // AA
}

export function meetsThreshold(ratio, isLargeText, level = 'AA') {
  return ratio >= requiredRatio(isLargeText, level);
}

// Parse a CSS color as reported by getComputedStyle → { r, g, b } with 0-255
// channels (alpha is ignored, as before). Accepts:
//   rgb(10, 20, 30) / rgba(10, 20, 30, 0.5)      legacy comma syntax
//   rgb(10 20 30 / 0.5), rgb(4% 8% 12%)           modern space syntax
//   color(srgb 0.1 0.2 0.3 / 0.5)                 what Chrome gives for color-mix() in sRGB
//   oklab(0.63 0.22 0.13), oklch(70.7% 0.165 254.6 / 0.5)
// The oklab/oklch forms matter because Tailwind v4 defines its palette in
// oklch, so getComputedStyle reports e.g. "oklch(0.707 0.165 254.624)".
// The browser-side canvas conversion (engine/elementMeta.js) normally turns
// such colors into rgb() before they reach us; this is the fallback.
export function parseRgbString(str) {
  if (typeof str !== 'string') throw new Error('Invalid rgb string');
  const s = str.trim();

  const legacy = s.match(/^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i);
  if (legacy) {
    return {
      r: Math.round(parseFloat(legacy[1])),
      g: Math.round(parseFloat(legacy[2])),
      b: Math.round(parseFloat(legacy[3])),
    };
  }

  const fn = s.match(/^([a-z]+)\(\s*([^)]*)\)$/i);
  if (!fn) throw new Error('Invalid rgb string');
  const name = fn[1].toLowerCase();
  // Channels before an optional "/ alpha"; "none" counts as 0 (CSS Color 4).
  const parts = fn[2].split('/')[0].trim().split(/\s+/);

  if (name === 'rgb' || name === 'rgba') {
    if (parts.length !== 3) throw new Error('Invalid rgb string');
    const [r, g, b] = parts.map(p => channel(p, 255));
    return { r: clamp255(r), g: clamp255(g), b: clamp255(b) };
  }

  if (name === 'color') {
    const space = (parts.shift() || '').toLowerCase();
    if (space !== 'srgb' || parts.length !== 3) throw new Error('Invalid rgb string');
    const [r, g, b] = parts.map(p => channel(p, 1));
    return { r: clamp255(r * 255), g: clamp255(g * 255), b: clamp255(b * 255) };
  }

  if (name === 'oklab' || name === 'oklch') {
    if (parts.length !== 3) throw new Error('Invalid rgb string');
    const L = channel(parts[0], 1);
    let a, b;
    if (name === 'oklab') {
      a = channel(parts[1], 0.4);
      b = channel(parts[2], 0.4);
    } else {
      const C = channel(parts[1], 0.4);
      const h = (parseNumber(parts[2]) * Math.PI) / 180;
      a = C * Math.cos(h);
      b = C * Math.sin(h);
    }
    return oklabToRgb255(L, a, b);
  }

  throw new Error('Invalid rgb string');
}

function parseNumber(tok) {
  if (tok.toLowerCase() === 'none') return 0;
  const n = parseFloat(tok.replace(/deg$/i, ''));
  if (!Number.isFinite(n)) throw new Error('Invalid rgb string');
  return n;
}

// A channel value; a percentage is scaled so that 100% = `full`.
function channel(tok, full) {
  if (tok.endsWith('%')) return (parseNumber(tok.slice(0, -1)) / 100) * full;
  return parseNumber(tok);
}

function clamp255(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

// OKLab → sRGB (Björn Ottosson's reference matrices), clipped to the sRGB gamut.
function oklabToRgb255(L, a, b) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
  const lin = [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
  const enc = (x) => {
    const c = Math.max(0, Math.min(1, x));
    return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  };
  const [r, g, bl] = lin.map(x => clamp255(enc(x) * 255));
  return { r, g, b: bl };
}

export function rgbToHex(r, g, b) {
  const clamp = v => Math.max(0, Math.min(255, Math.round(v)));
  const h = v => clamp(v).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

// Normalize a CSS color to "#rrggbb". Accepts hex (axe-core reports violation
// colors via Color.toHexString()) and anything parseRgbString reads
// (getComputedStyle: rgb()/rgba(), color(srgb), oklab(), oklch()).
export function cssColorToHex(str) {
  if (typeof str === 'string' && str.trim().startsWith('#')) {
    const { r, g, b } = parseHex(str);
    return rgbToHex(r, g, b);
  }
  const { r, g, b } = parseRgbString(str);
  return rgbToHex(r, g, b);
}
