import { CONFIG, log } from '../config.js';
import { validateUrl } from '../utils/urlValidate.js';
import { withPage } from '../browser.js';
import { runContrastAudit, selectorFromNode, axeColors } from '../engine/axeRunner.js';
import { measureDrawnColors } from '../engine/drawnColors.js';
import { readElementMeta } from '../engine/elementMeta.js';
import {
  contrastRatio,
  requiredRatio,
  cssColorToHex,
} from '../engine/contrastCalc.js';
import { suggestFix } from '../engine/colorSuggest.js';
import { isLargeText } from '../utils/largeText.js';
import { raceWithTimeout } from '../utils/raceWithTimeout.js';

function withinMarginalDelta(ratio, required) {
  return ratio < required + CONFIG.MARGINAL_DELTA && ratio >= required;
}


export const VARIES_NOTE = 'The background varies behind the text. The ratio is the lowest of all its pixels.';
export const fadedNote = ({ faded, foreground }) =>
  `The style sheet gives ${faded}, but the text is drawn as ${foreground}: its opacity, a filter, a blend or something in front of it changes it. Fix that, rather than the color.`;

/**
 * Resolve a single axe `incomplete` node via pixel sampling.
 * Returns one of: { kind: 'pass' | 'fail' | 'warning' | 'skipped', entry? }
 */
async function resolveIncomplete(page, node, level, until) {
  const selector = selectorFromNode(node);
  if (!selector || Array.isArray(node.target[0])) {
    // Nested context (shadow DOM or iframe) — we can't reach it via page.$()
    return { kind: 'skipped', reason: 'unreachable selector (shadow DOM or iframe)' };
  }

  let element;
  try { element = await page.$(selector); } catch { element = null; }
  if (!element) return { kind: 'skipped', reason: 'element not found' };

  try {
    await element.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => { /* ignore */ });

    const box = await element.boundingBox();
    if (!box || box.width * box.height < 4) {
      return { kind: 'skipped', reason: 'zero-size element' };
    }

    const meta = await readElementMeta(element);
    const fgPx = parseFloat(meta.fontSize);
    const large = isLargeText(fgPx, meta.fontWeight);
    const required = requiredRatio(large, level);

    const drawn = await measureDrawnColors(page, element, until);
    if (!drawn) return { kind: 'skipped', reason: 'its colors could not be read' };
    const { ratio, foreground: fgHex, background: bgHex } = drawn;

    const passes = ratio >= required;
    const marginal = !passes ? false : withinMarginalDelta(ratio, required);

    const base = {
      selector,
      text:         meta.text,
      ratio,
      required,
      level,
      fontSize:     meta.fontSize,
      fontWeight:   meta.fontWeight,
      isLargeText:  large,
      foreground:   fgHex,
      background:   bgHex,
      backgroundSource: drawn.highVariance ? 'pixel-sample-over-image' : 'pixel-sample',
    };

    if (!passes) {
      // A new color would be faded like the present one: none is suggested then.
      if (drawn.faded) base.note = fadedNote(drawn);
      else base.suggestion = suggestFix(fgHex, bgHex, large, level);
      return { kind: 'fail', entry: base };
    }

    // Passes — but mark warning if marginal or over high-variance background.
    if (marginal || drawn.highVariance) {
      const notes = [];
      if (marginal) notes.push(`Ratio within ${CONFIG.MARGINAL_DELTA} of threshold — marginal.`);
      if (drawn.highVariance) notes.push(VARIES_NOTE);
      base.note = notes.join(' ');
      return { kind: 'warning', entry: base };
    }
    return { kind: 'pass' };
  } finally {
    await element.dispose().catch(() => {});
  }
}

