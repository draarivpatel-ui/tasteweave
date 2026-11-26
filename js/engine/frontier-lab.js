// The Optimality and Regret Lab engine. Everything here is pure JavaScript:
// no DOM, no network, no dependencies. It runs the greedy slot-share planner
// and the exact multiple-choice knapsack optimizer side by side across a
// budget ladder, maps the regret gap between them, exports an audited plan
// brief stamped with a pure-JS FIPS 180-4 SHA-256 digest, and round-trips the
// whole lab state through a strict, fail-closed #tw= URL hash codec.

import {
  DOMAINS,
  ATTRIBUTES,
  TOTAL_ATTRIBUTES,
  defaultProfile,
  isValidProfile,
  clampAttr,
  attrIds,
} from './profile.js';
import { MOODS } from './moods.js';
import { domainFit, neighborFit, fitPercent, isScorableItem } from './similarity.js';
import { SLOTS, planItinerary } from './itinerary.js';
import { optimizeItinerary, enumeratePlans, paretoFrontier, frontierAtBudget } from './optimizer.js';

export const LAB_BUDGETS = Object.freeze([0, 20, 40, 60, 80]);
export const CURVE_MIN = 0;
export const CURVE_MAX = 80;
export const CURVE_STEP = 2;
export const CODEC_VERSION = 1;

// The four synthetic archetypes the comparator runs next to the live sliders.
// Picked for spread: a quiet rereader, a loud street-food chaser, a deep cut
// hunter, and a tender mainstream romantic. Missing or invalid ids are
// skipped, then filled from the remaining pool so the table always shows
// four distinct archetypes when the dataset provides them.
export const LAB_NEIGHBOR_IDS = Object.freeze([
  'cabin-rereader',
  'night-market-walker',
  'deep-cut-archivist',
  'velvet-cinema-romantic',
]);

/* ------------------------------------------------------------------ *
 * UTF-8 and base64url plumbing (hand rolled, dependency free)
 * ------------------------------------------------------------------ */

const textEncoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;
const textDecoderFatal = typeof TextDecoder === 'function' ? new TextDecoder('utf-8', { fatal: true }) : null;

export function utf8Bytes(text) {
  if (!textEncoder) throw new Error('TextEncoder unavailable');
  return textEncoder.encode(String(text));
}

export function utf8Text(bytes) {
  if (!textDecoderFatal) throw new Error('TextDecoder unavailable');
  return textDecoderFatal.decode(bytes);
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function base64urlEncode(bytes) {
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = '';
  for (let i = 0; i < src.length; i += 3) {
    const b0 = src[i];
    const b1 = i + 1 < src.length ? src[i + 1] : -1;
    const b2 = i + 2 < src.length ? src[i + 2] : -1;
    out += B64_ALPHABET[b0 >> 2];
    out += B64_ALPHABET[((b0 & 3) << 4) | (b1 < 0 ? 0 : b1 >> 4)];
    if (b1 >= 0) out += B64_ALPHABET[((b1 & 15) << 2) | (b2 < 0 ? 0 : b2 >> 6)];
    if (b2 >= 0) out += B64_ALPHABET[b2 & 63];
  }
  return out;
}

const B64_REVERSE = (() => {
  const map = new Map();
  for (let i = 0; i < B64_ALPHABET.length; i += 1) map.set(B64_ALPHABET[i], i);
  return map;
})();

export function base64urlDecode(text) {
  if (typeof text !== 'string' || text.length === 0) return null;
  if (text.length % 4 === 1) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  const out = [];
  for (let i = 0; i < text.length; i += 4) {
    const c0 = B64_REVERSE.get(text[i]);
    const c1 = B64_REVERSE.get(text[i + 1]);
    const c2 = i + 2 < text.length ? B64_REVERSE.get(text[i + 2]) : -1;
    const c3 = i + 3 < text.length ? B64_REVERSE.get(text[i + 3]) : -1;
    if (c2 < 0 && (c1 & 15) !== 0) return null;
    if (c2 >= 0 && c3 < 0 && (c2 & 3) !== 0) return null;
    out.push((c0 << 2) | (c1 >> 4));
    if (c2 >= 0) out.push(((c1 & 15) << 4) | (c2 >> 2));
    if (c3 >= 0) out.push(((c2 & 3) << 6) | c3);
  }
  return new Uint8Array(out);
}

/* ------------------------------------------------------------------ *
 * SHA-256, FIPS 180-4, pure JavaScript. The page never calls SubtleCrypto:
 * the brief digest must come from code the test suite can read line by line.
 * ------------------------------------------------------------------ */

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_H0 = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

function rotr(x, n) {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

export function sha256Bytes(input) {
  const bytes = typeof input === 'string' ? utf8Bytes(input) : input;
  if (!(bytes instanceof Uint8Array)) throw new TypeError('sha256Bytes expects a string or Uint8Array');
  const h = SHA256_H0.slice();
  const w = new Uint32Array(64);
  const bitLength = bytes.length * 8;
  const paddedLength = (Math.floor((bytes.length + 8) / 64) + 1) * 64;
  const msg = new Uint8Array(paddedLength);
  msg.set(bytes);
  msg[bytes.length] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 4294967296));
  view.setUint32(paddedLength - 4, bitLength >>> 0);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h[0];
    let b = h[1];
    let c = h[2];
    let d = h[3];
    let e = h[4];
    let f = h[5];
    let g = h[6];
    let hh = h[7];
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
  const out = new Uint8Array(32);
  const hv = new DataView(out.buffer);
  for (let i = 0; i < 8; i += 1) hv.setUint32(i * 4, h[i]);
  return out;
}

export function sha256Hex(input) {
  return Array.from(sha256Bytes(input), (b) => b.toString(16).padStart(2, '0')).join('');
}

/* ------------------------------------------------------------------ *
 * Canonical lab state and the strict #tw= share codec
 * ------------------------------------------------------------------ */

