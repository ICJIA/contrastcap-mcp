import { CONFIG } from '../config.js';
import { validateUrl } from '../utils/urlValidate.js';
import { validateSelector } from '../utils/selectorValidate.js';
import { withPage } from '../browser.js';
import { measureDrawnColors } from '../engine/drawnColors.js';
import { readElementMeta } from '../engine/elementMeta.js';
import {
  requiredRatio,
} from '../engine/contrastCalc.js';
import { suggestFix } from '../engine/colorSuggest.js';
import { isLargeText } from '../utils/largeText.js';
import { formatElementResult } from '../utils/formatResults.js';
import { withAuditTimeout, fadedNote, VARIES_NOTE } from './auditPage.js';

export async function checkElementContrast(params) {
  const level = params.level || CONFIG.DEFAULT_LEVEL;
  const selector = validateSelector(params.selector);

  const validated = await validateUrl(params.url);

  return withAuditTimeout(withPage(async (page) => {
    await page.goto(validated, {
      timeout: CONFIG.NAV_TIMEOUT,
      waitUntil: 'networkidle',
    }).catch(async (err) => {
      if (/Timeout/i.test(err.message || '')) {
        await page.goto(validated, { timeout: CONFIG.NAV_TIMEOUT, waitUntil: 'load' });
      } else {
        throw err;
      }
    });

    await validateUrl(page.url()); // post-redirect re-check

    const element = await page.$(selector);
    if (!element) throw new Error('Element not found');

    try {
      await element.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => {});
      const box = await element.boundingBox();
      if (!box || box.width * box.height < 4) {
        throw new Error('Element has zero size');
      }

      const meta = await readElementMeta(element);

      const fgPx = parseFloat(meta.fontSize);
      const large = isLargeText(fgPx, meta.fontWeight);
      const required = requiredRatio(large, level);

      const drawn = await measureDrawnColors(page, element, performance.now() + CONFIG.ELEMENT_TIMEOUT);
      if (!drawn) {
        throw new Error('The colors of this element could not be read: its text is covered or cut off, has no one color, or the page does not hold still');
      }
      const { ratio, foreground: fgHex, background: bgHex } = drawn;
      const pass = ratio >= required;

      const entry = {
        selector,
        text:        meta.text,
        ratio,
        required,
        pass,
        fontSize:    meta.fontSize,
        fontWeight:  meta.fontWeight,
        isLargeText: large,
        foreground:  fgHex,
        background:  bgHex,
        backgroundSource: drawn.highVariance ? 'pixel-sample-over-image' : 'pixel-sample',
      };
      if (!pass && drawn.faded) entry.note = fadedNote(drawn);
      else if (!pass) entry.suggestion = suggestFix(fgHex, bgHex, large, level);
      if (pass && (ratio < required + CONFIG.MARGINAL_DELTA)) {
        entry.note = `Ratio within ${CONFIG.MARGINAL_DELTA} of threshold — marginal.`;
      }
      if (drawn.highVariance && !entry.note) {
        entry.note = VARIES_NOTE;
      }

      return formatElementResult({ url: page.url(), wcagLevel: level, entry });
    } finally {
      await element.dispose().catch(() => {});
    }
  }));
}
