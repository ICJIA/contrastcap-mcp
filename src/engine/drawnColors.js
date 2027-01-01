// How a text is really drawn: its color and what lies behind it, read from
// pictures of the page. The method is that of a11yblick's scanner.
import sharp from 'sharp';
import { relativeLuminanceRgb, rgbToHex } from './contrastCalc.js';
import { CONFIG } from '../config.js';

const ratioOf = (one, two) => {
  const [a, b] = [relativeLuminanceRgb(...one), relativeLuminanceRgb(...two)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

/** A text taller than this many windows is not measured. */
const WINDOWS = 20;
/** Nor one with more colors round its letters, or more pieces in the window, than this. A page decides both, and may mean harm. */
const ROUND = 8;
const PIECES = 2000;
/** The time for the whole page is up: the element is left out, as one that cannot be measured. */
function inTime(until) {
  if (performance.now() >= until) throw new Error('the time for measuring contrast is up');
}

/**
 * Measure a text in the colors the page is really drawn with.
 *
 * Two pictures are taken with the text hidden: one of what lies behind it, and
 * one with the place of the words painted in the text's own color. Whatever
 * changes the text (opacity, a filter, a blend, a layer in front) changes the
 * paint in the same way, so the second picture holds the color the reader sees.
 * Every pixel behind the words is compared, and the lowest ratio counts.
 *
 * Returns null when nothing can be said: no text in sight, no one color, a page
 * that does not hold still, or more pieces than the limits allow.
 *
 * @returns {Promise<null | { ratio: number, foreground: string, background: string,
 *   highVariance: boolean, faded: string | null }>}
 *   `faded`: the color the style sheet would give there, when the text is drawn in another.
 */
export async function measureDrawnColors(page, element, until) {
  const view = page.viewportSize();
  if (!view) return null;
  // One that is not displayed would be waited for until the time is up.
  if (await element.evaluate((el) => el.getClientRects().length === 0)) return null;
  const facts = await element.evaluate(factsOf);
  if (!facts || facts.round.length > ROUND) return null;
  facts.round = [...new Map(facts.round.map((c) => [c.join(), c])).values()];
  const seen = { least: null, pixels: 0, sums: [0, 0, 0], squares: [0, 0, 0] };
  await element.evaluate(prepare);
  try {
    // In the middle of the window, where no bar fixed to an edge lies on it. A text taller than the window is read a window at a time.
    let top = await element.evaluate(bringIn);
    for (let n = 0; ; n++) {
      if (n === WINDOWS) return null;
      if (!(await look(page, element, facts, view, seen, until))) return null;
      const next = await element.evaluate((el, by) => {
        if (el.getBoundingClientRect().bottom <= innerHeight) return null;
        scrollBy({ top: by, behavior: 'instant' });
        return el.getBoundingClientRect().top;
      }, Math.floor(view.height * 0.8));
      if (next === null || next >= top) break;
      top = next;
    }
  } finally {
    await element.evaluate(putBack).catch(() => { /* element may have detached */ });
  }
  // Nothing of it can be seen: cut off, or behind something.
  if (!seen.least) return null;
  const { text, background } = seen.least;
  const deviation = (k) => Math.sqrt(Math.max(0, seen.squares[k] / seen.pixels - (seen.sums[k] / seen.pixels) ** 2));
  // What the color in the style sheet would come to there, if nothing else changed it.
  const [r, g, b, alpha] = facts.color;
  const plain = [r, g, b].map((v, k) => v * alpha + background[k] * (1 - alpha));
  return {
    ratio: ratioOf(text, background),
    foreground: rgbToHex(...text),
    background: rgbToHex(...background),
    highVariance: [0, 1, 2].some((k) => deviation(k) > CONFIG.VARIANCE_STDDEV),
    faded: plain.some((v, k) => Math.abs(v - text[k]) > 3) ? rgbToHex(...plain) : null,
  };
}

/** Read what the window shows of the words now. False when the page does not hold still. */
async function look(page, element, { paint, round }, view, seen, until) {
  inTime(until);
  const { words, rims } = await element.evaluate(placesOf);
  if (words.length > PIECES || rims.length > PIECES) return false;
  const shown = words.map(([l, t, r, b]) => [Math.max(0, Math.ceil(l)), Math.max(0, Math.ceil(t)), Math.min(view.width, Math.floor(r)), Math.min(view.height, Math.floor(b))]).filter(([l, t, r, b]) => r > l && b > t);
  if (shown.length === 0) return true;
  const edge = (k, of) => of(...shown.map((w) => w[k]));
  const [x0, y0] = [edge(0, Math.min), edge(1, Math.min)];
  const clip = { x: x0, y: y0, width: edge(2, Math.max) - x0, height: edge(3, Math.max) - y0 };
  const shot = async (color, control = false) => {
    inTime(until);
    await element.evaluate(paintWith, { color, control });
    const png = await page.screenshot({ clip, type: 'png', animations: 'disabled', caret: 'hide', timeout: Math.max(1, until - performance.now()) });
    const { data, info } = await sharp(png).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
    return { rgb: data, width: info.width, height: info.height };
  };
  const behind = await shot(null);
  const painted = await shot(paint);
  const { width, height } = behind;
  const at = (from, i) => [from.rgb[i * 3], from.rgb[i * 3 + 1], from.rgb[i * 3 + 2]];
  const key = (from, i) => (from.rgb[i * 3] << 16) | (from.rgb[i * 3 + 1] << 8) | from.rgb[i * 3 + 2];

  // The pixels behind the words, once each; not those on the rim of the element's own box, which the paint covers in part.
  const wanted = new Uint8Array(width * height);
  const each = ([l, t, r, b], mark) => {
    for (let y = Math.max(0, t - y0); y < Math.min(height, b - y0); y++) wanted.fill(mark, y * width + Math.min(width, Math.max(0, l - x0)), y * width + Math.min(width, Math.max(0, r - x0)));
  };
  for (const box of shown) {
    inTime(until);
    each(box, 1);
  }
  for (const [out, inner] of rims) {
    inTime(until);
    const [l, t, r, b] = [Math.floor(out[0]) - 1, Math.floor(out[1]) - 1, Math.ceil(out[2]) + 1, Math.ceil(out[3]) + 1];
    const [il, it, ir, ib] = [Math.ceil(inner[0]), Math.ceil(inner[1]), Math.floor(inner[2]), Math.floor(inner[3])];
    for (const rim of [[l, t, r, it], [l, ib, r, b], [l, t, il, b], [ir, t, r, b]]) each(rim, 0);
  }

  // Where the pictures differ from one place to the next, something may lie
  // over the words, or cut them off. Black and white paint tell how much of
  // the paint comes through at each pixel.
  const one = wanted.indexOf(1);
  if (one < 0) return true;
  let plain = key(behind, one) !== key(painted, one);
  for (let i = one; plain && i < wanted.length; i++) if (wanted[i] && (key(behind, i) !== key(behind, one) || key(painted, i) !== key(painted, one))) plain = false;
  if (!plain) {
    const dark = await shot('#000', true);
    const light = await shot('#fff', true);
    // Red, green and blue apart: letters are smoothed in each by itself on
    // some machines (Linux), so the edge of one can cover the red of a pixel
    // and leave its blue clear. Each is compared with the most that comes
    // through of it anywhere; one that hardly comes through says nothing.
    const through = (i, k) => Math.max(0, light.rgb[i * 3 + k] - dark.rgb[i * 3 + k]);
    const most = [0, 0, 0];
    for (let i = 0; i < wanted.length; i++) for (const k of [0, 1, 2]) most[k] = Math.max(most[k], through(i, k));
    const telling = [0, 1, 2].filter((k) => most[k] >= 3 && most[k] >= Math.max(...most) / 4);
    // Next to none in any: cut off or covered (0). Clear in all (2). Covered
    // in part (1), with a pixel that is clear or covered no more than two
    // away: the soft edge of what lies there, or a sliver of it. Covered in
    // part and further in than that, the words are faded by what lies over
    // them, and it counts.
    const state = new Uint8Array(width * height);
    for (let i = 0; i < state.length; i++) {
      if (telling.every((k) => through(i, k) < most[k] / 20)) continue;
      state[i] = telling.every((k) => through(i, k) >= Math.min(most[k] * 0.95, most[k] - 2)) ? 2 : 1;
    }
    for (let i = 0; i < wanted.length; i++) {
      if (i % 4096 === 0) inTime(until);
      if (!wanted[i] || state[i] === 2) continue;
      if (state[i] === 0) wanted[i] = 0;
      const [column, row] = [i % width, Math.floor(i / width)];
      for (let y = Math.max(0, row - 2); wanted[i] && y <= Math.min(height - 1, row + 2); y++) for (let x = Math.max(0, column - 2); x <= Math.min(width - 1, column + 2); x++) if (state[y * width + x] !== 1) wanted[i] = 0;
    }
  }

  let first = -1;
  let varies = false;
  let least = seen.least?.ratio ?? Infinity;
  const known = new Map();
  for (let i = 0; i < wanted.length; i++) {
    if (i % 4096 === 0) inTime(until);
    if (!wanted[i]) continue;
    const back = key(behind, i);
    const front = key(painted, i);
    if (first < 0) first = i;
    else if (back !== key(behind, first) || front !== key(painted, first)) varies = true;
    const pair = front * 0x1000000 + back;
    let ratio = known.get(pair);
    if (ratio === undefined) {
      // An outline or a shadow stands next to the letters too: the lowest counts, so that neither can make a text look better than it is.
      const text = at(painted, i);
      const ground = at(behind, i);
      const all = [ground, ...round.map(([r, g, b, alpha]) => [r, g, b].map((v, k) => Math.round(v * alpha + ground[k] * (1 - alpha))))].map((background) => ({ ratio: ratioOf(text, background), text, background }));
      const worst = all.reduce((x, y) => (y.ratio < x.ratio ? y : x));
      known.set(pair, (ratio = worst.ratio));
      if (ratio < least) {
        least = ratio;
        seen.least = worst;
      }
    }
    seen.pixels++;
    for (const k of [0, 1, 2]) {
      const v = behind.rgb[i * 3 + k];
      seen.sums[k] += v;
      seen.squares[k] += v * v;
    }
  }
  if (!varies) return true;
  // The two pictures were taken one after the other. If what lies behind moves, they do not belong together.
  const again = await shot(null);
  // A step or two of 255 is the browser drawing the same thing again, not movement.
  for (let i = 0; i < wanted.length; i++) if (wanted[i] && [0, 1, 2].some((k) => Math.abs(behind.rgb[i * 3 + k] - again.rgb[i * 3 + k]) > 3)) return false;
  return true;
}

// ---- These run in the page, each by itself: they can use nothing from here.

function factsOf(el) {
  const style = getComputedStyle(el);
  const rect = el.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1 || style.visibility === 'hidden' || style.display === 'none') return null;
  // The canvas turns any color the browser can write (oklch, color-mix)
  // into red, green, blue and alpha.
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  const read = (color) => {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    // `getImageData` has already undone the alpha.
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    return [r ?? 0, g ?? 0, b ?? 0, (a ?? 0) / 255];
  };
  // Text in an SVG is painted with `fill`, not `color`; other text with `-webkit-text-fill-color`, which is `color` unless a page sets it.
  const svgText = el instanceof SVGElement;
  const paint = svgText ? style.fill : style.webkitTextFillColor || style.color;
  // A see-through fill would be laid on twice where the painted letters overlap.
  if (svgText && (style.fill === 'none' || !/^(rgb|color|ok|#|[a-z]+$)/i.test(style.fill) || Number(style.fillOpacity) !== 1)) return null;
  const color = read(paint);
  const alpha = color[3];
  if (alpha === 0 || (svgText && alpha < 1)) return null;
  const around = [];
  if (svgText ? style.stroke !== 'none' && parseFloat(style.strokeWidth) > 0 : parseFloat(style.webkitTextStrokeWidth) > 0) around.push(svgText ? style.stroke : style.webkitTextStrokeColor);
  // The color comes first in each shadow as the browser writes it.
  if (style.textShadow !== 'none') for (const [, color] of style.textShadow.matchAll(/(?:^|,\s*)([a-z-]+\([^()]*(?:\([^()]*\)[^()]*)*\)|#\w+|[a-z]+)/gi)) around.push(color);
  const round = around.map(read).filter((c) => c[3] > 0 && c.some((v, k) => k < 3 && Math.abs(v - color[k]) > 3));
  return { paint, color, round, fontPx: parseFloat(style.fontSize) || 16, weight: Number(style.fontWeight) || 400 };
}

/** Hide the element's own text and its descendants', and the lines under it. What each had in its `style` is kept, and put back exactly. */
function prepare(el) {
  if (el instanceof SVGTextContentElement) {
    // A rectangle where the words are, faded by what fades them.
    const text = el;
    const whole = text.closest('text') ?? text;
    const box = text.getBBox();
    const plate = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    for (const [name, value] of Object.entries({ x: box.x - 2, y: box.y - 2, width: box.width + 4, height: box.height + 4 })) plate.setAttribute(name, String(value));
    const looks = getComputedStyle(whole);
    let opacity = 1;
    for (let up = text; up; up = up === whole ? null : up.parentElement) opacity *= Number(getComputedStyle(up).opacity);
    const given = { all: 'initial', fill: 'transparent', stroke: 'none', opacity: String(opacity), filter: looks.filter, transform: looks.transform, 'transform-origin': looks.transformOrigin, 'transform-box': looks.transformBox, 'clip-path': looks.clipPath, 'mix-blend-mode': looks.mixBlendMode, visibility: 'visible', display: 'inline' };
    for (const [name, value] of Object.entries(given)) plate.style.setProperty(name, value, 'important');
    for (const name of ['x', 'y', 'width', 'height']) plate.style.setProperty(name, `${plate.getAttribute(name)}px`, 'important');
    plate.dataset.blend = looks.mixBlendMode;
    whole.before(plate);
    el.__plate = plate;
  }
  const inside = [el, ...el.querySelectorAll('*')];
  const around = [];
  for (let up = el.parentElement; up; up = up.parentElement) if (getComputedStyle(up).textDecorationLine !== 'none') around.push(up);
  el.__was = [...inside, ...around].map((n) => [n, n.getAttribute('style'), n.style.cssText]);
  for (const n of inside) {
    n.style.setProperty('transition', 'none', 'important');
    // The handle in the corner of a text field is not behind its words.
    if (n.matches('textarea')) n.style.setProperty('resize', 'none', 'important');
    for (const prop of ['color', '-webkit-text-fill-color', '-webkit-text-stroke-color', 'text-decoration-color']) n.style.setProperty(prop, 'transparent', 'important');
    n.style.setProperty('text-shadow', 'none', 'important');
    // SVG text is painted with fill and stroke: hidden too, on text elements only. A shape behind the text is background.
    if (n instanceof SVGTextContentElement) for (const prop of ['fill', 'stroke']) n.style.setProperty(prop, 'transparent', 'important');
  }
  for (const n of around) {
    n.style.setProperty('transition', 'none', 'important');
    n.style.setProperty('text-decoration-color', 'transparent', 'important');
  }
}

function putBack(el) {
  const plated = el;
  plated.__plate?.remove();
  delete plated.__plate;
  const kept = el.__was ?? [];
  // The colors first, with no transition to them, and then the rest. By way of
  // `cssText`: a page's Content-Security-Policy can forbid `setAttribute` here,
  // and its text would stay hidden.
  for (const [n, , css] of kept) n.style.cssText = `${css};transition:none!important`;
  void el.offsetWidth;
  getComputedStyle(el).color;
  for (const [n, style, css] of kept) {
    n.style.cssText = css;
    if (style === null) n.removeAttribute('style');
    // Written another way than the browser writes it, or refused by that policy.
    else if (n.getAttribute('style') !== style) n.setAttribute('style', style);
  }
  delete el.__was;
}

/** Bring it into the window: its middle, or its top when it is taller. Returns where its top is then. */
function bringIn(el) {
  el.scrollIntoView({ block: el.getBoundingClientRect().height > innerHeight ? 'start' : 'center', inline: 'center', behavior: 'instant' });
  return el.getBoundingClientRect().top;
}

/** Paint the place of the words, over the element's own background and under everything that lies over its text; null takes the paint away. */
function paintWith(el, { color, control }) {
  const svg = el instanceof SVGElement;
  // A shadow, because it leaves the element's own background where it is; for a text in an SVG, which has none, the plate put under it.
  const plate = el.__plate;
  const field = el.matches('select, input, textarea, button');
  if (svg) plate?.style.setProperty('fill', color ?? 'transparent', 'important');
  else if (color === null) el.style.removeProperty('box-shadow');
  else el.style.setProperty('box-shadow', `inset 0 0 0 9999px ${color}${field ? '' : `, 0 0 0 9999px ${color}`}`, 'important');
  // The control asks only whether the place can be seen: a blend can take black and white away as it takes the text.
  const kept = el;
  if (svg) plate?.style.setProperty('mix-blend-mode', control ? 'normal' : (plate.dataset.blend ?? 'normal'), 'important');
  else if (control && getComputedStyle(el).mixBlendMode !== 'normal') {
    kept.__blend = [el.style.getPropertyValue('mix-blend-mode'), el.style.getPropertyPriority('mix-blend-mode')];
    el.style.setProperty('mix-blend-mode', 'normal', 'important');
  } else if (!control && kept.__blend) {
    el.style.setProperty('mix-blend-mode', ...kept.__blend);
    delete kept.__blend;
  }
}

function placesOf(el) {
  const style = getComputedStyle(el);
  const px = (value) => parseFloat(value) || 0;
  const edges = (r) => [r.left, r.top, r.right, r.bottom];
  const svg = el instanceof SVGElement;
  const border = [px(style.borderLeftWidth), px(style.borderTopWidth), px(style.borderRightWidth), px(style.borderBottomWidth)];
  const rims = svg ? [] : [...el.getClientRects()].map((r) => [edges(r), [r.left + border[0], r.top + border[1], r.right - border[2], r.bottom - border[3]]]);
  // The words of a menu or a field stand inside its padding. An icon drawn
  // in the padding (the arrow of a menu) is beside them, not behind them.
  if (el.matches('select, input, textarea')) {
    const r = el.getBoundingClientRect();
    const inner = [r.left + border[0] + px(style.paddingLeft), r.top + border[1] + px(style.paddingTop), r.left + border[0] + el.clientWidth - px(style.paddingRight), r.top + border[1] + el.clientHeight - px(style.paddingBottom)]; // without a scroll bar
    return { words: inner[2] - inner[0] >= 1 && inner[3] - inner[1] >= 1 ? [inner] : [edges(r)], rims: [] };
  }
  const words = [];
  for (const node of el.childNodes) {
    if (node.nodeType !== Node.TEXT_NODE || !node.nodeValue?.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) if (r.width >= 1 && r.height >= 1) words.push(edges(r));
  }
  return { words: words.length ? words : [edges(el.getBoundingClientRect())], rims };
}
