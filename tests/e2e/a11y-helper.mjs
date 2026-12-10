import fs from 'node:fs';
import path from 'node:path';
import axe from 'axe-core';

// WCAG 2.1 level A + AA rule tags. Never narrow these down: the whole point of
// this suite is to fail the build when the UI regresses.
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const MAX_LINES = 200;
const MAX_NODES_PER_RULE = 12;
const MAX_FAILURE_SUMMARY_LINES = 3;

const reportState = { results: [] };

export function resetA11yReport() {
  reportState.results = [];
}

function recordResult(context, url, violations, auditedElements) {
  reportState.results.push({ context, url, auditedElements, violations });
}

export async function settleAnimations(page, timeout = 3000) {
  // Wait for in-flight CSS transitions/animations to finish so axe never samples a
  // half-blended frame (a fade-in or a theme transition makes contrast ratios read low).
  // Bounded on purpose: if a finite-looking animation never settles, fail loudly instead of
  // auditing a moving page or hanging CI.
  const describeStuck = () =>
    page
      .evaluate(() => {
        if (typeof document.getAnimations !== 'function') return [];
        return document
          .getAnimations()
          .filter((animation) => {
            if (animation.playState !== 'running' && animation.playState !== 'pending') return false;
            const timing = animation.effect && animation.effect.getTiming ? animation.effect.getTiming() : null;
            return !timing || timing.iterations !== Infinity;
          })
          .map((animation) => {
            const timing = animation.effect && animation.effect.getTiming ? animation.effect.getTiming() : {};
            return `${animation.constructor?.name || 'Animation'}(duration=${timing.duration}, iterations=${timing.iterations})`;
          });
      })
      .catch(() => []);

  const settle = async (budgetMs, attempt) => {
    try {
      await page.waitForFunction(
        () => {
          if (typeof document.getAnimations !== 'function') return true;
          const running = document.getAnimations().filter((animation) => {
            if (animation.playState !== 'running' && animation.playState !== 'pending') return false;
            const timing = animation.effect && animation.effect.getTiming ? animation.effect.getTiming() : null;
            // Looping decorative animations (pulse/spin) never finish; waiting on them would
            // stall every audit, so only finite transitions are treated as unsettled.
            return !timing || timing.iterations !== Infinity;
          });
          return running.length === 0;
        },
        undefined,
        { timeout: Math.max(100, budgetMs), polling: 25 },
      );
    } catch {
      const stuck = await describeStuck();
      throw new Error(
        `settleAnimations: ${stuck.length || 'unknown'} finite animation(s) still running after ${timeout}ms` +
          `${stuck.length ? ` (${stuck.slice(0, 5).join(', ')})` : ''} during ${attempt} check — ` +
          'refusing to audit a page that is still moving',
      );
    }
  };

  await settle(Math.floor(timeout / 2), 'pre-paint');
  // Two animation frames so the settled state has actually painted.
  await page.evaluate(
    () => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
    }),
  );
  await settle(Math.floor(timeout / 2), 'post-paint');
}

export async function injectAxe(page) {
  const alreadyInjected = await page.evaluate(
    () => Boolean(window.axe && typeof window.axe.run === 'function'),
  );
  if (alreadyInjected) return false;
  await page.addScriptTag({ content: axe.source });
  return true;
}