function clampNumber(value, lo, hi, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

function clampInt(value, lo, hi, fallback) {
  return Math.round(clampNumber(value, lo, hi, fallback));
}

// The app-shaped state {profile, moods, budget, strategy, archetype, labOpen}
// normalized into the exact shape the codec serializes. Tolerant: anything
// missing or invalid falls back to a documented default, never throws.
export function canonicalState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const profile = defaultProfile();
  if (src.profile && typeof src.profile === 'object') {
    for (const d of DOMAINS) {
      const cell = src.profile[d.id];
      if (!cell || typeof cell !== 'object') continue;
      for (const a of ATTRIBUTES[d.id]) {
        if (Object.prototype.hasOwnProperty.call(cell, a.id)) profile[d.id][a.id] = clampAttr(cell[a.id]);
      }
    }
  }
  const moods = {};
  for (const mood of MOODS) {
    const rawValue = src.moods && typeof src.moods === 'object' ? src.moods[mood.id] : 0;
    moods[mood.id] = clampInt(rawValue, 0, 100, 0);
  }
  const strategyRaw = src.strategy;
  const strategy = strategyRaw === 'exact' || strategyRaw === 'optimal' ? 'exact' : 'greedy';
  const archetypeRaw = src.archetype;
  const archetype =
    typeof archetypeRaw === 'string' && /^[a-z0-9-]{1,64}$/.test(archetypeRaw) ? archetypeRaw : 'you';
  return {
    profile,
    moods,
    budget: clampInt(src.budget, 0, CURVE_MAX, 0),
    strategy,
    archetype,
    labOpen: src.labOpen === false || src.labOpen === 0 ? 0 : 1,
  };
}

export function stateToShareObject(state) {
  const c = canonicalState(state);
  return {
    v: CODEC_VERSION,
    p: attrIds().map((key) => {
      const [d, a] = key.split('.');
      return c.profile[d][a];
    }),
    m: MOODS.map((mood) => c.moods[mood.id]),
    b: c.budget,
    s: c.strategy,
    a: c.archetype,
    l: c.labOpen,
  };
}

export function encodeShareState(state) {
  return `tw=${base64urlEncode(utf8Bytes(JSON.stringify(stateToShareObject(state))))}`;
}

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function hasDangerousKey(value, depth) {
  if (depth > 8 || !value || typeof value !== 'object') return false;
  for (const key of DANGEROUS_KEYS) {
    if (Object.prototype.hasOwnProperty.call(value, key)) return true;
  }
  const entries = Array.isArray(value) ? value : Object.values(value);
  return entries.some((entry) => entry && typeof entry === 'object' && hasDangerousKey(entry, depth + 1));
}

