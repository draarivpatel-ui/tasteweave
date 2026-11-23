import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const css = readFileSync(join(root, 'styles.css'), 'utf8');
const app = readFileSync(join(root, 'app.js'), 'utf8');
const readme = readFileSync(join(root, 'README.md'), 'utf8');
const labModule = readFileSync(join(root, 'js/engine/frontier-lab.js'), 'utf8');

const labSection = html.slice(html.indexOf('id="lab"'), html.indexOf('id="caveats"'));

/* ---------------- index.html structure ---------------- */

test('html: the lab section exists, is titled and starts hidden', () => {
  assert.ok(html.includes('id="lab"'));
  assert.match(html, /<section[^>]*id="lab"[^>]*hidden/);
  assert.ok(html.includes('id="lab-title"'));
  assert.ok(html.includes('aria-labelledby="lab-title"'));
  assert.ok(html.includes('The Optimality and Regret Lab'));
});

test('html: primary navigation gains a link into the lab', () => {
  assert.ok(html.includes('href="#lab"'));
  assert.ok(html.indexOf('href="#lab"') < html.indexOf('id="lab"'), 'nav link above the section');
});

test('html: the comparator table declares every ladder column', () => {
  for (const col of ['Profile', '$0', '$20', '$40', '$60', '$80', 'Knee', 'Hull']) {
    assert.ok(labSection.includes(`<th scope="col">${col}</th>`), col);
  }
  assert.ok(labSection.includes('id="labTableBody"'));
  assert.ok(labSection.includes('id="labLadderNote"'));
});

test('html: the curve chart lands in a labelled figure with a live detail region', () => {
  assert.ok(labSection.includes('id="labChart"'));
  assert.ok(labSection.includes('id="labChartDetail"'));
  assert.match(labSection, /<figcaption[^>]*id="labChartDetail"[^>]*aria-live="polite"/);
  assert.ok(labSection.includes('key-exact'));
  assert.ok(labSection.includes('key-greedy'));
  assert.ok(labSection.includes('key-regret'));
  assert.ok(labSection.includes('key-knee'));
});

test('html: the audited export bar carries every control id', () => {
  for (const id of ['labExportJson', 'labExportCsv', 'labExportMd', 'labShare', 'labTamper', 'labDigest', 'labExportStatus']) {
    assert.ok(labSection.includes(`id="${id}"`), id);
  }
});

test('html: the self test runner and its result list exist', () => {
  assert.ok(labSection.includes('id="labRunTests"'));
  assert.ok(labSection.includes('id="labTestCount"'));
  assert.ok(labSection.includes('id="labTestList"'));
  assert.ok(labSection.includes('aria-live="polite"'));
});

test('html: the lab toggle controls the body region and reports its state', () => {
  assert.ok(labSection.includes('id="labToggle"'));
  assert.ok(labSection.includes('id="labBody"'));
  assert.match(labSection, /id="labToggle"[^>]*aria-expanded="true"[^>]*aria-controls="labBody"/);
});

test('html: every block in the lab is a titled band, no kicker or helper text', () => {
  const titles = [...labSection.matchAll(/<h3[^>]*>([^<]+)<\/h3>/g)].map((m) => m[1]);
  assert.deepEqual(titles, ['Five Profiles on the Budget Ladder', 'Pareto Hull Against Slot Shares', 'The Audited Plan Brief', 'Deterministic Self-Tests']);
  assert.ok(!labSection.includes('class="kicker"'));
  assert.ok(!labSection.includes('class="tagline"'));
});

test('html: lab buttons are real buttons, not links or divs', () => {
  const buttons = [...labSection.matchAll(/<button[^>]*id="(lab[A-Za-z]+)"/g)].map((m) => m[1]);
  assert.ok(buttons.length >= 6);
  assert.match(labSection, /<button[^>]*type="button"[^>]*id="labToggle"/);
});

/* ---------------- styles.css hooks ---------------- */

const LAB_SELECTORS = [
  '.lab-topbar', '.lab-body', '.lab-block', '.lab-table-scroll', '.lab-table',
  '.lab-row-pick', '.lab-row-swatch', '.lab-load', '.lab-live-note', '.lab-note',
  '.lab-cell-e', '.lab-cell-r', '.lab-r-zero', '.lab-cell-sep', '.lab-cell-g',
  '.lab-chart', '.frontier-key', '.key-exact', '.key-greedy', '.key-regret', '.key-knee',
  '.lc-grid', '.lc-tick', '.lc-hull', '.lc-exact', '.lc-greedy', '.lc-regret', '.lc-budget',
  '.lc-marker', '.lc-knee-core', '.lc-maxregret', '.lc-knee-label',
  '.lab-detail', '.lab-fingerprint', '.lab-actions', '.lab-test-list', '.lab-test',
  '.lab-test-name', '.lab-test-detail', '.lab-pass', '.lab-fail',
];

for (const selector of LAB_SELECTORS) {
  test(`css: ${selector} is defined`, () => {
    const escaped = selector.replace(/[.[\]]/g, '\\$&');
    assert.match(css, new RegExp(`${escaped}(?=[\\s,{.:#\\[])`), selector);
  });
}