export async function runAxeAudit(page, options = {}) {
  const { contextName, include, exclude } = options;
  const context = contextName || include || 'document';
  await settleAnimations(page);
  await injectAxe(page);

  const matchedElements = await page.evaluate(
    (selector) => (selector ? document.querySelectorAll(selector).length : document.querySelectorAll('body').length),
    include || null,
  );
  if (include && matchedElements === 0) {
    throw new Error(
      `a11y audit scope "${include}" matches no element for context "${context}" — ` +
        'refusing to report a vacuous pass after a selector or markup rename',
    );
  }

  const violations = await page.evaluate(
    async ({ includeSel, excludeSel, tags }) => {
      const runOptions = {
        runOnly: { type: 'tag', values: tags },
        resultTypes: ['violations'],
      };
      let target = document;
      if (includeSel) {
        target = { include: [[includeSel]] };
        if (excludeSel) target.exclude = [[excludeSel]];
      } else if (excludeSel) {
        target = { exclude: [[excludeSel]] };
      }

      const axeResults = await window.axe.run(target, runOptions);
      return (axeResults.violations || []).map((violation) => ({
        id: violation.id,
        impact: violation.impact || 'unknown',
        help: violation.help,
        helpUrl: violation.helpUrl,
        tags: violation.tags || [],
        nodes: (violation.nodes || []).map((node) => ({
          target: (node.target || [])
            .map((entry) => (Array.isArray(entry) ? entry.join(' ') : String(entry)))
            .join(' >> '),
          html: (node.html || '').slice(0, 300),
          failureSummary: node.failureSummary || '',
        })),
      }));
    },
    { includeSel: include || null, excludeSel: exclude || null, tags: AXE_TAGS },
  );

  const results = violations.map((violation) => ({ context, ...violation }));
  let url = '';
  try {
    url = page.url();
  } catch {
    url = '';
  }
  recordResult(context, url, results, matchedElements);
  return results;
}

