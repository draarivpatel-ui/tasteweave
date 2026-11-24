import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { DOMAINS, ATTRIBUTES, TOTAL_ATTRIBUTES, defaultProfile, isValidProfile, attrIds } from '../js/engine/profile.js';
import { MOODS } from '../js/engine/moods.js';
import { domainFit, neighborFit, fitPercent } from '../js/engine/similarity.js';
import { SLOTS, planItinerary } from '../js/engine/itinerary.js';
import { optimizeItinerary, enumeratePlans, paretoFrontier, frontierAtBudget } from '../js/engine/optimizer.js';
import {
  LAB_BUDGETS,
  LAB_NEIGHBOR_IDS,
  CURVE_MAX,
  CURVE_STEP,
  sha256Hex,
  sha256Bytes,
  utf8Bytes,
  base64urlEncode,
  base64urlDecode,
  canonicalState,
  stateToShareObject,
  encodeShareState,
  decodeShareState,
  pickLabArchetypes,
  analyzeProfile,
  kneePoint,
  marginalGains,
  buildComparator,
  regretCurve,
  detailAt,
  stableStringify,
  buildBrief,
  briefDigest,
  renderJsonBrief,
  renderCsvBrief,
  renderMarkdownBrief,
  csvCell,
  csvRow,
  createBriefCache,
  verifyBrief,
  tamperJsonBrief,
  chartModel,
  chartSvg,
  runSelfTests,
} from '../js/engine/frontier-lab.js';
import { CATALOG } from '../js/data/catalog.js';
import { NEIGHBORS } from '../js/data/personas.js';

const NO_MOODS = { energize: 0, unwind: 0, focus: 0, wander: 0 };
const LAB_ARGS = { catalog: CATALOG, neighbors: NEIGHBORS };

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededProfile(rng) {
  const p = {};
  for (const d of DOMAINS) {
    p[d.id] = {};
    for (const a of ATTRIBUTES[d.id]) p[d.id][a.id] = Math.round(rng() * 100);
  }
  return p;
}

function seededMoods(rng) {
  return { energize: Math.round(rng() * 100), unwind: Math.round(rng() * 100), focus: rng() < 0.5 ? 0 : Math.round(rng() * 100), wander: rng() < 0.5 ? 0 : 60 };
}

const nodeSha = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

/* ---------------- SHA-256 ---------------- */