// Fail closed: a malformed, hostile or surprising payload returns null instead
// of a half-restored state. Types must match exactly; numeric ranges are then
// normalized into bounds, because a shared link should still open when one
// number drifted out of range rather than dying on the floor.
export function decodeShareState(input) {
  if (typeof input !== 'string') return null;
  let text = input.trim();
  if (text.startsWith('#')) text = text.slice(1);
  if (!text.startsWith('tw=')) return null;
  const bytes = base64urlDecode(text.slice(3));
  if (!bytes) return null;
  let parsed;
  try {
    parsed = JSON.parse(utf8Text(bytes));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  if (hasDangerousKey(parsed, 0)) return null;
  for (const key of ['v', 'p', 'm', 'b', 's', 'a', 'l']) {
    if (!Object.prototype.hasOwnProperty.call(parsed, key)) return null;
  }
  if (parsed.v !== CODEC_VERSION) return null;
  const { p, m, b, s, a, l } = parsed;
  if (!Array.isArray(p) || p.length !== TOTAL_ATTRIBUTES) return null;
  if (!p.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  if (!Array.isArray(m) || m.length !== MOODS.length) return null;
  if (!m.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  if (typeof b !== 'number' || !Number.isFinite(b)) return null;
  if (s !== 'greedy' && s !== 'exact') return null;
  if (typeof a !== 'string' || !/^[a-z0-9-]{1,64}$/.test(a)) return null;
  if (l !== 0 && l !== 1 && l !== false && l !== true) return null;

  const profile = defaultProfile();
  attrIds().forEach((key, index) => {
    const [d, attr] = key.split('.');
    profile[d][attr] = clampAttr(p[index]);
  });
  const moods = {};
  MOODS.forEach((mood, index) => {
    moods[mood.id] = clampInt(m[index], 0, 100, 0);
  });
  return {
    version: CODEC_VERSION,
    profile,
    moods,
    budget: clampInt(b, 0, CURVE_MAX, 0),
    strategy: s,
    archetype: a,
    labOpen: l === 1 || l === true ? 1 : 0,
  };
}

/* ------------------------------------------------------------------ *
 * The five profile budget ladder and the regret curve
 * ------------------------------------------------------------------ */

function meanPickFit(result) {
  let sum = 0;
  for (const slot of SLOTS) sum += result.picks[slot.id] ? result.picks[slot.id].total : 0;
  return sum / SLOTS.length;
}

function filledCount(result) {
  return SLOTS.filter((slot) => result.picks[slot.id]).length;
}

export function pickLabArchetypes(neighbors, count = 4) {
  const pool = Array.isArray(neighbors) ? neighbors : [];
  const byId = new Map(pool.map((n) => [n && n.id, n]));
  const picked = [];
  const seen = new Set();
  for (const id of LAB_NEIGHBOR_IDS) {
    const neighbor = byId.get(id);
    if (neighbor && isValidProfile(neighbor.profile) && !seen.has(id)) {
      picked.push(neighbor);
      seen.add(id);
    }
  }
  for (const neighbor of pool) {
    if (picked.length >= count) break;
    if (neighbor && !seen.has(neighbor.id) && isValidProfile(neighbor.profile)) {
      picked.push(neighbor);
      seen.add(neighbor.id);
    }
  }
  return picked.slice(0, count);
}

function safeCatalog(catalog) {
  return Array.isArray(catalog) ? catalog.filter(isScorableItem) : [];
}

function clampBudgetList(budgets) {
  const list = Array.isArray(budgets) ? budgets : LAB_BUDGETS;
  const clean = [...new Set(list.map((b) => clampInt(b, 0, CURVE_MAX, 0)))].sort((x, y) => x - y);
  return clean.length ? clean : [...LAB_BUDGETS];
}

// One profile row: the plan enumeration and Pareto hull (budget independent),
// then greedy and exact answers at every ladder step.
export function analyzeProfile({ profile, moods, catalog, budgets = LAB_BUDGETS }) {
  const safeProfile = isValidProfile(profile) ? profile : defaultProfile();
  const cat = safeCatalog(catalog);
  const args = { profile: safeProfile, moods: moods || {}, catalog: cat };
  const plans = enumeratePlans(args);
  const frontier = paretoFrontier(plans);
  const cells = clampBudgetList(budgets).map((budget) => {
    const greedy = planItinerary({ ...args, budget });
    const exact = optimizeItinerary({ ...args, budget });
    const greedyFit = meanPickFit(greedy);
    return {
      budget,
      greedy: { meanFit: greedyFit, cost: greedy.totalCost, filled: filledCount(greedy) },
      exact: { meanFit: exact.meanFit, cost: exact.totalCost, filled: exact.filledSlots },
      regret: exact.meanFit - greedyFit,
    };
  });
  return {
    cells,
    planCount: plans.length,
    frontierCount: frontier.length,
    compression: plans.length ? frontier.length / plans.length : 0,
    frontier,
    knee: kneePoint(cells.map((cell) => ({ x: cell.budget, y: cell.exact.meanFit }))),
  };
}

// Max distance from the chord joining the curve ends: the classic knee of a
// diminishing returns curve. Returns null on a flat or degenerate curve.
export function kneePoint(points) {
  const pts = (Array.isArray(points) ? points : []).filter(
    (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y)
  );
  if (pts.length < 3) return null;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const dx = last.x - first.x;
  const dy = last.y - first.y;
  const denom = Math.hypot(dx, dy);
  if (denom <= 1e-12) return null;
  let best = null;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const distance = Math.abs(dy * pts[i].x - dx * pts[i].y + last.x * first.y - last.y * first.x) / denom;
    if (!best || distance > best.distance + 1e-15) best = { index: i, x: pts[i].x, y: pts[i].y, distance };
  }
  return best && best.distance > 1e-9 ? best : null;
}

// Marginal fit bought per dollar between consecutive ladder steps.
export function marginalGains(cells) {
  const list = Array.isArray(cells) ? cells : [];
  const out = [];
  for (let i = 1; i < list.length; i += 1) {
    const spent = list[i].budget - list[i - 1].budget;
    out.push({
      from: list[i - 1].budget,
      to: list[i].budget,
      perDollar: spent > 0 ? (list[i].exact.meanFit - list[i - 1].exact.meanFit) / spent : 0,
    });
  }
  return out;
}

// The full comparator: the live profile plus four synthetic archetypes, each
// analyzed on the ladder. Violations are collected, not thrown, so the table
// can say so honestly if an invariant ever fails.
export function buildComparator({ profile, moods, catalog, neighbors, budgets = LAB_BUDGETS }) {
  const rows = [];
  const live = analyzeProfile({ profile, moods, catalog, budgets });
  rows.push({ id: 'you', name: 'Your Sliders', source: 'live', profile: isValidProfile(profile) ? profile : defaultProfile(), ...live });
  for (const neighbor of pickLabArchetypes(neighbors, 4)) {
    rows.push({
      id: neighbor.id,
      name: neighbor.name,
      source: 'archetype',
      profile: neighbor.profile,
      ...analyzeProfile({ profile: neighbor.profile, moods, catalog, budgets }),
    });
  }
  const violations = [];
  for (const row of rows) {
    let lastExact = -Infinity;
    let lastGreedy = -Infinity;
    for (const cell of row.cells) {
      if (cell.exact.meanFit < cell.greedy.meanFit - 1e-9) {
        violations.push({ row: row.id, budget: cell.budget, kind: 'exact-below-greedy' });
      }
      if (cell.exact.cost > cell.budget || cell.greedy.cost > cell.budget) {
        violations.push({ row: row.id, budget: cell.budget, kind: 'over-budget' });
      }
      if (cell.exact.meanFit < lastExact - 1e-9) {
        violations.push({ row: row.id, budget: cell.budget, kind: 'exact-not-monotone' });
      }
      if (cell.greedy.meanFit < lastGreedy - 1e-9) {
        violations.push({ row: row.id, budget: cell.budget, kind: 'greedy-not-monotone' });
      }
      lastExact = cell.exact.meanFit;
      lastGreedy = cell.greedy.meanFit;
    }
  }
  return { rows, violations };
}

// The regret curve: greedy versus exact across the sweep at fine steps, plus
// the Pareto hull the exact curve rides on.
export function regretCurve({ profile, moods, catalog, min = CURVE_MIN, max = CURVE_MAX, step = CURVE_STEP }) {
  const lo = clampInt(min, 0, CURVE_MAX, 0);
  const hi = Math.max(lo, clampInt(max, 0, 1000, CURVE_MAX));
  const width = Math.max(1, clampInt(step, 1, Math.max(1, hi - lo), CURVE_STEP));
  const safeProfile = isValidProfile(profile) ? profile : defaultProfile();
  const cat = safeCatalog(catalog);
  const args = { profile: safeProfile, moods: moods || {}, catalog: cat };
  const points = [];
  for (let b = lo; b <= hi; b += width) {
    points.push(curvePoint(args, b));
  }
  if (points.length && points[points.length - 1].budget < hi) points.push(curvePoint(args, hi));
  const plans = enumeratePlans(args);
  const frontier = paretoFrontier(plans);
  const knee = kneePoint(points.map((p) => ({ x: p.budget, y: p.exactFit })));
  let maxRegret = null;
  for (const p of points) {
    if (!maxRegret || p.regret > maxRegret.regret + 1e-15) {
      maxRegret = { budget: p.budget, regret: p.regret, greedyFit: p.greedyFit, exactFit: p.exactFit };
    }
  }
  return { points, knee, maxRegret, frontier, planCount: plans.length, frontierCount: frontier.length, max: hi, step: width };
}

function curvePoint(args, budget) {
  const greedy = planItinerary({ ...args, budget });
  const exact = optimizeItinerary({ ...args, budget });
  const greedyFit = meanPickFit(greedy);
  return {
    budget,
    greedyFit,
    greedyCost: greedy.totalCost,
    greedyFilled: filledCount(greedy),
    exactFit: exact.meanFit,
    exactCost: exact.totalCost,
    exactFilled: exact.filledSlots,
    regret: exact.meanFit - greedyFit,
  };
}

// The detail a knee marker shows on focus: both plans at that budget.
export function detailAt({ profile, moods, catalog, budget }) {
  const safeProfile = isValidProfile(profile) ? profile : defaultProfile();
  const cat = safeCatalog(catalog);
  const safeBudget = clampInt(budget, 0, 1000, 0);
  const args = { profile: safeProfile, moods: moods || {}, catalog: cat, budget: safeBudget };
  const greedy = planItinerary(args);
  const exact = optimizeItinerary(args);
  const picksOf = (result) =>
    SLOTS.map((slot) => {
      const pick = result.picks[slot.id];
      return pick
        ? { slot: slot.id, verb: slot.verb, title: pick.item.title, creator: pick.item.creator, cost: pick.cost, fitPct: fitPercent(pick.total) }
        : { slot: slot.id, verb: slot.verb, title: null, cost: 0, fitPct: 0 };
    });
  return {
    budget: safeBudget,
    greedy: { picks: picksOf(greedy), cost: greedy.totalCost, meanFit: meanPickFit(greedy), filled: filledCount(greedy) },
    exact: { picks: picksOf(exact), cost: exact.totalCost, meanFit: exact.meanFit, filled: exact.filledSlots },
    regret: exact.meanFit - meanPickFit(greedy),
  };
}

/* ------------------------------------------------------------------ *
 * The audited plan brief: one canonical payload, one digest, every surface
 * ------------------------------------------------------------------ */

// Key order is fixed by construction, so equal states always stringify to the
// same bytes and therefore the same digest.
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value)
    .filter((key) => !DANGEROUS_KEYS.has(key))
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

export function buildBrief({ profile, moods, budget, strategy, catalog }) {
  const c = canonicalState({ profile, moods, budget, strategy });
  const cat = safeCatalog(catalog);
  const args = { profile: c.profile, moods: c.moods, catalog: cat };
  const greedy = planItinerary({ ...args, budget: c.budget });
  const exact = optimizeItinerary({ ...args, budget: c.budget });
  const active = c.strategy === 'exact' ? exact : greedy;
  const plans = enumeratePlans(args);
  const frontier = paretoFrontier(plans);
  const pickRows = SLOTS.map((slot) => {
    const pick = active.picks[slot.id];
    return pick
      ? { slot: slot.id, verb: slot.verb, title: pick.item.title, creator: pick.item.creator, cost: pick.cost, fit: fitPercent(pick.total) }
      : { slot: slot.id, verb: slot.verb, title: null, creator: null, cost: 0, fit: 0 };
  });
  return {
    format: 'tasteweave.plan-brief',
    version: CODEC_VERSION,
    synthetic: true,
    note: 'Synthetic dataset: every title, creator and score is invented and computed locally.',
    state: {
      profile: attrIds().map((key) => {
        const [d, a] = key.split('.');
        return c.profile[d][a];
      }),
      moods: MOODS.map((mood) => c.moods[mood.id]),
      budget: c.budget,
      strategy: c.strategy,
    },
    plan: {
      strategy: c.strategy,
      budget: c.budget,
      totalCost: active.totalCost,
      headroom: active.headroom,
      meanFit: fitPercent(c.strategy === 'exact' ? exact.meanFit : meanPickFit(greedy)),
      filledSlots: c.strategy === 'exact' ? exact.filledSlots : filledCount(greedy),
      picks: pickRows,
    },
    compare: {
      greedyMeanFit: fitPercent(meanPickFit(greedy)),
      exactMeanFit: fitPercent(exact.meanFit),
      regret: fitPercent(exact.meanFit) - fitPercent(meanPickFit(greedy)),
      greedyCost: greedy.totalCost,
      exactCost: exact.totalCost,
      plansScored: plans.length,
      frontierCount: frontier.length,
    },
  };
}

export function briefDigest(payload) {
  return sha256Hex(stableStringify(payload));
}

export function renderJsonBrief(payload, digest) {
  return JSON.stringify({ ...payload, sha256: digest }, null, 2);
}

// Formula-safe CSV: any cell that could open a spreadsheet formula gets a
// leading apostrophe, and anything with a comma, quote or line break is
// quoted with doubled quotes. Applied to every cell, not just titles.
export function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  const lead = (/^[\s\p{Cf}\p{Cc}]*/u.exec(s) || [''])[0];
  const first = s.charAt(lead.length);
  const plainNumber = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s.slice(lead.length));
  if (lead.length > 0 || (first !== '' && '=+-@'.indexOf(first) !== -1 && !(first === '-' && plainNumber))) s = `'${s}`;
  if (/[",\n\r']/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function csvRow(values) {
  return values.map(csvCell).join(',');
}

export function renderCsvBrief(payload, digest) {
  const lines = [
    '# tasteweave plan brief',
    `# sha256 ${digest}`,
    '# synthetic dataset: every entry is invented',
    csvRow(['strategy', 'budget', 'total_cost', 'headroom', 'mean_fit', 'filled_slots', 'greedy_fit', 'exact_fit', 'regret', 'plans_scored', 'frontier_count']),
    csvRow([
      payload.plan.strategy,
      payload.plan.budget,
      payload.plan.totalCost,
      payload.plan.headroom,
      payload.plan.meanFit,
      payload.plan.filledSlots,
      payload.compare.greedyMeanFit,
      payload.compare.exactMeanFit,
      payload.compare.regret,
      payload.compare.plansScored,
      payload.compare.frontierCount,
    ]),
    csvRow(['slot', 'verb', 'title', 'creator', 'cost', 'fit']),
    ...payload.plan.picks.map((pick) => csvRow([pick.slot, pick.verb, pick.title || '(empty)', pick.creator || '', pick.cost, pick.fit])),
  ];
  return `${lines.join('\n')}\n`;
}

function markdownCell(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
}

export function renderMarkdownBrief(payload, digest) {
  const picks = payload.plan.picks
    .map((pick) => `| ${markdownCell(pick.verb)} | ${markdownCell(pick.title || '(empty)')} | ${markdownCell(pick.creator || '')} | $${pick.cost} | ${pick.fit} |`)
    .join('\n');
  return [
    '# TasteWeave Plan Brief',
    '',
    `Strategy ${payload.plan.strategy}, budget $${payload.plan.budget}, total cost $${payload.plan.totalCost}, headroom $${payload.plan.headroom}.`,
    `Mean fit ${payload.plan.meanFit} across ${payload.plan.filledSlots} filled slots.`,
    '',
    '| Slot | Pick | Creator | Cost | Fit |',
    '| --- | --- | --- | --- | --- |',
    picks,
    '',
    `Slot shares reach mean fit ${payload.compare.greedyMeanFit} for $${payload.compare.greedyCost}; the exact optimum reaches ${payload.compare.exactMeanFit} for $${payload.compare.exactCost}, a regret gap of ${payload.compare.regret} points.`,
    `${payload.compare.plansScored} complete plans scored, ${payload.compare.frontierCount} on the Pareto frontier.`,
    '',
    'Synthetic dataset: every title, creator and score is invented and computed locally.',
    '',
    `SHA-256: ${digest}`,
    '',
  ].join('\n');
}

// ONE canonical digest-stamped payload per state key. The on-page fingerprint,
// the JSON download, the CSV provenance header and the Markdown footer all
// read from the same cached object, so they can never drift apart.
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

export function createBriefCache(limit = 16) {
  const map = new Map();
  const cap = Math.max(1, Math.round(Number(limit) || 16));
  return {
    payloadFor(key, builder) {
      const k = String(key);
      if (map.has(k)) return map.get(k);
      const payload = builder();
      const digest = briefDigest(payload);
      const record = deepFreeze({
        payload,
        digest,
        json: renderJsonBrief(payload, digest),
        csv: renderCsvBrief(payload, digest),
        markdown: renderMarkdownBrief(payload, digest),
      });
      map.set(k, record);
      if (map.size > cap) map.delete(map.keys().next().value);
      return record;
    },
    get size() {
      return map.size;
    },
  };
}

// Verification is unkeyed tamper detection, not a signature: the digest covers
// the payload bytes, so a mutated brief can never produce the same hash.
export function verifyBrief(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(String(jsonText));
  } catch {
    return { ok: false, expected: null, found: null, reason: 'not-json' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, expected: null, found: null, reason: 'not-object' };
  }
  if (hasDangerousKey(parsed, 0)) return { ok: false, expected: null, found: null, reason: 'hostile-keys' };
  const found = parsed.sha256;
  if (typeof found !== 'string' || !/^[0-9a-f]{64}$/.test(found)) {
    return { ok: false, expected: null, found: typeof found === 'string' ? found : null, reason: 'no-digest' };
  }
  const { sha256, ...payload } = parsed;
  const expected = briefDigest(payload);
  return { ok: expected === found, expected, found, reason: expected === found ? 'match' : 'mismatch' };
}