export function formatViolations(results) {
  const lines = [];
  for (const violation of results || []) {
    lines.push(`[${violation.context}] ${violation.impact} ${violation.id} — ${violation.help}`);
    const shown = violation.nodes.slice(0, MAX_NODES_PER_RULE);
    for (const node of shown) {
      lines.push(`  ${node.target}`);
      const summaryLines = (node.failureSummary || '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, MAX_FAILURE_SUMMARY_LINES);
      for (const line of summaryLines) lines.push(`    ${line}`);
    }
    if (violation.nodes.length > shown.length) {
      lines.push(`  ... ${violation.nodes.length - shown.length} more node(s) omitted`);
    }
    if (lines.length >= MAX_LINES) {
      lines.push(`... output truncated at ${MAX_LINES} lines; see the JSON report for the full list`);
      break;
    }
  }
  return lines.join('\n');
}

export function assertNoViolations(results, contextName) {
  if (!results || results.length === 0) return;
  throw new Error(`Accessibility violations in ${contextName}\n${formatViolations(results)}`);
}

export async function auditFocusOrder(page, options = {}) {
  const { containerSelector, expectedOrder = [], maxTabs } = options;
  const limit = maxTabs || (expectedOrder.length ? expectedOrder.length + 2 : 60);

  const setup = await page.evaluate((selector) => {
    const container = selector ? document.querySelector(selector) : document.body;
    if (!container) return { ok: false, reason: `container not found: ${selector}` };

    const active = document.activeElement;
    if (active && typeof active.blur === 'function') active.blur();

    const focusableSelector =
      'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
    const baseline = new Map();
    for (const el of document.querySelectorAll(focusableSelector)) {
      baseline.set(el, getComputedStyle(el).borderColor);
    }
    window.__a11yFocusBaseline = baseline;

    // Blurring keeps the sequential focus navigation start point on the element that
    // had it (an autofocus field, for example), so Tab would resume mid-page. Park the
    // start point on <body> so the walk always begins at the first focusable element.
    document.body.setAttribute('tabindex', '-1');
    document.body.focus();
    document.body.removeAttribute('tabindex');
    return { ok: true, focusableCount: baseline.size };
  }, containerSelector || '');

  if (!setup.ok) {
    throw new Error(`auditFocusOrder could not start: ${setup.reason}`);
  }

  const sequence = [];
  const details = [];
  const duplicates = [];
  const missingFocusRing = [];
  const missingFocusRingDetails = [];
  let trapped = false;
  let trappedOn = null;
  let wrapped = false;
  let skipped = 0;
  let blanks = 0;
  let previousIdentity = null;
  let repeatRun = 0;

  for (let step = 0; step < limit; step += 1) {
    await page.keyboard.press('Tab');

    const snapshot = await page.evaluate((selector) => {
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) {
        return { blank: true };
      }
      const container = selector ? document.querySelector(selector) : document.body;
      const inContainer = Boolean(container && (el === container || container.contains(el)));

      const tag = el.tagName ? el.tagName.toLowerCase() : 'unknown';
      const id = el.id || '';
      const dataTab = el.getAttribute ? el.getAttribute('data-tab') || '' : '';
      const ariaLabel = el.getAttribute ? el.getAttribute('aria-label') || '' : '';
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
      const label = ariaLabel || text;

      let identity = tag;
      if (id) identity += `#${id}`;
      if (dataTab) identity += `[data-tab="${dataTab}"]`;
      else if (ariaLabel) identity += `[aria-label="${ariaLabel}"]`;
      else if (text) identity += `:"${text}"`;

      const style = getComputedStyle(el);
      const outlineStyle = style.outlineStyle || 'none';
      const outlineWidth = parseFloat(style.outlineWidth || '0') || 0;
      const outlineVisible = outlineStyle !== 'none' && (outlineStyle === 'auto' || outlineWidth > 0);
      const boxShadowVisible = Boolean(style.boxShadow) && style.boxShadow !== 'none';
      const baselineBorder = window.__a11yFocusBaseline instanceof Map
        ? window.__a11yFocusBaseline.get(el)
        : undefined;
      const borderChanged = typeof baselineBorder === 'string' && baselineBorder !== style.borderColor;
      const focusRingVisible = outlineVisible || boxShadowVisible || borderChanged;

      return {
        blank: false,
        identity,
        tag,
        id,
        dataTab,
        label,
        inContainer,
        focusRingVisible,
        outlineStyle,
        outlineWidth,
        boxShadow: style.boxShadow || 'none',
        borderChanged,
      };
    }, containerSelector || '');

    if (snapshot.blank) {
      blanks += 1;
      // Nothing focusable under the cursor: stop instead of walking the full limit.
      if (blanks >= 3) break;
      continue;
    }

    if (!snapshot.inContainer) {
      skipped += 1;
      previousIdentity = null;
      repeatRun = 0;
      continue;
    }

    blanks = 0;

    if (snapshot.identity === previousIdentity) {
      // Same element keeps focus: that is a trap once it happens on consecutive presses,
      // never a normal wrap (a wrap comes back to the first element from a different one).
      repeatRun += 1;
      if (repeatRun >= 2) {
        trapped = true;
        trappedOn = snapshot.identity;
        break;
      }
    } else {
      repeatRun = 0;
      if (sequence.length > 1 && snapshot.identity === sequence[0]) {
        // Normal wrap of the tab cycle back to the first element; not a trap.
        wrapped = true;
        break;
      }
      if (sequence.includes(snapshot.identity) && !duplicates.includes(snapshot.identity)) {
        duplicates.push(snapshot.identity);
      }
      previousIdentity = snapshot.identity;
    }

    sequence.push(snapshot.identity);
    details.push(snapshot);

    if (!snapshot.focusRingVisible) {
      if (!missingFocusRing.includes(snapshot.identity)) missingFocusRing.push(snapshot.identity);
      missingFocusRingDetails.push({
        identity: snapshot.identity,
        tag: snapshot.tag,
        id: snapshot.id,
        dataTab: snapshot.dataTab,
        outlineStyle: snapshot.outlineStyle,
        outlineWidth: snapshot.outlineWidth,
        boxShadow: snapshot.boxShadow,
        borderChanged: snapshot.borderChanged,
      });
    }
  }

  return {
    sequence,
    details,
    duplicates,
    trapped,
    trappedOn,
    wrapped,
    steps: sequence.length,
    missingFocusRing,
    missingFocusRingDetails,
    skipped,
    limit,
    focusableCount: setup.focusableCount,
  };
}

export function writeA11yReport() {
  const outPath = process.env.A11Y_REPORT_PATH;
  if (!outPath) return null;

  const byContext = {};
  let violations = 0;
  for (const entry of reportState.results) {
    const count = entry.violations.length;
    violations += count;
    byContext[entry.context] = (byContext[entry.context] || 0) + count;
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    node: process.version,
    totals: { violations, byContext },
    results: reportState.results,
  };

  const resolved = path.resolve(outPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return resolved;
}