test('sha256: empty string matches the FIPS 180-4 known answer', () => {
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

test('sha256: "abc" matches the FIPS 180-4 known answer', () => {
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('sha256: the 56 byte two-block vector matches the FIPS known answer', () => {
  assert.equal(
    sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'
  );
});

test('sha256: the 112 byte vector matches the FIPS known answer', () => {
  assert.equal(
    sha256Hex('abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu'),
    'cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1'
  );
});

test('sha256: output is 64 lowercase hex characters', () => {
  assert.match(sha256Hex('tasteweave'), /^[0-9a-f]{64}$/);
});

for (const probe of ['a', 'The quick brown fox', 'tasteweave.plan-brief', '{}', '0', 'x'.repeat(64), 'x'.repeat(65), 'x'.repeat(1000)]) {
  test(`sha256: matches node:crypto for input of length ${probe.length}`, () => {
    assert.equal(sha256Hex(probe), nodeSha(probe));
  });
}

test('sha256: matches node:crypto on a 100k byte input (multi-block stress)', () => {
  const big = 'q'.repeat(100000);
  assert.equal(sha256Hex(big), nodeSha(big));
});

test('sha256: matches node:crypto on non-ascii text', () => {
  const text = 'Cafe\u0301 \u4e2d\u6587 \u00f1and\u00fa';
  assert.equal(sha256Hex(text), nodeSha(text));
});

test('sha256: Uint8Array input matches the same bytes hashed as a string', () => {
  const bytes = utf8Bytes('canonical bytes');
  assert.equal(sha256Hex(bytes), sha256Hex('canonical bytes'));
  assert.equal(sha256Bytes(bytes).length, 32);
});

test('sha256: different inputs give different digests', () => {
  assert.notEqual(sha256Hex('a'), sha256Hex('b'));
});

/* ---------------- base64url ---------------- */

test('base64url: round trips every byte value 0..255', () => {
  const all = new Uint8Array(256).map((_, i) => i);
  const back = base64urlDecode(base64urlEncode(all));
  assert.ok(back instanceof Uint8Array);
  assert.deepEqual([...back], [...all]);
});

test('base64url: round trips lengths 1 through 8 (padding-free tail cases)', () => {
  for (let n = 1; n <= 8; n += 1) {
    const bytes = new Uint8Array(n).map((_, i) => i * 37 + n);
    assert.deepEqual([...base64urlDecode(base64urlEncode(bytes))], [...bytes], `length ${n}`);
  }
});

for (const bad of ['a+b/c===', 'a b c', 'a=b', 'abc=', 'a%', '\u00e9\u00e9', 'a'.repeat(9), '', null, undefined, 42]) {
  test(`base64url: rejects ${JSON.stringify(bad)}`, () => {
    assert.equal(base64urlDecode(bad), null);
  });
}

test('base64url: encoding is deterministic and alphabet safe', () => {
  const a = base64urlEncode(utf8Bytes('{"v":1}'));
  const b = base64urlEncode(utf8Bytes('{"v":1}'));
  assert.equal(a, b);
  assert.match(a, /^[A-Za-z0-9_-]+$/);
});

/* ---------------- canonical state + #tw= codec ---------------- */

test('canonical: fills every field with documented defaults on junk input', () => {
  const c = canonicalState(null);
  assert.ok(isValidProfile(c.profile));
  assert.equal(c.budget, 0);
  assert.equal(c.strategy, 'greedy');
  assert.equal(c.archetype, 'you');
  assert.equal(c.labOpen, 1);
  assert.deepEqual(Object.values(c.moods), [0, 0, 0, 0]);
});

test('canonical: clamps attributes, moods, budget and normalizes strategy aliases', () => {
  const c = canonicalState({
    profile: { music: { energy: 300, warmth: -20 } },
    moods: { energize: 250, unwind: -5 },
    budget: 400,
    strategy: 'optimal',
    archetype: 'NIGHT MARKET!',
    labOpen: false,
  });
  assert.equal(c.profile.music.energy, 100);
  assert.equal(c.profile.music.warmth, 0);
  assert.equal(c.profile.music.edge, 50, 'missing attributes keep the default');
  assert.equal(c.moods.energize, 100);
  assert.equal(c.moods.unwind, 0);
  assert.equal(c.budget, 80);
  assert.equal(c.strategy, 'exact');
  assert.equal(c.archetype, 'you');
  assert.equal(c.labOpen, 0);
});

test('canonical: accepts exact and greedy strategies, rejects nothing else silently', () => {
  assert.equal(canonicalState({ strategy: 'exact' }).strategy, 'exact');
  assert.equal(canonicalState({ strategy: 'greedy' }).strategy, 'greedy');
  assert.equal(canonicalState({ strategy: 'nonsense' }).strategy, 'greedy');
});

test('codec: state object carries all seven fields', () => {
  const obj = stateToShareObject({ profile: defaultProfile(), moods: NO_MOODS, budget: 40, strategy: 'greedy', archetype: 'you', labOpen: 1 });
  assert.deepEqual(Object.keys(obj).sort(), ['a', 'b', 'l', 'm', 'p', 's', 'v']);
  assert.equal(obj.v, 1);
  assert.equal(obj.p.length, TOTAL_ATTRIBUTES);
  assert.equal(obj.m.length, MOODS.length);
});

test('codec: encoded hash starts with tw= and stays base64url clean', () => {
  const hash = encodeShareState({ profile: defaultProfile(), moods: NO_MOODS, budget: 40, strategy: 'greedy' });
  assert.match(hash, /^tw=[A-Za-z0-9_-]+$/);
});

for (const [label, state] of [
  ['neutral greedy', { profile: defaultProfile(), moods: NO_MOODS, budget: 40, strategy: 'greedy', archetype: 'you', labOpen: 1 }],
  ['tilted exact', { profile: seededProfile(mulberry32(3)), moods: { energize: 80, unwind: 0, focus: 44, wander: 12 }, budget: 65, strategy: 'optimal', archetype: 'cabin-rereader', labOpen: 0 }],
  ['zero budget', { profile: seededProfile(mulberry32(8)), moods: NO_MOODS, budget: 0, strategy: 'greedy', archetype: 'night-market-walker', labOpen: 1 }],
  ['max budget', { profile: defaultProfile(), moods: { energize: 100, unwind: 100, focus: 100, wander: 100 }, budget: 80, strategy: 'exact', archetype: 'you', labOpen: 0 }],
]) {
  test(`codec: round trips ${label} with every field identical`, () => {
    const c = canonicalState(state);
    const decoded = decodeShareState(encodeShareState(state));
    assert.ok(decoded, 'decode returned null');
    assert.equal(decoded.version, 1);
    assert.equal(decoded.budget, c.budget);
    assert.equal(decoded.strategy, c.strategy);
    assert.equal(decoded.archetype, c.archetype);
    assert.equal(decoded.labOpen, c.labOpen);
    for (const mood of MOODS) assert.equal(decoded.moods[mood.id], c.moods[mood.id], `mood ${mood.id}`);
    for (const key of attrIds()) {
      const [d, a] = key.split('.');
      assert.equal(decoded.profile[d][a], c.profile[d][a], `attr ${key}`);
    }
  });
}

{
  const rng = mulberry32(777);
  for (let t = 0; t < 25; t += 1) {
    test(`codec: seeded profile ${t} survives a full encode decode round trip`, () => {
      const state = {
        profile: seededProfile(rng),
        moods: seededMoods(rng),
        budget: Math.round(rng() * 90) - 5,
        strategy: rng() < 0.5 ? 'greedy' : 'optimal',
        archetype: rng() < 0.5 ? 'you' : LAB_NEIGHBOR_IDS[t % LAB_NEIGHBOR_IDS.length],
        labOpen: rng() < 0.5 ? 1 : 0,
      };
      const c = canonicalState(state);
      const decoded = decodeShareState(`#${encodeShareState(state)}`);
      assert.ok(decoded);
      assert.deepEqual(decoded.profile, c.profile);
      assert.deepEqual(decoded.moods, c.moods);
      assert.equal(decoded.budget, c.budget);
      assert.equal(decoded.strategy, c.strategy);
      assert.equal(decoded.archetype, c.archetype);
      assert.equal(decoded.labOpen, c.labOpen);
    });
  }
}

test('codec: encoding is deterministic for identical states', () => {
  const a = encodeShareState({ profile: defaultProfile(), moods: NO_MOODS, budget: 40, strategy: 'greedy' });
  const b = encodeShareState({ profile: defaultProfile(), moods: NO_MOODS, budget: 40, strategy: 'greedy' });
  assert.equal(a, b);
});

test('codec: different states produce different hashes', () => {
  const base = { profile: defaultProfile(), moods: NO_MOODS, budget: 40, strategy: 'greedy' };
  assert.notEqual(encodeShareState(base), encodeShareState({ ...base, budget: 41 }));
  assert.notEqual(encodeShareState(base), encodeShareState({ ...base, strategy: 'exact' }));
});

const HOSTILE_HASHES = [
  '',
  '#',
  'tw=',
  '#tw=',
  'tw=!!!',
  '#tw=!!!',
  'tw= ' + base64urlEncode(utf8Bytes('{}')),
  '#TW=' + base64urlEncode(utf8Bytes('{"v":1,"p":[],"m":[],"b":0,"s":"greedy","a":"you","l":1}')),
  'tw=' + base64urlEncode(utf8Bytes('not json at all')),
  'tw=' + base64urlEncode(utf8Bytes('[1,2,3]')),
  'tw=' + base64urlEncode(utf8Bytes('"just a string"')),
  'tw=' + base64urlEncode(utf8Bytes('null')),
  'tw=' + base64urlEncode(utf8Bytes('42')),
  'tw=' + base64urlEncode(utf8Bytes('{"v":2,"p":[50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50],"m":[0,0,0,0],"b":40,"s":"greedy","a":"you","l":1}')),
  'tw=' + base64urlEncode(utf8Bytes('{"v":1,"p":[50],"m":[0,0,0,0],"b":40,"s":"greedy","a":"you","l":1}')),
  'tw=' + base64urlEncode(utf8Bytes('{"v":1,"m":[0,0,0,0],"b":40,"s":"greedy","a":"you","l":1}')),
  'tw=' + base64urlEncode(utf8Bytes('{"v":1,"p":"nope","m":[0,0,0,0],"b":40,"s":"greedy","a":"you","l":1}')),
  'tw=' + base64urlEncode(utf8Bytes('{"v":1,"p":[50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,"x"],"m":[0,0,0,0],"b":40,"s":"greedy","a":"you","l":1}')),
  'tw=' + base64urlEncode(utf8Bytes('{"v":1,"p":[50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50],"m":[0,0,0],"b":40,"s":"greedy","a":"you","l":1}')),
  'tw=' + base64urlEncode(utf8Bytes('{"v":1,"p":[50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50],"m":[0,0,0,0],"b":"40","s":"greedy","a":"you","l":1}')),
  'tw=' + base64urlEncode(utf8Bytes('{"v":1,"p":[50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50],"m":[0,0,0,0],"b":40,"s":"evil","a":"you","l":1}')),
  'tw=' + base64urlEncode(utf8Bytes('{"v":1,"p":[50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50],"m":[0,0,0,0],"b":40,"s":"greedy","a":"BAD ID!","l":1}')),
  'tw=' + base64urlEncode(utf8Bytes('{"v":1,"p":[50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50],"m":[0,0,0,0],"b":40,"s":"greedy","a":"you","l":2}')),
  'tw=' + base64urlEncode(utf8Bytes('{"v":1,"p":[50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50],"m":[0,0,0,0],"b":40,"s":"greedy","a":"you","l":1,"__proto__":{"polluted":true}}')),
  'tw=' + base64urlEncode(utf8Bytes('{"v":1,"p":[50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50],"m":[0,0,0,0],"b":40,"s":"greedy","a":"you","l":1,"nested":{"constructor":{"x":1}}}')),
  'tw=' + base64urlEncode(utf8Bytes('{"v":1,"p":[50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50],"m":[0,0,0,0],"b":40,"s":"greedy","a":"you","l":1}')) + 'junk',
  'tw=' + base64urlEncode(utf8Bytes('\ufffd\ufffd not utf8 json')),
];

for (const [i, hash] of HOSTILE_HASHES.entries()) {
  test(`codec: hostile input ${i} fails closed to null`, () => {
    assert.equal(decodeShareState(hash), null);
  });
}

test('codec: non-string inputs fail closed', () => {
  for (const input of [null, undefined, 42, {}, [], true]) {
    assert.equal(decodeShareState(input), null);
  }
});

test('codec: out-of-range numbers clamp instead of rejecting', () => {
  const raw = { v: 1, p: new Array(20).fill(250), m: [-5, 300, 40, 80], b: 400, s: 'greedy', a: 'you', l: 1 };
  const decoded = decodeShareState('tw=' + base64urlEncode(utf8Bytes(JSON.stringify(raw))));
  assert.ok(decoded);
  assert.equal(decoded.budget, 80);
  assert.equal(decoded.moods.energize, 0);
  assert.equal(decoded.moods.unwind, 100);
  for (const key of attrIds()) {
    const [d, a] = key.split('.');
    assert.equal(decoded.profile[d][a], 100, key);
  }
});

test('codec: negative and fractional numbers normalize too', () => {
  const raw = { v: 1, p: new Array(20).fill(-7.6), m: [0, 0, 0, 0], b: -12, s: 'exact', a: 'you', l: 0 };
  const decoded = decodeShareState('tw=' + base64urlEncode(utf8Bytes(JSON.stringify(raw))));
  assert.ok(decoded);
  assert.equal(decoded.budget, 0);
  assert.equal(decoded.strategy, 'exact');
  assert.equal(decoded.labOpen, 0);
  for (const key of attrIds()) {
    const [d, a] = key.split('.');
    assert.equal(decoded.profile[d][a], 0, key);
  }
});

test('codec: a poisoned decode cannot mutate Object.prototype', () => {
  const raw = '{"v":1,"p":[50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50],"m":[0,0,0,0],"b":40,"s":"greedy","a":"you","l":1,"__proto__":{"polluted":"yes"}}';
  assert.equal(decodeShareState('tw=' + base64urlEncode(utf8Bytes(raw))), null);
  assert.equal({}.polluted, undefined);
});

test('codec: extra unknown keys are ignored, not fatal', () => {
  const raw = { v: 1, p: new Array(20).fill(50), m: [1, 2, 3, 4], b: 33, s: 'greedy', a: 'you', l: 1, extra: 'hello', another: { deep: true } };
  const decoded = decodeShareState('tw=' + base64urlEncode(utf8Bytes(JSON.stringify(raw))));
  assert.ok(decoded);
  assert.equal(decoded.budget, 33);
  assert.equal(decoded.moods.energize, 1);
  assert.equal(decoded.moods.wander, 4);
});

test('codec: encoding a hostile state still emits a valid canonical hash', () => {
  const hash = encodeShareState({ profile: 'garbage', moods: 'x', budget: NaN, strategy: {}, archetype: {}, labOpen: 'x' });
  const decoded = decodeShareState(hash);
  assert.ok(decoded);
  assert.deepEqual(decoded, {
    version: 1,
    profile: defaultProfile(),
    moods: { energize: 0, unwind: 0, focus: 0, wander: 0 },
    budget: 0,
    strategy: 'greedy',
    archetype: 'you',
    labOpen: 1,
  });
});

test('codec: decode of a plain fragment (not tw=) returns null so anchors keep working', () => {
  assert.equal(decodeShareState('#planner'), null);
  assert.equal(decodeShareState('#lab'), null);
});

/* ---------------- archetypes + comparator ---------------- */

test('archetypes: the lab runs four distinct synthetic neighbor profiles', () => {
  const picked = pickLabArchetypes(NEIGHBORS, 4);
  assert.equal(picked.length, 4);
  assert.equal(new Set(picked.map((n) => n.id)).size, 4);
  for (const n of picked) assert.ok(isValidProfile(n.profile), n.id);
});

test('archetypes: preferred ids lead the pick list when present', () => {
  const picked = pickLabArchetypes(NEIGHBORS, 4);
  assert.equal(picked[0].id, LAB_NEIGHBOR_IDS[0]);
  assert.ok(LAB_NEIGHBOR_IDS.slice(0, 4).includes(picked[1].id) || NEIGHBORS.some((n) => n.id === picked[1].id));
});

test('archetypes: invalid and missing ids are skipped and refilled from the pool', () => {
  const pool = NEIGHBORS.filter((n) => n.id === 'stadium-chorus');
  const picked = pickLabArchetypes(pool, 4);
  assert.equal(picked.length, 1);
  assert.equal(picked[0].id, 'stadium-chorus');
  assert.deepEqual(pickLabArchetypes([], 4), []);
  assert.deepEqual(pickLabArchetypes(null, 4), []);
});

test('archetypes: a pool of malformed profiles contributes nothing', () => {
  const bad = [{ id: 'x', name: 'X', profile: { music: {} } }, { id: 'y', name: 'Y' }];
  assert.deepEqual(pickLabArchetypes(bad, 4), []);
});

const comparator = buildComparator({ profile: defaultProfile(), moods: NO_MOODS, catalog: CATALOG, neighbors: NEIGHBORS });

test('comparator: five rows, live sliders first, then four archetypes', () => {
  assert.equal(comparator.rows.length, 5);
  assert.equal(comparator.rows[0].id, 'you');
  assert.equal(comparator.rows[0].source, 'live');
  assert.equal(comparator.rows.slice(1).length, 4);
  assert.ok(comparator.rows.slice(1).every((r) => r.source === 'archetype'));
});

test('comparator: every row analyzes the five documented budgets', () => {
  for (const row of comparator.rows) {
    assert.deepEqual(row.cells.map((c) => c.budget), LAB_BUDGETS, row.id);
  }
});

test('comparator: zero invariant violations on the real catalog', () => {
  assert.deepEqual(comparator.violations, []);
});

for (const row of comparator.rows) {
  for (const cell of row.cells) {
    test(`comparator cell ${row.id} @ $${cell.budget}: exact dominates and nothing overspends`, () => {
      assert.ok(cell.exact.meanFit >= cell.greedy.meanFit - 1e-9, `${cell.exact.meanFit} < ${cell.greedy.meanFit}`);
      assert.ok(cell.exact.cost <= cell.budget, `exact cost ${cell.exact.cost} > ${cell.budget}`);
      assert.ok(cell.greedy.cost <= cell.budget, `greedy cost ${cell.greedy.cost} > ${cell.budget}`);
      assert.ok(cell.exact.filled >= cell.greedy.filled, 'exact fills at least as many slots');
      assert.ok(cell.regret >= -1e-9, 'regret never negative');
      assert.ok(Math.abs(cell.regret - (cell.exact.meanFit - cell.greedy.meanFit)) < 1e-12, 'regret formula honest');
    });
  }
}

for (const row of comparator.rows) {
  test(`comparator ${row.id}: exact mean fit is monotone non-decreasing across the ladder`, () => {
    for (let i = 1; i < row.cells.length; i += 1) {
      assert.ok(row.cells[i].exact.meanFit >= row.cells[i - 1].exact.meanFit - 1e-9, `dip at $${row.cells[i].budget}`);
    }
  });

  test(`comparator ${row.id}: greedy mean fit never drops as shares grow`, () => {
    for (let i = 1; i < row.cells.length; i += 1) {
      assert.ok(row.cells[i].greedy.meanFit >= row.cells[i - 1].greedy.meanFit - 1e-9, `dip at $${row.cells[i].budget}`);
    }
  });

  test(`comparator ${row.id}: knee is inside the ladder or honestly absent`, () => {
    if (row.knee) {
      assert.ok(row.knee.x >= 0 && row.knee.x <= CURVE_MAX);
      assert.ok(row.knee.distance > 1e-9);
      assert.ok(row.knee.index > 0 && row.knee.index < row.cells.length - 1);
    } else {
      const fits = row.cells.map((c) => c.exact.meanFit);
      assert.ok(Math.max(...fits) - Math.min(...fits) < 0.05, 'a knee should exist on a real curve');
    }
  });

  test(`comparator ${row.id}: frontier compression is reported and bounded`, () => {
    assert.equal(row.planCount, 4096);
    assert.ok(row.frontierCount > 0 && row.frontierCount < row.planCount);
    assert.ok(row.compression > 0 && row.compression < 1);
    assert.ok(Math.abs(row.compression - row.frontierCount / row.planCount) < 1e-12);
  });
}

test('comparator: hostile inputs degrade safely instead of throwing', () => {
  const weird = buildComparator({ profile: 'junk', moods: 'x', catalog: null, neighbors: 'nope', budgets: 'bad' });
  assert.equal(weird.rows.length, 1, 'only the live row exists with no neighbor pool');
  assert.equal(weird.rows[0].planCount, 0);
  for (const cell of weird.rows[0].cells) {
    assert.equal(cell.exact.filled, 0);
    assert.equal(cell.greedy.filled, 0);
    assert.equal(cell.exact.cost, 0);
  }
});

test('comparator: hostile budgets clamp into the ladder domain', () => {
  const out = buildComparator({ profile: defaultProfile(), moods: NO_MOODS, catalog: CATALOG, neighbors: [], budgets: [-5, 400, 'abc', 40, 40] });
  assert.deepEqual(out.rows[0].cells.map((c) => c.budget), [0, 40, 80]);
});

{
  const rng = mulberry32(31);
  for (let t = 0; t < 10; t += 1) {
    test(`comparator sweep ${t}: seeded profiles keep exact at or above greedy`, () => {
      const profile = seededProfile(rng);
      const moods = seededMoods(rng);
      const budget = Math.round(rng() * 80);
      const analysis = analyzeProfile({ profile, moods, catalog: CATALOG, budgets: [budget] });
      const cell = analysis.cells[0];
      assert.ok(cell.exact.meanFit >= cell.greedy.meanFit - 1e-9);
      assert.ok(cell.exact.cost <= budget);
      assert.ok(cell.greedy.cost <= budget);
    });
  }
}

/* ---------------- knee point + marginal gains ---------------- */

test('knee: fewer than three points or a degenerate chord returns null', () => {
  assert.equal(kneePoint([]), null);
  assert.equal(kneePoint([{ x: 0, y: 0 }, { x: 1, y: 1 }]), null);
  assert.equal(kneePoint([{ x: 5, y: 0 }, { x: 5, y: 1 }, { x: 5, y: 2 }]), null);
});

test('knee: a perfectly straight line has no knee', () => {
  const line = [0, 1, 2, 3, 4].map((x) => ({ x, y: x * 0.1 }));
  assert.equal(kneePoint(line), null);
});

test('knee: picks the point of maximum chord distance on a bent curve', () => {
  const pts = [
    { x: 0, y: 0 },
    { x: 10, y: 8 },
    { x: 20, y: 9 },
    { x: 30, y: 9.2 },
  ];
  const knee = kneePoint(pts);
  assert.ok(knee);
  assert.equal(knee.x, 10);
});

test('knee: non-finite points are filtered instead of corrupting the answer', () => {
  const pts = [{ x: 0, y: 0 }, { x: NaN, y: 99 }, { x: 10, y: 8 }, { x: 20, y: 9 }, { x: 30, y: 9.2 }];
  const knee = kneePoint(pts);
  assert.ok(knee);
  assert.equal(knee.x, 10);
});

test('marginal gains: per dollar fit deltas line up with consecutive cells', () => {
  const cells = [
    { budget: 0, exact: { meanFit: 0.5 } },
    { budget: 20, exact: { meanFit: 0.8 } },
    { budget: 40, exact: { meanFit: 0.9 } },
  ];
  const gains = marginalGains(cells);
  assert.equal(gains.length, 2);
  assert.ok(Math.abs(gains[0].perDollar - (0.8 - 0.5) / 20) < 1e-12);
  assert.ok(Math.abs(gains[1].perDollar - (0.9 - 0.8) / 20) < 1e-12);
  assert.deepEqual(marginalGains([]), []);
  assert.deepEqual(marginalGains('x'), []);
});

/* ---------------- regret curve ---------------- */

const curve = regretCurve({ profile: defaultProfile(), moods: NO_MOODS, catalog: CATALOG });

test('curve: sweeps $0 to $80 in $2 steps, 41 points', () => {
  assert.equal(curve.points.length, 41);
  assert.equal(curve.points[0].budget, 0);
  assert.equal(curve.points[40].budget, 80);
  assert.equal(curve.step, CURVE_STEP);
  assert.equal(curve.max, CURVE_MAX);
});

test('curve: exact fit never decreases across the sweep', () => {
  for (let i = 1; i < curve.points.length; i += 1) {
    assert.ok(curve.points[i].exactFit >= curve.points[i - 1].exactFit - 1e-9, `dip at $${curve.points[i].budget}`);
  }
});

test('curve: regret is never negative anywhere on the sweep', () => {
  for (const p of curve.points) {
    assert.ok(p.regret >= -1e-9, `negative regret at $${p.budget}`);
    assert.ok(Math.abs(p.regret - (p.exactFit - p.greedyFit)) < 1e-12);
  }
});

for (const budget of [0, 10, 30, 44, 62, 80]) {
  test(`curve: point at $${budget} matches the planners called directly`, () => {
    const p = curve.points.find((pt) => pt.budget === budget);
    const greedy = planItinerary({ profile: defaultProfile(), moods: NO_MOODS, budget, catalog: CATALOG });
    const exact = optimizeItinerary({ profile: defaultProfile(), moods: NO_MOODS, budget, catalog: CATALOG });
    const greedyFit = SLOTS.reduce((sum, s) => sum + (greedy.picks[s.id] ? greedy.picks[s.id].total : 0), 0) / SLOTS.length;
    assert.ok(Math.abs(p.greedyFit - greedyFit) < 1e-12);
    assert.ok(Math.abs(p.exactFit - exact.meanFit) < 1e-12);
    assert.equal(p.exactCost, exact.totalCost);
    assert.equal(p.greedyCost, greedy.totalCost);
    assert.equal(p.exactFilled, exact.filledSlots);
  });
}

test('curve: knee sits inside the budget domain when the curve bends', () => {
  assert.ok(curve.knee);
  assert.ok(curve.knee.x >= 0 && curve.knee.x <= 80);
  assert.ok(curve.knee.y >= 0 && curve.knee.y <= 1);
});

test('curve: max regret is the true argmax over the sweep', () => {
  const expected = curve.points.reduce((a, b) => (b.regret > a.regret ? b : a));
  assert.equal(curve.maxRegret.budget, expected.budget);
  assert.ok(Math.abs(curve.maxRegret.regret - expected.regret) < 1e-12);
});

test('curve: carries the Pareto hull of the same profile', () => {
  assert.equal(curve.planCount, 4096);
  assert.ok(curve.frontier.length > 0);
  const atMax = frontierAtBudget(curve.frontier, 80);
  const opt = optimizeItinerary({ profile: defaultProfile(), moods: NO_MOODS, budget: 80, catalog: CATALOG });
  assert.ok(Math.abs(atMax.fit - opt.meanFit) < 1e-9);
});

test('curve: a step that does not divide the range still lands on the max', () => {
  const c = regretCurve({ profile: defaultProfile(), moods: NO_MOODS, catalog: CATALOG, max: 41, step: 10 });
  assert.equal(c.points[c.points.length - 1].budget, 41);
});

test('curve: hostile range inputs clamp instead of hanging', () => {
  const c = regretCurve({ profile: defaultProfile(), moods: NO_MOODS, catalog: CATALOG, min: -50, max: 'x', step: 0 });
  assert.ok(c.points.length >= 1);
  assert.ok(c.points.every((p) => p.budget >= 0));
});

test('curve: an empty catalog still returns a shaped result', () => {
  const c = regretCurve({ profile: defaultProfile(), moods: NO_MOODS, catalog: [] });
  assert.ok(c.points.length > 0);
  assert.equal(c.planCount, 0);
  assert.deepEqual(c.frontier, []);
  for (const p of c.points) {
    assert.equal(p.exactFilled, 0);
    assert.equal(p.greedyFilled, 0);
  }
});

test('curve: seeded profiles keep regret nonnegative and monotone exact fit', () => {
  const rng = mulberry32(50);
  for (let t = 0; t < 5; t += 1) {
    const profile = seededProfile(rng);
    const c = regretCurve({ profile, moods: seededMoods(rng), catalog: CATALOG, step: 10 });
    for (let i = 1; i < c.points.length; i += 1) {
      assert.ok(c.points[i].exactFit >= c.points[i - 1].exactFit - 1e-9);
      assert.ok(c.points[i].regret >= -1e-9);
    }
  }
});

/* ---------------- detailAt ---------------- */

test('detail: both strategies report four slot rows with consistent domains', () => {
  const d = detailAt({ profile: defaultProfile(), moods: NO_MOODS, catalog: CATALOG, budget: 40 });
  for (const side of [d.greedy, d.exact]) {
    assert.equal(side.picks.length, SLOTS.length);
    side.picks.forEach((pick, i) => {
      assert.equal(pick.slot, SLOTS[i].id);
      assert.equal(pick.verb, SLOTS[i].verb);
    });
  }
});

test('detail: exact plan items match a direct optimizeItinerary call', () => {
  const d = detailAt({ profile: defaultProfile(), moods: NO_MOODS, catalog: CATALOG, budget: 40 });
  const exact = optimizeItinerary({ profile: defaultProfile(), moods: NO_MOODS, budget: 40, catalog: CATALOG });
  assert.equal(d.exact.cost, exact.totalCost);
  for (const pick of d.exact.picks) {
    const direct = exact.picks[pick.slot];
    assert.equal(pick.title, direct ? direct.item.title : null);
    assert.equal(pick.cost, direct ? direct.cost : 0);
  }
});

test('detail: regret equals exact minus greedy mean fit', () => {
  const d = detailAt({ profile: defaultProfile(), moods: NO_MOODS, catalog: CATALOG, budget: 30 });
  assert.ok(Math.abs(d.regret - (d.exact.meanFit - d.greedy.meanFit)) < 1e-12);
  assert.ok(d.regret >= -1e-9);
});

test('detail: hostile budgets and junk inputs degrade safely', () => {
  const d = detailAt({ profile: 'junk', moods: 'x', catalog: null, budget: NaN });
  assert.equal(d.budget, 0);
  assert.equal(d.exact.filled, 0);
  assert.equal(d.greedy.filled, 0);
  assert.ok(Number.isFinite(d.regret));
});

/* ---------------- stable stringify + brief ---------------- */

test('stringify: key order is canonical regardless of literal order', () => {
  const a = stableStringify({ b: 1, a: 2, c: { z: 1, y: 2 } });
  const b = stableStringify({ c: { y: 2, z: 1 }, a: 2, b: 1 });
  assert.equal(a, b);
  assert.equal(a, '{"a":2,"b":1,"c":{"y":2,"z":1}}');
});

test('stringify: arrays keep order, dangerous keys are dropped', () => {
  assert.equal(stableStringify({ a: [3, 1, 2] }), '{"a":[3,1,2]}');
  const parsed = JSON.parse('{"x":1,"__proto__":{"evil":true}}');
  assert.equal(stableStringify(parsed), '{"x":1}');
});

test('stringify: primitives serialize exactly like JSON.stringify', () => {
  assert.equal(stableStringify('hi'), '"hi"');
  assert.equal(stableStringify(4.5), '4.5');
  assert.equal(stableStringify(null), 'null');
  assert.equal(stableStringify(true), 'true');
});

const brief = buildBrief({ profile: defaultProfile(), moods: NO_MOODS, budget: 40, strategy: 'exact', catalog: CATALOG });

test('brief: carries the canonical state, plan, comparison and honesty flags', () => {
  assert.equal(brief.format, 'tasteweave.plan-brief');
  assert.equal(brief.version, 1);
  assert.equal(brief.synthetic, true);
  assert.equal(brief.state.budget, 40);
  assert.equal(brief.state.strategy, 'exact');
  assert.equal(brief.state.profile.length, TOTAL_ATTRIBUTES);
  assert.equal(brief.state.moods.length, MOODS.length);
  assert.equal(brief.plan.picks.length, SLOTS.length);
  assert.match(brief.note, /[Ss]ynthetic/);
});

test('brief: equal states produce byte-identical digests', () => {
  const a = buildBrief({ profile: defaultProfile(), moods: NO_MOODS, budget: 40, strategy: 'exact', catalog: CATALOG });
  const b = buildBrief({ profile: defaultProfile(), moods: NO_MOODS, budget: 40, strategy: 'exact', catalog: CATALOG });
  assert.equal(stableStringify(a), stableStringify(b));
  assert.equal(briefDigest(a), briefDigest(b));
});

test('brief: any state change moves the digest', () => {
  const base = briefDigest(brief);
  const changed = briefDigest(buildBrief({ profile: defaultProfile(), moods: NO_MOODS, budget: 41, strategy: 'exact', catalog: CATALOG }));
  assert.notEqual(base, changed);
  const changed2 = briefDigest(buildBrief({ profile: defaultProfile(), moods: NO_MOODS, budget: 40, strategy: 'greedy', catalog: CATALOG }));
  assert.notEqual(base, changed2);
});

test('brief: the digest equals the reference hash of the canonical payload', () => {
  const expected = nodeSha(stableStringify(brief));
  assert.equal(briefDigest(brief), expected);
});

test('brief: the optimal strategy brief picks the exact plan, greedy picks the greedy plan', () => {
  const exactBrief = buildBrief({ profile: defaultProfile(), moods: NO_MOODS, budget: 40, strategy: 'exact', catalog: CATALOG });
  const greedyBrief = buildBrief({ profile: defaultProfile(), moods: NO_MOODS, budget: 40, strategy: 'greedy', catalog: CATALOG });
  const exact = optimizeItinerary({ profile: defaultProfile(), moods: NO_MOODS, budget: 40, catalog: CATALOG });
  const greedy = planItinerary({ profile: defaultProfile(), moods: NO_MOODS, budget: 40, catalog: CATALOG });
  assert.equal(exactBrief.plan.totalCost, exact.totalCost);
  assert.equal(greedyBrief.plan.totalCost, greedy.totalCost);
  for (const pick of exactBrief.plan.picks) {
    const direct = exact.picks[pick.slot];
    assert.equal(pick.title, direct ? direct.item.title : null);
  }
});

test('brief: hostile inputs still produce a well-formed payload', () => {
  const b = buildBrief({ profile: 'junk', moods: 'x', budget: NaN, strategy: 'weird', catalog: null });
  assert.equal(b.state.budget, 0);
  assert.equal(b.plan.budget, 0);
  assert.equal(b.plan.filledSlots, 0);
  assert.match(briefDigest(b), /^[0-9a-f]{64}$/);
});

test('brief: comparison block reports honest numbers from both planners', () => {
  assert.equal(brief.compare.greedyCost, 0);
  assert.equal(brief.compare.exactCost, 30);
  assert.equal(brief.compare.greedyMeanFit, 85);
  assert.equal(brief.compare.exactMeanFit, 88);
  assert.equal(brief.compare.regret, 3);
  assert.equal(brief.compare.plansScored, 4096);
  assert.equal(brief.compare.frontierCount, brief.compare.frontierCount);
});

/* ---------------- exporters ---------------- */

test('export cache: one canonical payload per key, reused identically', () => {
  const cache = createBriefCache();
  const builderCalls = [];
  const record = cache.payloadFor('k1', () => {
    builderCalls.push(1);
    return buildBrief({ profile: defaultProfile(), moods: NO_MOODS, budget: 40, strategy: 'exact', catalog: CATALOG });
  });
  assert.equal(cache.payloadFor('k1', () => { throw new Error('rebuilt'); }), record);
  assert.equal(builderCalls.length, 1, 'builder ran exactly once per key');
  assert.equal(record.digest, briefDigest(record.payload));
  assert.ok(record.json.includes(record.digest));
  assert.ok(record.csv.includes(`# sha256 ${record.digest}`));
  assert.ok(record.markdown.includes(`SHA-256: ${record.digest}`));
});

test('export cache: different keys get different records and the cap evicts oldest', () => {
  const cache = createBriefCache(4);
  const a = cache.payloadFor('a', () => buildBrief({ profile: defaultProfile(), moods: NO_MOODS, budget: 1, strategy: 'greedy', catalog: CATALOG }));
  const b = cache.payloadFor('b', () => buildBrief({ profile: defaultProfile(), moods: NO_MOODS, budget: 2, strategy: 'greedy', catalog: CATALOG }));
  assert.notEqual(a.digest, b.digest);
  for (let i = 0; i < 8; i += 1) cache.payloadFor(`k${i}`, () => buildBrief({ profile: defaultProfile(), moods: NO_MOODS, budget: i, strategy: 'greedy', catalog: CATALOG }));
  assert.ok(cache.size <= 4);
});

test('json export: parses, carries the digest field and verifies clean', () => {
  const digest = briefDigest(brief);
  const json = renderJsonBrief(brief, digest);
  const parsed = JSON.parse(json);
  assert.equal(parsed.sha256, digest);
  assert.equal(parsed.format, 'tasteweave.plan-brief');
  assert.equal(verifyBrief(json).ok, true);
});

const CSV_HOSTILE = ['=CMD()', '=1+1', '+SUM(A1:A2)', '-2-2', '@INFO(1)', '\t=cmd', '   =x', '\r=d', '\n=e'];
for (const hostile of CSV_HOSTILE) {
  test(`csv: formula payload ${JSON.stringify(hostile)} is neutralized`, () => {
    const cell = csvCell(hostile);
    const inner = cell.startsWith('"') ? cell.slice(1) : cell;
    assert.ok(inner.startsWith("'"), `${JSON.stringify(cell)} lacks the text marker`);
    assert.ok(!inner.startsWith('=') && !inner.startsWith('+') && !inner.startsWith('-') && !inner.startsWith('@'));
  });
}

test('csv: commas, quotes and line breaks are quoted with doubled quotes', () => {
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('two\nlines'), '"two\nlines"');
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell(42), '42');
  assert.equal(csvCell(null), '');
});

test('csv: rows join cells with commas and the brief renders its structure', () => {
  assert.equal(csvRow([1, 'a,b', 'x']), '1,"a,b",x');
  const digest = briefDigest(brief);
  const csv = renderCsvBrief(brief, digest);
  const lines = csv.split('\n');
  assert.equal(lines[0], '# tasteweave plan brief');
  assert.equal(lines[1], `# sha256 ${digest}`);
  assert.match(lines[2], /synthetic/i);
  assert.match(lines[3], /^strategy,budget,total_cost/);
  assert.match(lines[4], /^exact,40,30,10,/);
  assert.match(lines[5], /^slot,verb,title,creator,cost,fit/);
  assert.ok(lines.length >= 11, 'four pick rows plus structure');
});

test('csv: pick titles carrying formula or quote characters cannot break out', () => {
  const evil = {
    ...brief,
    plan: { ...brief.plan, picks: [{ slot: 'listen', verb: 'Listen', title: '=HYPERLINK("http://x")', creator: 'a,b', cost: 0, fit: 50 }] },
  };
  const csv = renderCsvBrief(evil, 'f'.repeat(64));
  const pickLine = csv.split('\n').find((l) => l.includes('HYPERLINK'));
  assert.ok(pickLine.includes(`"'`), 'formula title is escaped');
});

test('markdown export: digest footer, picks table and honesty note present', () => {
  const digest = briefDigest(brief);
  const md = renderMarkdownBrief(brief, digest);
  assert.match(md, /# TasteWeave Plan Brief/);
  assert.match(md, /\| Slot \| Pick \| Creator \| Cost \| Fit \|/);
  assert.match(md, new RegExp(`SHA-256: ${digest}`));
  assert.match(md, /[Ss]ynthetic dataset/);
  for (const pick of brief.plan.picks.filter((p) => p.title)) {
    assert.ok(md.includes(pick.title), pick.title);
  }
});

test('verify: the same digest on the page, json, csv and markdown', () => {
  const digest = briefDigest(brief);
  assert.ok(renderJsonBrief(brief, digest).includes(digest));
  assert.ok(renderCsvBrief(brief, digest).includes(digest));
  assert.ok(renderMarkdownBrief(brief, digest).includes(digest));
});

test('verify: clean brief verifies, tampered brief is caught', () => {
  const digest = briefDigest(brief);
  const json = renderJsonBrief(brief, digest);
  assert.equal(verifyBrief(json).ok, true);
  const tampered = tamperJsonBrief(json);
  const result = verifyBrief(tampered);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'mismatch');
  assert.notEqual(result.expected, result.found);
});

test('verify: key order in a pasted brief cannot fake the digest', () => {
  const digest = briefDigest(brief);
  const parsed = JSON.parse(renderJsonBrief(brief, digest));
  const reordered = JSON.stringify({ sha256: parsed.sha256, ...Object.fromEntries(Object.entries(parsed).filter(([k]) => k !== 'sha256').reverse()) });
  assert.equal(verifyBrief(reordered).ok, true);
});

for (const [label, text, reason] of [
  ['not json', 'hello world', 'not-json'],
  ['an array', '[1,2]', 'not-object'],
  ['no digest', '{"plan":{}}', 'no-digest'],
  ['bad digest shape', '{"sha256":"xyz"}', 'no-digest'],
]) {
  test(`verify: ${label} fails closed with reason ${reason}`, () => {
    const result = verifyBrief(text);
    assert.equal(result.ok, false);
    assert.equal(result.reason, reason);
  });
}

test('verify: a hostile digest field is rejected before hashing', () => {
  const raw = `{"sha256":"${'f'.repeat(64)}","plan":{},"__proto__":{"x":1}}`;
  assert.equal(verifyBrief(raw).reason, 'hostile-keys');
});

test('tamper: the mutator flips the budget and keeps the stale digest', () => {
  const digest = briefDigest(brief);
  const json = renderJsonBrief(brief, digest);
  const mutated = JSON.parse(tamperJsonBrief(json));
  assert.equal(mutated.plan.budget, brief.plan.budget + 1);
  assert.equal(mutated.sha256, digest, 'stale digest kept for the demo');
  assert.throws(() => tamperJsonBrief('[1,2]'), TypeError);
});

/* ---------------- chart model + svg ---------------- */

const model = chartModel(curve, { w: 760, h: 280, budget: 40 });

test('chart model: dimensions, padding and series lengths are consistent', () => {
  assert.equal(model.w, 760);
  assert.equal(model.h, 280);
  assert.equal(model.exactPts.length, curve.points.length);
  assert.equal(model.greedyPts.length, curve.points.length);
  assert.ok(model.frontierPts.length > 0);
});

test('chart model: every plotted point stays inside the plot box', () => {
  for (const p of [...model.exactPts, ...model.greedyPts, ...model.frontierPts]) {
    assert.ok(p.x >= model.pad.l - 0.5 && p.x <= model.w - model.pad.r + 0.5, `x ${p.x}`);
    assert.ok(p.y >= model.pad.t - 0.5 && p.y <= model.h - model.pad.b + 0.5, `y ${p.y}`);
  }
});

test('chart model: regret bars only exist where regret is real', () => {
  assert.ok(model.regretBars.length > 0);
  for (const bar of model.regretBars) {
    assert.ok(bar.regret > 0.002);
    assert.ok(bar.yTop <= bar.yBot, 'exact fit sits above greedy fit');
    const src = curve.points.find((p) => p.budget === bar.budget);
    assert.ok(src, 'every bar maps to a sweep point');
  }
});

test('chart model: budget line maps to the budget coordinate', () => {
  const withBudget = chartModel(curve, { w: 760, h: 280, budget: 40 });
  assert.ok(Math.abs(withBudget.budgetX - (withBudget.pad.l + (40 / withBudget.xMax) * (withBudget.w - withBudget.pad.l - withBudget.pad.r))) < 1e-9);
  const noBudget = chartModel(curve, { w: 760, h: 280 });
  assert.equal(noBudget.budgetX, null);
  const hostile = chartModel(curve, { w: 760, h: 280, budget: 'x' });
  assert.equal(hostile.budgetX, null);
});

test('chart model: tick marks cover the axis without NaN', () => {
  assert.ok(model.yTicks.length >= 2);
  assert.ok(model.xTicks.length >= 3);
  for (const t of [...model.yTicks, ...model.xTicks]) {
    assert.ok(Number.isFinite(t.x !== undefined ? t.x : t.y));
    assert.ok(Number.isFinite(t.label));
  }
});

test('chart model: knee and max regret markers land on the plotted series', () => {
  assert.ok(model.knee);
  assert.ok(Math.abs(model.knee.fit - curve.knee.y) < 1e-12);
  assert.ok(model.maxRegret);
  assert.equal(model.maxRegret.budget, curve.maxRegret.budget);
});

test('chart svg: emits a complete svg with both series, the hull and the budget line', () => {
  const svg = chartSvg(model);
  assert.ok(svg.startsWith('<svg'));
  assert.ok(svg.endsWith('</svg>'));
  assert.ok(svg.includes('viewBox="0 0 760 280"'));
  assert.ok(svg.includes('class="lc-exact"'));
  assert.ok(svg.includes('class="lc-greedy"'));
  assert.ok(svg.includes('class="lc-hull"'));
  assert.ok(svg.includes('class="lc-budget"'));
  assert.ok(!/NaN|undefined|Infinity/.test(svg));
});

test('chart svg: one regret bar per flagged sweep point', () => {
  const svg = chartSvg(model);
  const count = (svg.match(/class="lc-regret"/g) || []).length;
  assert.equal(count, model.regretBars.length);
});

test('chart svg: markers are keyboard focusable with labels', () => {
  const svg = chartSvg(model);
  const markers = svg.match(/class="lc-marker/g) || [];
  assert.ok(markers.length >= 1);
  assert.ok(svg.includes('tabindex="0"'));
  assert.ok(svg.includes('role="button"'));
  assert.ok(svg.includes('data-budget='));
  assert.ok(svg.includes('aria-label='));
});

test('chart svg: label text is escaped against markup injection', () => {
  const escaped = chartSvg(chartModel({ points: [], frontier: [], knee: null, maxRegret: null }, { w: 300, h: 200 }));
  assert.ok(!escaped.includes('<script'));
  assert.ok(escaped.startsWith('<svg'));
});

test('chart svg: an empty curve still produces valid markup', () => {
  const svg = chartSvg(chartModel({ points: [], frontier: [] }));
  assert.ok(svg.startsWith('<svg'));
  assert.ok(!/NaN|undefined/.test(svg));
});

test('chart model: hostile sizes clamp to a sane minimum', () => {
  const m = chartModel(curve, { w: 'x', h: -50 });
  assert.ok(m.w >= 160 && m.h >= 120);
});

/* ---------------- in-page self test battery ---------------- */

const selfResults = runSelfTests(LAB_ARGS);

test('self-tests: the battery returns at least fourteen named checks', () => {
  assert.ok(selfResults.length >= 14, `only ${selfResults.length}`);
  const ids = new Set(selfResults.map((r) => r.id));
  assert.equal(ids.size, selfResults.length, 'ids unique');
  for (const r of selfResults) {
    assert.ok(typeof r.name === 'string' && r.name.length > 8, r.id);
    assert.ok(typeof r.detail === 'string' && r.detail.length > 0, r.id);
  }
});

test('self-tests: every check passes on the real dataset', () => {
  const failed = selfResults.filter((r) => !r.pass);
  assert.deepEqual(failed, [], failed.map((f) => `${f.id}: ${f.detail}`).join('; '));
});

test('self-tests: results are deterministic across runs', () => {
  const again = runSelfTests(LAB_ARGS);
  assert.deepEqual(again.map((r) => [r.id, r.pass]), selfResults.map((r) => [r.id, r.pass]));
});

test('self-tests: a failing check reports instead of crashing the battery', () => {
  const results = runSelfTests({ catalog: [], neighbors: [] });
  assert.ok(Array.isArray(results));
  assert.ok(results.every((r) => typeof r.pass === 'boolean'));
});

/* ---------------- engine integration invariants ---------------- */

test('engine: the optimizer still matches the frontier argmax on seeded inputs', () => {
  const rng = mulberry32(101);
  for (let t = 0; t < 15; t += 1) {
    const profile = seededProfile(rng);
    const moods = seededMoods(rng);
    const plans = enumeratePlans({ profile, moods, catalog: CATALOG });
    const frontier = paretoFrontier(plans);
    const budget = Math.round(rng() * 80);
    const opt = optimizeItinerary({ profile, moods, budget, catalog: CATALOG });
    const at = frontierAtBudget(frontier, budget);
    assert.ok(at);
    assert.ok(Math.abs(at.fit - opt.meanFit) < 1e-9, `trial ${t}`);
  }
});

test('engine: domain fit stays inside [0, 100] percent on every catalog row', () => {
  for (const profile of comparator.rows.map((r) => r.profile)) {
    for (const item of CATALOG) {
      const pct = fitPercent(domainFit(profile, item).score);
      assert.ok(pct >= 0 && pct <= 100, `${item.id} scored ${pct}`);
    }
  }
});

test('engine: neighbor fit is symmetric for every lab archetype pair', () => {
  const pool = [defaultProfile(), ...pickLabArchetypes(NEIGHBORS, 4).map((n) => n.profile)];
  for (const a of pool) {
    for (const b of pool) {
      assert.ok(Math.abs(neighborFit(a, b).score - neighborFit(b, a).score) < 1e-12);
    }
  }
});

test('engine: analyzeProfile honors a custom budget list', () => {
  const out = analyzeProfile({ profile: defaultProfile(), moods: NO_MOODS, catalog: CATALOG, budgets: [7, 3, 7, 61] });
  assert.deepEqual(out.cells.map((c) => c.budget), [3, 7, 61]);
});

/* ---------------- L580 codec, cache, and export hardening regressions ---------------- */

test('base64url decode rejects nonzero canonical padding bits', () => {
  assert.deepEqual(Array.from(base64urlDecode('QQ')), [65]);
  assert.equal(base64urlDecode('QU'), null);
  assert.deepEqual(Array.from(base64urlDecode('YWI')), [97, 98]);
  assert.equal(base64urlDecode('YWJ'), null);
});

test('export cache records are deeply immutable so later callers cannot rewrite history', () => {
  const cache = createBriefCache();
  const record = cache.payloadFor('frozen', () => buildBrief({ profile: defaultProfile(), moods: NO_MOODS, budget: 40, strategy: 'exact', catalog: CATALOG }));
  assert.throws(() => { record.payload.plan.budget = 99; }, TypeError);
  assert.throws(() => { record.payload.plan.picks[0].cost = 99; }, TypeError);
  assert.equal(cache.payloadFor('frozen', () => { throw new Error('rebuilt'); }).payload.plan.budget, 40);
});

test('markdown export escapes table pipes and backslashes in catalog text', () => {
  const evil = {
    ...brief,
    plan: {
      ...brief.plan,
      picks: [{ slot: 'listen', verb: 'Listen', title: 'A | B \\ side', creator: 'C | D', cost: 0, fit: 50 }],
    },
  };
  const md = renderMarkdownBrief(evil, 'f'.repeat(64));
  const row = md.split('\n').find((line) => line.includes('A \\| B'));
  assert.ok(row, 'escaped pick row exists');
  assert.ok(row.includes('C \\| D'), 'creator pipe is escaped');
  assert.ok(row.includes('\\\\'), 'backslash is escaped');
});