test('css: the chart scales responsively at small widths', () => {
  assert.match(css, /@media \(max-width: 600px\)\s*\{\s*\.lab-chart svg/);
});

test('css: selected table rows show a visible pressed state', () => {
  assert.match(css, /\.lab-row-pick\[aria-pressed="true"\]/);
});

test('css: chart markers show a keyboard focus ring', () => {
  assert.match(css, /\.lc-marker:focus/);
});

/* ---------------- app.js wiring ---------------- */

test('app: the lab module is loaded dynamically and fails safe', () => {
  assert.ok(app.includes("import('./js/engine/frontier-lab.js')"));
  assert.match(app, /\.catch\(\(\) => \{[\s\S]*section\.hidden = true/);
});

test('app: state carries the lab row and panel flag', () => {
  assert.match(app, /labRow:\s*'you'/);
  assert.match(app, /labOpen:\s*1/);
});

test('app: initLab decodes the share hash before unhiding the section', () => {
  assert.match(app, /decodeShareState\(location\.hash\)/);
  const init = app.indexOf('function initLab()');
  const decode = app.indexOf('decodeShareState(location.hash)', init);
  const unhide = app.indexOf('section.hidden = false', init);
  assert.ok(decode > 0 && decode < unhide, 'decode runs before unhide');
});

test('app: applyShareState restores every encoded field', () => {
  const fn = app.slice(app.indexOf('function applyShareState'), app.indexOf('function applyLabOpen'));
  for (const field of ['state.profile', 'state.moods', 'state.budget', 'state.strategy', 'state.labRow', 'state.labOpen']) {
    assert.ok(fn.includes(field), field);
  }
  assert.ok(fn.includes('syncAllControls()'));
  assert.ok(fn.includes('scheduleRefresh()'));
});

test('app: renderLab is reachable from both render schedulers', () => {
  const refresh = app.slice(app.indexOf('function scheduleRefresh'), app.indexOf('/* Frontier */'));
  assert.ok(refresh.includes('renderLab()'), 'inside scheduleRefresh');
  const frontier = app.slice(app.indexOf('function scheduleFrontier'), app.indexOf('/* Storage */'));
  assert.ok(frontier.includes('renderLab()'), 'inside scheduleFrontier');
});

test('app: comparator rebuilds only when the shared state key changes', () => {
  assert.ok(app.includes('labMemo.rowsKey !== rowsKey'));
  assert.ok(app.includes('buildComparator({'));
  assert.ok(app.includes('neighbors: NEIGHBORS'));
});

test('app: the chart renders the selected row curve with the live budget line', () => {
  assert.ok(app.includes('regretCurve({'));
  assert.match(app, /chartModel\(labMemo\.curve, \{ w: 760, h: 280, budget: state\.budget \}\)/);
  assert.ok(app.includes('chartSvg(model)'));
});

test('app: marker clicks and Enter/Space both resolve chart details', () => {
  const lab = app.slice(app.indexOf('function wireLab'));
  assert.ok(lab.includes("addEventListener('click'"));
  assert.ok(lab.includes("addEventListener('keydown'"));
  assert.ok(lab.includes("event.key !== 'Enter' && event.key !== ' '"));
  assert.ok(lab.includes('showLabDetail('));
  assert.ok(app.includes('detailAt({'));
});

test('app: every exporter uses the cached digest-stamped record', () => {
  assert.ok(app.includes('createBriefCache()'));
  assert.ok(app.includes('briefCache.payloadFor('));
  assert.ok(app.includes('record.json') === false || app.includes("record[kind]"), 'brief text from cache');
  assert.match(app, /digest\.slice\(0, 20\)/);
});

test('app: the share link encodes state and survives clipboard failure', () => {
  assert.ok(app.includes('encodeShareState(state)'));
  assert.ok(app.includes('fallbackCopy'));
  assert.ok(app.includes('navigator.clipboard'));
});

test('app: tamper check verifies clean then mutated payloads', () => {
  assert.ok(app.includes('verifyBrief(record.json)'));
  assert.ok(app.includes('tamperJsonBrief(record.json)'));
  assert.ok(app.includes('verifyBrief('));
});

test('app: the self test runner fills count plus a result list', () => {
  assert.ok(app.includes('runSelfTests('));
  assert.ok(app.includes('labTestCount'));
  assert.ok(app.includes('labTestList'));
});

test('app: the toggle flips the body region and its expanded state', () => {
  const fn = app.slice(app.indexOf('function applyLabOpen'), app.indexOf('function renderLab'));
  assert.ok(fn.includes('body.hidden'));
  assert.ok(fn.includes('aria-expanded'));
});

test('app: loading an archetype writes a valid deep copy into state', () => {
  const fn = app.slice(app.indexOf('function loadArchetypeIntoStudio'), app.indexOf('/* Wiring */'));
  assert.ok(fn.includes('isValidProfile'));
  assert.ok(fn.includes('JSON.parse(JSON.stringify'));
  assert.ok(fn.includes('saveProfile()'));
});

/* ---------------- hygiene on the new surface ---------------- */

test('hygiene: no em dashes or en dashes in any touched file', () => {
  for (const [name, text] of [['index.html', html], ['styles.css', css], ['app.js', app], ['frontier-lab.js', labModule], ['README.md', readme]]) {
    assert.ok(!text.includes('\u2014') && !text.includes('\u2013'), name);
    assert.ok(!/&(em|en)dash;/.test(text), name);
  }
});

test('hygiene: the lab ships zero external network references', () => {
  assert.ok(!labSection.includes('http://'));
  assert.ok(!labSection.includes('https://'));
  assert.ok(!labModule.includes('fetch('));
  assert.ok(!labModule.includes('XMLHttpRequest'));
  assert.ok(!labModule.includes('import('));
});

test('hygiene: the lab keeps the synthetic-data honesty wording', () => {
  assert.ok(labSection.includes('synthetic'));
  assert.ok(labModule.includes('Synthetic dataset'));
  assert.match(readme, /[Ll]ab/);
});