// The tamper demo: flip one field and keep the stamped digest, so the verify
// button shows the mismatch instead of a freshly rehashed lie.
export function tamperJsonBrief(jsonText) {
  const parsed = JSON.parse(String(jsonText));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new TypeError('not a brief');
  const mutated = JSON.parse(JSON.stringify(parsed));
  if (mutated.plan && Number.isFinite(Number(mutated.plan.budget))) {
    mutated.plan.budget = Number(mutated.plan.budget) + 1;
  } else {
    mutated.tampered = true;
  }
  return JSON.stringify(mutated, null, 2);
}

/* ------------------------------------------------------------------ *
 * The SVG regret chart model. Pure data in, pure markup out.
 * ------------------------------------------------------------------ */

function chartEsc(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function chartModel(curve, { w = 760, h = 280, budget } = {}) {
  const width = Math.max(160, Math.round(Number(w) || 760));
  const height = Math.max(120, Math.round(Number(h) || 280));
  const pad = { l: 46, r: 16, t: 16, b: 30 };
  const pts = curve && Array.isArray(curve.points) ? curve.points : [];
  const xMax = Math.max(10, ...pts.map((p) => p.budget), ...(curve && Array.isArray(curve.frontier) ? curve.frontier.map((p) => p.cost) : [0]));
  const fits = pts.flatMap((p) => [p.greedyFit, p.exactFit]);
  const lo = Math.max(0, Math.floor((Math.min(...fits, 1) - 0.02) * 20) / 20);
  const hi = Math.min(1, Math.max(lo + 0.05, Math.ceil((Math.max(...fits, 0) + 0.01) * 20) / 20));
  const x = (budget) => pad.l + (budget / xMax) * (width - pad.l - pad.r);
  const y = (fit) => pad.t + (1 - (fit - lo) / Math.max(hi - lo, 0.05)) * (height - pad.t - pad.b);
  const exactPts = pts.map((p) => ({ x: x(p.budget), y: y(p.exactFit), budget: p.budget }));
  const greedyPts = pts.map((p) => ({ x: x(p.budget), y: y(p.greedyFit), budget: p.budget }));
  const frontierPts = (curve && Array.isArray(curve.frontier) ? curve.frontier : []).map((p) => ({
    x: x(p.cost),
    y: y(p.fit),
    cost: p.cost,
    fit: p.fit,
  }));
  const regretBars = pts
    .filter((p) => p.regret > 0.002)
    .map((p) => ({ x: x(p.budget), yTop: y(p.exactFit), yBot: y(p.greedyFit), budget: p.budget, regret: p.regret }));
  const yTicks = [];
  for (let f = lo; f <= hi + 1e-9; f += 0.05) yTicks.push({ y: y(f), label: Math.round(f * 100) });
  const xTicks = [];
  for (let c = 0; c <= xMax; c += xMax > 60 ? 20 : 10) xTicks.push({ x: x(c), label: c });
  const knee = curve && curve.knee
    ? { x: x(curve.knee.x), y: y(curve.knee.y), budget: curve.knee.x, fit: curve.knee.y }
    : null;
  const maxRegret = curve && curve.maxRegret
    ? { x: x(curve.maxRegret.budget), y: y(curve.maxRegret.exactFit), yBot: y(curve.maxRegret.greedyFit), budget: curve.maxRegret.budget, regret: curve.maxRegret.regret }
    : null;
  const budgetX = Number.isFinite(Number(budget)) ? x(Math.max(0, Math.min(xMax, Number(budget)))) : null;
  return { w: width, h: height, pad, xMax, lo, hi, exactPts, greedyPts, frontierPts, regretBars, yTicks, xTicks, knee, maxRegret, budgetX };
}

function polyline(pts) {
  return pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
}

function stepPath(pts) {
  if (!pts.length) return '';
  const parts = [`M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`];
  for (let i = 1; i < pts.length; i += 1) {
    parts.push(`L${pts[i].x.toFixed(1)},${pts[i - 1].y.toFixed(1)}`);
    parts.push(`L${pts[i].x.toFixed(1)},${pts[i].y.toFixed(1)}`);
  }
  return parts.join(' ');
}

export function chartSvg(model) {
  const parts = [];
  parts.push(`<svg viewBox="0 0 ${model.w} ${model.h}" width="${model.w}" height="${model.h}" role="group" aria-label="Regret gap chart: exact optimum against slot shares across budgets">`);
  for (const tick of model.yTicks) {
    parts.push(`<line class="lc-grid" x1="${model.pad.l}" y1="${tick.y.toFixed(1)}" x2="${model.w - model.pad.r}" y2="${tick.y.toFixed(1)}"/>`);
    parts.push(`<text class="lc-tick" x="${model.pad.l - 6}" y="${(tick.y + 4).toFixed(1)}" text-anchor="end">${tick.label}</text>`);
  }
  for (const tick of model.xTicks) {
    parts.push(`<text class="lc-tick" x="${tick.x.toFixed(1)}" y="${model.h - 8}" text-anchor="middle">$${tick.label}</text>`);
  }
  if (model.budgetX !== null) {
    parts.push(
      `<line class="lc-budget" x1="${model.budgetX.toFixed(1)}" y1="${model.pad.t}" x2="${model.budgetX.toFixed(1)}" y2="${model.h - model.pad.b}"><title>Your current budget</title></line>`
    );
  }
  for (const bar of model.regretBars) {
    parts.push(
      `<line class="lc-regret" x1="${bar.x.toFixed(1)}" y1="${bar.yTop.toFixed(1)}" x2="${bar.x.toFixed(1)}" y2="${bar.yBot.toFixed(1)}"><title>Regret at $${bar.budget}: ${Math.round(bar.regret * 100)} points of fit left on the table by slot shares</title></line>`
    );
  }
  if (model.frontierPts.length) {
    parts.push(`<path class="lc-hull" d="${stepPath(model.frontierPts)}" fill="none"/>`);
  }
  parts.push(`<path class="lc-exact" d="${polyline(model.exactPts)}" fill="none"/>`);
  parts.push(`<path class="lc-greedy" d="${polyline(model.greedyPts)}" fill="none"/>`);
  if (model.maxRegret) {
    const m = model.maxRegret;
    parts.push(
      `<g class="lc-marker lc-maxregret" tabindex="0" role="button" data-budget="${m.budget}" aria-label="Largest regret at $${m.budget}: ${Math.round(m.regret * 100)} points. Activate for plan detail."><circle cx="${m.x.toFixed(1)}" cy="${m.yBot.toFixed(1)}" r="6"/><title>Largest regret, $${m.budget}</title></g>`
    );
  }
  if (model.knee) {
    const k = model.knee;
    const label = `Optimal knee at $${k.budget}: mean fit ${Math.round(k.fit * 100)}. Activate for plan detail.`;
    parts.push(
      `<g class="lc-marker lc-knee" tabindex="0" role="button" data-budget="${k.budget}" aria-label="${chartEsc(label)}"><circle cx="${k.x.toFixed(1)}" cy="${k.y.toFixed(1)}" r="7"/><circle class="lc-knee-core" cx="${k.x.toFixed(1)}" cy="${k.y.toFixed(1)}" r="3"/><title>${chartEsc(label)}</title></g>`
    );
    const textX = Math.min(model.w - model.pad.r - 4, Math.max(model.pad.l + 4, k.x + 10));
    const anchor = k.x + 10 > model.w - model.pad.r - 60 ? 'end' : 'start';
    parts.push(`<text class="lc-knee-label" x="${textX.toFixed(1)}" y="${(k.y - 10).toFixed(1)}" text-anchor="${anchor}">knee $${k.budget}</text>`);
  }
  parts.push('</svg>');
  return parts.join('');
}

/* ------------------------------------------------------------------ *
 * In-page deterministic self-tests. The page runs these and prints the
 * count; the same expectations are enforced harder under node:test.
 * ------------------------------------------------------------------ */

const SHA256_KATS = [
  ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
  ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
  [
    'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
  ],
  [
    'abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu',
    'cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1',
  ],
];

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
  const profile = {};
  for (const d of DOMAINS) {
    profile[d.id] = {};
    for (const a of ATTRIBUTES[d.id]) profile[d.id][a.id] = Math.round(rng() * 100);
  }
  return profile;
}

