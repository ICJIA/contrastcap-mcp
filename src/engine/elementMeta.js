// Read an element's text color and font metrics in the browser.
//
// getComputedStyle() returns colors in whatever space they were authored in:
// a page styled with Tailwind v4 (oklch palette), color-mix(), lab() or
// color(display-p3 …) reports e.g. "oklch(0.707 0.165 254.624)", which the
// rgb() parser cannot read. Painting the color onto a 1×1 sRGB canvas and
// reading the pixel back lets the browser do the conversion (including gamut
// mapping), so the value we measure is the sRGB color that is actually drawn.

/**
 * @param {import('playwright').ElementHandle} element
 * @returns {Promise<{ color: string, fontSize: string, fontWeight: string, text: string }>}
 *   `color` is always "rgb(r, g, b)" or "rgba(r, g, b, a)".
 */
export async function readElementMeta(element) {
  return element.evaluate((el) => {
    const cs = getComputedStyle(el);
    // Text in an SVG is painted with `fill`; `color` has no effect on it.
    let color = el instanceof SVGTextContentElement ? cs.fill : cs.color;
    // No fill, or a gradient or pattern: there is no one color to measure.
    // Returned as it is, so the caller reports the element as not measured.
    const unpainted = el instanceof SVGTextContentElement && (color === 'none' || /url\(/i.test(color));
    if (!unpainted && !/^rgba?\(\s*[\d.]+\s*,/i.test(color)) {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
        color = a === 255
          ? `rgb(${r}, ${g}, ${b})`
          : `rgba(${r}, ${g}, ${b}, ${+(a / 255).toFixed(3)})`;
      } catch {
        // Leave the original string; parseRgbString's own fallbacks
        // (modern rgb(), color(srgb), oklab(), oklch()) get a second try.
      }
    }
    return {
      color,
      fontSize:   cs.fontSize,   // always resolved to "NNpx"
      fontWeight: cs.fontWeight,
      text:       (el.textContent || '').trim(),
    };
  });
}