function buildFailureFromViolation(node, level) {
  const selector = selectorFromNode(node);
  if (!selector) return null;
  const colors = axeColors(node);
  if (!colors || !colors.fgColor || !colors.bgColor) return null;

  const fgHex = cssColorToHex(colors.fgColor);
  const bgHex = cssColorToHex(colors.bgColor);

  const fgPx = parseFloat(colors.fontSize || '16');
  const fontWeight = colors.fontWeight || '400';
  const large = isLargeText(fgPx, fontWeight);
  const required = typeof colors.expectedContrastRatio === 'number'
    ? colors.expectedContrastRatio
    : requiredRatio(large, level);
  const ratio = typeof colors.contrastRatio === 'number'
    ? colors.contrastRatio
    : contrastRatio(fgHex, bgHex);

  return {
    selector,
    text: '',
    ratio,
    required,
    level,
    fontSize:   colors.fontSize,
    fontWeight: fontWeight,
    isLargeText: large,
    foreground: fgHex,
    background: bgHex,
    backgroundSource: 'computed',
    suggestion: suggestFix(fgHex, bgHex, large, level),
  };
}

/**
 * Run the full page-level audit pipeline and return aggregate counts + entries.
 *
 * @param {string} url
 * @param {'AA'|'AAA'} level
 * @returns {Promise<{ finalUrl, axePassCount, resolvedPassCount, failures, warnings, skippedCount }>}
 */
export async function auditPage(url, level) {
  const validated = await validateUrl(url);

  return withPage(async (page) => {
    await page.goto(validated, {
      timeout: CONFIG.NAV_TIMEOUT,
      waitUntil: 'networkidle',
    }).catch(async (err) => {
      // networkidle can be flaky on long-polling pages — fall back to 'load'
      if (/Timeout/i.test(err.message || '')) {
        await page.goto(validated, { timeout: CONFIG.NAV_TIMEOUT, waitUntil: 'load' });
      } else {
        throw err;
      }
    });

    // Post-redirect SSRF guard.
    await validateUrl(page.url());

    const { violations, incomplete, passes } = await runContrastAudit(page, level);

    // Only trust an axe "pass" that carries a computed ratio. The enhanced
    // (AAA) rule files elements whose background it cannot determine under
    // `passes` with contrastRatio: null — the AA rule marks the same
    // elements `incomplete` — so ratio-less passes go through pixel
    // resolution like any other needs-review node.
    const indeterminate = passes.filter(
      (n) => typeof axeColors(n)?.contrastRatio !== 'number'
    );
    const axePassCount = passes.length - indeterminate.length;
    const needsResolution = [...incomplete, ...indeterminate];

    // Fill in text snippets for violations so failure entries are readable.
    // A single malformed node must not kill the audit — count it as skipped.
    const failures = [];
    let skippedCount = 0;
    for (const node of violations) {
      let entry;
      try {
        entry = buildFailureFromViolation(node, level);
      } catch (err) {
        log('debug', `violation node skipped: ${err.message}`);
        skippedCount++;
        continue;
      }
      if (!entry) continue;
      try {
        const el = await page.$(entry.selector);
        if (el) {
          const txt = await el.evaluate((e) => (e.textContent || '').trim());
          entry.text = txt;
          await el.dispose().catch(() => {});
        }
      } catch { /* ignore */ }
      failures.push(entry);
    }

    const warnings = [];
    let resolvedPassCount = 0;
    let processed = 0;

    for (const node of needsResolution) {
      if (processed >= CONFIG.MAX_ELEMENTS) {
        skippedCount++;
        continue;
      }
      processed++;

      let result;
      try {
        result = await raceWithTimeout(
          // The measurement keeps to the time itself, and puts the page back.
          // The race is for a page that no longer answers.
          resolveIncomplete(page, node, level, performance.now() + CONFIG.ELEMENT_TIMEOUT),
          CONFIG.ELEMENT_TIMEOUT + 2000,
          'element timeout',
        );
      } catch (err) {
        log('debug', `element timeout/error: ${err.message}`);
        skippedCount++;
        continue;
      }

      if (result.kind === 'pass') resolvedPassCount++;
      else if (result.kind === 'fail') failures.push(result.entry);
      else if (result.kind === 'warning') warnings.push(result.entry);
      else skippedCount++;
    }

    return {
      finalUrl: page.url(),
      axePassCount,
      resolvedPassCount,
      failures,
      warnings,
      skippedCount,
    };
  });
}

// ─── Audit timeout wrapper ────────────────────────────────────────

export function withAuditTimeout(promise, label = 'Audit') {
  return raceWithTimeout(promise, CONFIG.AUDIT_TIMEOUT, `${label} timed out`);
}