export function runSelfTests({ catalog, neighbors } = {}) {
  const cat = safeCatalog(catalog);
  const results = [];
  const check = (id, name, fn) => {
    try {
      const detail = fn();
      results.push({ id, name, pass: true, detail: typeof detail === 'string' ? detail : 'ok' });
    } catch (error) {
      results.push({ id, name, pass: false, detail: String((error && error.message) || error) });
    }
  };
  const must = (cond, message) => {
    if (!cond) throw new Error(message || 'assertion failed');
  };

  check('sha-empty', 'SHA-256 empty string matches the FIPS known answer', () => {
    must(sha256Hex('') === SHA256_KATS[0][1], 'digest mismatch');
    return 'e3b0c442 prefix verified';
  });

  check('sha-abc', 'SHA-256 "abc" matches the FIPS known answer', () => {
    must(sha256Hex('abc') === SHA256_KATS[1][1], 'digest mismatch');
    return 'ba7816bf prefix verified';
  });

  check('sha-blocks', 'SHA-256 multi-block known answers hold', () => {
    must(sha256Hex(SHA256_KATS[2][0]) === SHA256_KATS[2][1], '56 byte vector mismatch');
    must(sha256Hex(SHA256_KATS[3][0]) === SHA256_KATS[3][1], '112 byte vector mismatch');
    return 'two block vectors verified';
  });

  check('b64-round', 'base64url round trips every byte value and rejects junk', () => {
    const all = new Uint8Array(256).map((_, i) => i);
    const back = base64urlDecode(base64urlEncode(all));
    must(back && back.length === 256 && back.every((b, i) => b === i), 'byte round trip failed');
    must(base64urlDecode('a+b/c===') === null, 'junk characters accepted');
    must(base64urlDecode('a') === null, 'impossible length accepted');
    return '256 byte round trip clean';
  });

  check('codec-round', '#tw= share hash round trips the live state', () => {
    const state = { profile: seededProfile(mulberry32(9)), moods: { energize: 30, unwind: 0, focus: 80, wander: 5 }, budget: 60, strategy: 'exact', archetype: 'you', labOpen: 1 };
    const decoded = decodeShareState(encodeShareState(state));
    must(decoded, 'decode returned null');
    const c = canonicalState(state);
    must(decoded.budget === c.budget && decoded.strategy === c.strategy, 'scalar mismatch');
    attrIds().forEach((key, i) => {
      const [d, a] = key.split('.');
      must(decoded.profile[d][a] === c.profile[d][a], `profile ${key} mismatch`);
    });
    return 'all 20 attributes and settings identical';
  });

  check('codec-hostile', '#tw= codec fails closed on malformed and hostile hashes', () => {
    const hostile = [
      '',
      '#',
      'tw=',
      '#tw=!!!',
      '#tw=' + base64urlEncode(utf8Bytes('not json')),
      '#tw=' + base64urlEncode(utf8Bytes('[1,2,3]')),
      '#tw=' + base64urlEncode(utf8Bytes('{"v":1,"p":[],"m":[],"b":"x","s":"x","a":1,"l":2}')),
      '#tw=' + base64urlEncode(utf8Bytes('{"v":1,"p":[0],"m":[0,0,0,0],"b":40,"s":"greedy","a":"you","l":1}')),
      '#tw=' + base64urlEncode(utf8Bytes('{"v":2,"p":[50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50],"m":[0,0,0,0],"b":40,"s":"greedy","a":"you","l":1}')),
      '#tw=' + base64urlEncode(utf8Bytes('{"v":1,"p":[50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50],"m":[0,0,0,0],"b":40,"s":"evil","a":"you","l":1}')),
      '#tw=' + base64urlEncode(utf8Bytes('{"v":1,"p":[50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50,50],"m":[0,0,0,0],"b":40,"s":"greedy","a":"you","l":1,"__proto__":{"x":1}}')),
    ];
    hostile.forEach((hash, i) => must(decodeShareState(hash) === null, `hostile input ${i} decoded`));
    return `${hostile.length} hostile inputs all rejected`;
  });

  check('codec-clamp', '#tw= codec clamps out-of-range numbers instead of trusting them', () => {
    const raw = { v: 1, p: new Array(20).fill(250), m: [-5, 300, 40, 80], b: 400, s: 'greedy', a: 'you', l: 1 };
    const decoded = decodeShareState('tw=' + base64urlEncode(utf8Bytes(JSON.stringify(raw))));
    must(decoded, 'clamped payload rejected outright');
    must(decoded.budget === 80, 'budget not clamped to 80');
    attrIds().forEach((key) => {
      const [d, a] = key.split('.');
      must(decoded.profile[d][a] === 100, `${key} not clamped to 100`);
    });
    must(decoded.moods.energize === 0 && decoded.moods.unwind === 100, 'mood clamp failed');
    return 'all values normalized into bounds';
  });

  check('ladder-dominance', 'exact optimum never trails slot shares on the whole ladder', () => {
    const cmp = buildComparator({ profile: defaultProfile(), moods: {}, catalog: cat, neighbors });
    must(cmp.rows.length === 5, `expected 5 rows, got ${cmp.rows.length}`);
    for (const row of cmp.rows) {
      for (const cell of row.cells) {
        must(cell.exact.meanFit >= cell.greedy.meanFit - 1e-9, `${row.id} @$${cell.budget}: ${cell.exact.meanFit} < ${cell.greedy.meanFit}`);
        must(cell.exact.cost <= cell.budget && cell.greedy.cost <= cell.budget, `${row.id} @$${cell.budget} overspends`);
      }
    }
    return `${cmp.rows.length * cmp.rows[0].cells.length} cells all respect the invariant`;
  });

  check('ladder-mono', 'exact fit never drops as the budget rises', () => {
    const cmp = buildComparator({ profile: seededProfile(mulberry32(4)), moods: { energize: 40, unwind: 0, focus: 0, wander: 20 }, catalog: cat, neighbors });
    for (const row of cmp.rows) {
      for (let i = 1; i < row.cells.length; i += 1) {
        must(row.cells[i].exact.meanFit >= row.cells[i - 1].exact.meanFit - 1e-9, `${row.id} dips at $${row.cells[i].budget}`);
      }
    }
    return 'monotone on every row';
  });

  check('zero-budget', 'a $0 budget still fills all four slots on both strategies', () => {
    const args = { profile: defaultProfile(), moods: {}, budget: 0, catalog: cat };
    const greedy = planItinerary(args);
    const exact = optimizeItinerary(args);
    must(filledCount(greedy) === SLOTS.length, 'greedy left a slot empty');
    must(exact.filledSlots === SLOTS.length, 'exact left a slot empty');
    must(greedy.totalCost === 0 && exact.totalCost === 0, 'spent money at $0');
    return 'free session assembled end to end';
  });

  check('opt-vs-frontier', 'exact optimum matches the best Pareto plan at random budgets', () => {
    const rng = mulberry32(21);
    for (let t = 0; t < 12; t += 1) {
      const profile = seededProfile(rng);
      const moods = { energize: Math.round(rng() * 80), unwind: 0, focus: Math.round(rng() * 60), wander: 0 };
      const plans = enumeratePlans({ profile, moods, catalog: cat });
      const frontier = paretoFrontier(plans);
      const budget = Math.round(rng() * 80);
      const opt = optimizeItinerary({ profile, moods, budget, catalog: cat });
      const at = frontierAtBudget(frontier, budget);
      must(at, `no frontier plan at $${budget}`);
      must(Math.abs(at.fit - opt.meanFit) < 1e-9, `trial ${t}: frontier ${at.fit} vs opt ${opt.meanFit}`);
    }
    return '12 seeded budgets cross-checked';
  });

  check('fit-bounds', 'every score stays inside [0, 100] and neighbor fit is symmetric', () => {
    const profile = seededProfile(mulberry32(6));
    for (const item of cat) {
      const pct = fitPercent(domainFit(profile, item).score);
      must(pct >= 0 && pct <= 100, `${item.id} scored ${pct}`);
    }
    const archetypes = pickLabArchetypes(neighbors, 4);
    for (const n of archetypes) {
      const ab = neighborFit(profile, n.profile).score;
      const ba = neighborFit(n.profile, profile).score;
      must(Math.abs(ab - ba) < 1e-12, `${n.id} fit not symmetric`);
    }
    return `${cat.length} items bounded, ${archetypes.length} archetypes symmetric`;
  });

  check('csv-escape', 'CSV cells neutralize spreadsheet formula injection', () => {
    for (const hostile of ['=CMD()', '=1+1', '+SUM(A1:A2)', '-2-2', '@INFO(1)', '\t=cmd', '   =x']) {
      const cell = csvCell(hostile);
      must(cell.startsWith(`"'`) || cell.startsWith("'"), `${JSON.stringify(hostile)} not escaped: ${JSON.stringify(cell)}`);
    }
    must(csvCell('plain title') === 'plain title', 'clean cell mangled');
    must(csvCell('a,b') === '"a,b"', 'comma not quoted');
    must(csvCell('say "hi"') === '"say ""hi"""', 'quote not doubled');
    return 'formula payloads rendered inert';
  });

  check('tamper', 'the brief audit catches a mutated field', () => {
    const payload = buildBrief({ profile: defaultProfile(), moods: {}, budget: 40, strategy: 'exact', catalog: cat });
    const digest = briefDigest(payload);
    const json = renderJsonBrief(payload, digest);
    must(verifyBrief(json).ok, 'clean brief fails verify');
    must(!verifyBrief(tamperJsonBrief(json)).ok, 'tampered brief still verifies');
    return 'mutation detected';
  });

  check('digest-parity', 'one digest stamps the page, JSON, CSV and Markdown identically', () => {
    const cache = createBriefCache();
    const record = cache.payloadFor('self-test', () => buildBrief({ profile: defaultProfile(), moods: {}, budget: 40, strategy: 'greedy', catalog: cat }));
    must(record.json.includes(record.digest), 'json missing digest');
    must(record.csv.includes(`# sha256 ${record.digest}`), 'csv missing digest');
    must(record.markdown.includes(`SHA-256: ${record.digest}`), 'markdown missing digest');
    must(cache.payloadFor('self-test', () => { throw new Error('rebuilt'); }) === record, 'cache did not reuse the stamped payload');
    return `${record.digest.slice(0, 16)} identical on all surfaces`;
  });

  check('curve-mono', 'the exact regret curve never loses fit as budget grows', () => {
    const curve = regretCurve({ profile: seededProfile(mulberry32(11)), moods: {}, catalog: cat });
    must(curve.points.length === 41, `expected 41 points, got ${curve.points.length}`);
    for (let i = 1; i < curve.points.length; i += 1) {
      must(curve.points[i].exactFit >= curve.points[i - 1].exactFit - 1e-9, `dip at $${curve.points[i].budget}`);
      must(curve.points[i].regret >= -1e-9, `negative regret at $${curve.points[i].budget}`);
    }
    return '41 points monotone and regret free';
  });

  check('knee', 'the knee point and largest regret marker stay inside the chart', () => {
    const curve = regretCurve({ profile: defaultProfile(), moods: {}, catalog: cat });
    const model = chartModel(curve, { w: 760, h: 280 });
    if (curve.knee) {
      must(model.knee.x >= model.pad.l - 0.5 && model.knee.x <= model.w - model.pad.r + 0.5, 'knee x out of range');
      must(curve.knee.x >= 0 && curve.knee.x <= 80, 'knee budget out of range');
    }
    must(curve.maxRegret, 'no max regret point');
    must(curve.maxRegret.regret >= -1e-9, 'max regret negative');
    const svg = chartSvg(model);
    must(svg.includes('tabindex="0"'), 'markers not focusable');
    must(!/NaN|Infinity|undefined/.test(svg), 'svg contains NaN');
    return `knee at $${curve.knee ? curve.knee.x : 'none'}, max regret $${curve.maxRegret.budget}`;
  });

  check('compression', 'the Pareto hull compresses 4096 plans to a small frontier', () => {
    const cmp = buildComparator({ profile: defaultProfile(), moods: {}, catalog: cat, neighbors });
    const live = cmp.rows[0];
    must(live.planCount === 4096, `expected 4096 plans, got ${live.planCount}`);
    must(live.frontierCount > 0 && live.frontierCount < live.planCount, 'frontier not smaller');
    must(live.compression === live.frontierCount / live.planCount, 'compression ratio inconsistent');
    return `${live.frontierCount} of ${live.planCount} plans survive dominance`;
  });

  check('state-canonical', 'canonical state normalizes strategy aliases and junk safely', () => {
    const c = canonicalState({ profile: { music: { energy: 250 } }, moods: { energize: 'zzz' }, budget: 'abc', strategy: 'optimal', archetype: 'BAD ID!', labOpen: false });
    must(c.strategy === 'exact', 'optimal alias lost');
    must(c.budget === 0, 'junk budget not zeroed');
    must(c.profile.music.energy === 100, 'attr not clamped');
    must(c.archetype === 'you', 'unsafe archetype id kept');
    must(c.labOpen === 0, 'labOpen flag lost');
    return 'every field normalized';
  });

  return results;
}
