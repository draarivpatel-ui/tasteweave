// TasteWeave presentation layer. Imports the engine and the synthetic dataset.
// It owns no scoring logic: every number shown comes from js/engine, and every
// drawing is done in code on a canvas with no images and no network.

import {
  DOMAINS,
  ATTRIBUTES,
  NEUTRAL,
  defaultProfile,
  isValidProfile,
  setAttr,
  randomProfile,
  standouts,
  domainAssertiveness,
} from './js/engine/profile.js';
import { MOODS } from './js/engine/moods.js';
import { domainFit, domainGaps, explainDomainFit, neighborFit, fitPercent, isScorableItem } from './js/engine/similarity.js';
import { planItinerary, SLOTS, itemCost } from './js/engine/itinerary.js';
import { optimizeItinerary, comparePlanners } from './js/engine/optimizer.js';
import { drawFrontier, frontierSummary } from './js/ui/frontier-view.js';
import { CATALOG } from './js/data/catalog.js';
import { NEIGHBORS } from './js/data/personas.js';

const STORAGE_KEY = 'tasteweave.profile.v1';
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const motionOK = () => !reduceMotion.matches;

// Draw order for the weave: quietest domains woven first so the loud ones sit
// on top, mirroring how the engine ranks assertiveness.
const THREAD_ORDER = ['places', 'books', 'food', 'film', 'music'];

// Stable catalog numbering: entry numbers follow the dataset order, scores
// decide the sorting. That is how a printed catalog behaves too.
const ENTRY_NUMBER = new Map(CATALOG.map((item, index) => [item.id, index + 1]));

const state = {
  profile: loadProfile(),
  moods: { energize: 0, unwind: 0, focus: 0, wander: 0 },
  budget: 40,
  filter: 'all',
  strategy: 'greedy',
  shortcuts: true,
  labRow: 'you',
  labOpen: 1,
};

let refreshQueued = false;
let logTimers = [];

const $ = (selector) => document.querySelector(selector);

// The three canvas views. Module scripts run after the HTML is parsed, so the
// elements exist by the time this file executes.
const weaveViews = {
  hero: createWeaveView($('#heroWeave'), { idle: true }),
  plate: createWeaveView($('#sigWeave')),
  radar: createRadarView($('#radar')),
};

function scheduleRefresh() {
  if (refreshQueued) return;
  refreshQueued = true;
  requestAnimationFrame(() => {
    refreshQueued = false;
    renderSignatureSummary();
    renderFeed();
    renderNeighbors();
    renderInterpretation();
    weaveViews.hero.setProfile(state.profile);
    weaveViews.plate.setProfile(state.profile);
    weaveViews.radar.setProfile(state.profile);
    renderFrontier();
    renderLab();
  });
}

/* Frontier */

let frontierQueued = false;

function renderFrontier() {
  const canvas = $('#frontierCanvas');
  if (!canvas) return null;
  const cmp = comparePlanners({ profile: state.profile, moods: state.moods, budget: state.budget, catalog: CATALOG });
  const { ctx, w, h } = setupCanvas(canvas);
  drawFrontier(ctx, w, h, {
    plans: cmp.plans,
    frontier: cmp.frontier,
    budget: cmp.budget,
    greedy: { cost: cmp.greedy.cost, fit: cmp.greedy.meanFit },
    optimal: { cost: cmp.optimal.cost, fit: cmp.optimal.meanFit },
  });
  $('#frontierSummary').textContent = frontierSummary(cmp);
  return cmp;
}

function scheduleFrontier() {
  if (frontierQueued) return;
  frontierQueued = true;
  requestAnimationFrame(() => {
    frontierQueued = false;
    renderFrontier();
    renderLab();
  });
}

/* Storage */

function loadProfile() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isValidProfile(parsed)) return parsed;
    }
  } catch {
    // Private browsing or blocked storage: fall through to a neutral profile.
  }
  return defaultProfile();
}

function saveProfile() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.profile));
  } catch {
    // Storage unavailable: the profile simply lives in the tab.
  }
}

/* Helpers */

function costLabel(cost) {
  const n = Math.max(0, Math.round(Number(cost) || 0));
  return n === 0 ? 'Free' : `$${n}`;
}

function isNeutral(profile) {
  return standouts(profile, 1)[0].distance === 0;
}

function domainColor(domainId) {
  const domain = DOMAINS.find((d) => d.id === domainId);
  return domain ? domain.color : '#E5A83B';
}

function domainLabel(domainId) {
  const domain = DOMAINS.find((d) => d.id === domainId);
  return domain ? domain.label : domainId;
}

function domainMean(profile, domainId) {
  const defs = ATTRIBUTES[domainId];
  let sum = 0;
  for (const def of defs) sum += profile[domainId][def.id];
  return Math.round(sum / defs.length);
}

/* Canvas plumbing */

function setupCanvas(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.floor(rect.width));
  const h = Math.max(1, Math.floor(rect.height));
  if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function strokeThread(ctx, pts, color, width, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    ctx.bezierCurveTo(c1x, c1y, c2x, c2y, p2.x, p2.y);
  }
  ctx.stroke();
  ctx.restore();
}

// Start a callback the first time a canvas scrolls into view. Under reduced
// motion, or without IntersectionObserver, it fires immediately.
function whenSeen(el, onSeen) {
  if (!motionOK() || !('IntersectionObserver' in window)) {
    onSeen();
    return;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          observer.disconnect();
          onSeen();
        }
      }
    },
    { threshold: 0.05 }
  );
  observer.observe(el);
}

/* The weave: five dye threads over a faint warp grid. Threads draw in when
 * first seen, glide to new heights when the profile changes, and the hero
 * loom keeps a slow sway at rest. Paused offscreen, static under reduced
 * motion, and throttled when settled to stay light on the CPU. */

function createWeaveView(canvas, { idle = false } = {}) {
  let profile = null;
  let cur = null;
  let lastSize = '';
  let started = false;
  let progress = 0;
  let raf = 0;
  let lastFrame = 0;
  let inView = true;

  function geometry(w, h) {
    const padX = Math.max(22, w * 0.05);
    const padY = Math.max(20, h * 0.12);
    return { padX, padY, innerW: w - padX * 2, innerH: h - padY * 2 };
  }

  function computePoints(w, h) {
    const { padX, padY, innerW, innerH } = geometry(w, h);
    return THREAD_ORDER.map((domainId) =>
      ATTRIBUTES[domainId].map((def, i) => ({
        x: padX + (innerW * i) / (ATTRIBUTES[domainId].length - 1),
        y: padY + innerH * (1 - profile[domainId][def.id] / 100),
      }))
    );
  }

  function drawGrid(ctx, w, h) {
    const { padX, padY, innerW, innerH } = geometry(w, h);
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(241, 232, 215, 0.05)';
    for (let i = 0; i <= 8; i += 1) {
      const y = padY + (innerH * i) / 8;
      ctx.beginPath();
      ctx.moveTo(padX, y);
      ctx.lineTo(w - padX, y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(241, 232, 215, 0.07)';
    for (let i = 0; i < 7; i += 1) {
      const x = padX + (innerW * i) / 6;
      ctx.beginPath();
      ctx.moveTo(x, padY);
      ctx.lineTo(x, h - padY);
      ctx.stroke();
    }
    ctx.restore();
  }

  function paint(ts) {
    raf = 0;
    if (!profile || !started) return;
    if (idle && (!inView || document.hidden)) return;
    if (idle && motionOK() && ts - lastFrame < 40 && progress >= 1) {
      // Settled: coast at a slow cadence instead of burning frames.
      raf = requestAnimationFrame(paint);
      return;
    }
    lastFrame = ts;

    const { ctx, w, h } = setupCanvas(canvas);
    if (!ctx) return;
    const sizeKey = `${w}x${h}`;
    const sizeChanged = sizeKey !== lastSize;
    lastSize = sizeKey;

    const targetPts = computePoints(w, h);
    if (!cur || sizeChanged) {
      cur = targetPts.map((pts) => pts.map((p) => ({ x: p.x, y: p.y })));
    }
    let maxDelta = 0;
    for (let t = 0; t < targetPts.length; t += 1) {
      for (let i = 0; i < targetPts[t].length; i += 1) {
        const c = cur[t][i];
        if (motionOK()) {
          c.x += (targetPts[t][i].x - c.x) * 0.22;
          c.y += (targetPts[t][i].y - c.y) * 0.22;
        } else {
          c.x = targetPts[t][i].x;
          c.y = targetPts[t][i].y;
        }
        maxDelta = Math.max(
          maxDelta,
          Math.abs(targetPts[t][i].x - c.x),
          Math.abs(targetPts[t][i].y - c.y)
        );
      }
    }
    if (progress < 1) progress = Math.min(1, progress + 0.022);

    ctx.clearRect(0, 0, w, h);
    drawGrid(ctx, w, h);

    const { padX, innerW } = geometry(w, h);
    const swayTime = idle && motionOK() ? (ts || 0) * 0.0006 : 0;

    for (let t = 0; t < THREAD_ORDER.length; t += 1) {
      const threadProgress = Math.max(0, Math.min(1, (progress - t * 0.11) / 0.55));
      if (threadProgress <= 0) continue;
      const pts = cur[t].map((p, i) => ({
        x: p.x,
        y: p.y + (swayTime ? Math.sin(swayTime + t * 1.7 + i * 0.9) * 2.2 : 0),
      }));
      const domain = DOMAINS.find((d) => d.id === THREAD_ORDER[t]);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, padX + innerW * easeOutCubic(threadProgress) + 2, h);
      ctx.clip();
      strokeThread(ctx, pts, domain.color, 10, 0.08);
      strokeThread(ctx, pts, domain.color, 2.4, 0.95);
      ctx.fillStyle = domain.color;
      for (const p of pts) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    const settled = progress >= 1 && maxDelta <= 0.35;
    if (idle && motionOK()) {
      if (inView && !document.hidden) raf = requestAnimationFrame(paint);
    } else if (!settled && motionOK()) {
      raf = requestAnimationFrame(paint);
    }
  }

  function kick() {
    if (!raf) raf = requestAnimationFrame(paint);
  }

  whenSeen(canvas, () => {
    started = true;
    if (!motionOK()) progress = 1;
    kick();
  });

  if (idle && 'IntersectionObserver' in window) {
    const watcher = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          inView = entry.isIntersecting;
          if (inView && started) kick();
        }
      },
      { threshold: 0.02 }
    );
    watcher.observe(canvas);
  } else if (idle && !('IntersectionObserver' in window)) {
    inView = true;
  }

  return {
    setProfile(next) {
      profile = next;
      if (!started) {
        if (!motionOK()) {
          started = true;
          progress = 1;
          kick();
        }
        return;
      }
      if (!motionOK()) progress = 1;
      kick();
    },
    resize() {
      if (started && profile) kick();
    },
  };
}

/* The radar: twenty spokes, one per attribute. Rings and labels fade in while
 * the gold shape blooms out from the center, then glides as sliders move. */

function createRadarView(canvas) {
  let profile = null;
  let curVals = null;
  let started = false;
  let progress = 0;
  let raf = 0;

  function spokes() {
    const rows = [];
    for (const domain of DOMAINS) {
      for (const def of ATTRIBUTES[domain.id]) {
        rows.push({ domain: domain.id, label: def.label, value: profile[domain.id][def.id] });
      }
    }
    return rows;
  }

  function paint() {
    raf = 0;
    if (!profile || !started) return;
    const { ctx, w, h } = setupCanvas(canvas);
    if (!ctx) return;
    const rows = spokes();
    if (!curVals) curVals = rows.map((r) => (motionOK() ? 0 : r.value));

    let maxDelta = 0;
    for (let i = 0; i < rows.length; i += 1) {
      if (motionOK()) {
        curVals[i] += (rows[i].value - curVals[i]) * 0.16;
      } else {
        curVals[i] = rows[i].value;
      }
      maxDelta = Math.max(maxDelta, Math.abs(rows[i].value - curVals[i]));
    }
    if (progress < 1) progress = Math.min(1, progress + 0.025);
    const reveal = easeOutCubic(progress);

    const cx = w / 2;
    const cy = h / 2 + 2;
    const R = Math.min(w, h) / 2 - Math.max(38, Math.min(w, h) * 0.16);
    const total = rows.length;
    const angleFor = (i) => (Math.PI * 2 * i) / total - Math.PI / 2;
    const pointAt = (i, radius) => ({
      x: cx + Math.cos(angleFor(i)) * radius,
      y: cy + Math.sin(angleFor(i)) * radius,
    });

    ctx.clearRect(0, 0, w, h);

    ctx.save();
    ctx.globalAlpha = reveal;
    ctx.strokeStyle = 'rgba(241, 232, 215, 0.09)';
    ctx.lineWidth = 1;
    for (const ring of [25, 50, 75, 100]) {
      ctx.beginPath();
      for (let i = 0; i <= total; i += 1) {
        const p = pointAt(i % total, (ring / 100) * R);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    }
    for (let i = 0; i < total; i += 1) {
      const p = pointAt(i, R);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = reveal * 0.9;
    ctx.font = '10px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
    ctx.fillStyle = 'rgba(157, 143, 123, 0.95)';
    for (let i = 0; i < total; i += 1) {
      const ang = angleFor(i);
      const lx = cx + Math.cos(ang) * (R + 14);
      const ly = cy + Math.sin(ang) * (R + 14);
      ctx.textAlign = Math.cos(ang) > 0.35 ? 'left' : Math.cos(ang) < -0.35 ? 'right' : 'center';
      ctx.textBaseline = Math.sin(ang) > 0.35 ? 'top' : Math.sin(ang) < -0.35 ? 'bottom' : 'middle';
      ctx.fillText(rows[i].label, lx, ly);
    }
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = reveal;
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = 'rgba(229, 168, 59, 0.32)';
    ctx.beginPath();
    for (let i = 0; i <= total; i += 1) {
      const p = pointAt(i % total, (NEUTRAL / 100) * R);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    for (let i = 0; i <= total; i += 1) {
      const p = pointAt(i % total, (Math.max(0, curVals[i % total]) / 100) * R);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.fillStyle = `rgba(229, 168, 59, ${0.12 * reveal})`;
    ctx.fill();
    ctx.strokeStyle = `rgba(229, 168, 59, ${0.08 * reveal})`;
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = `rgba(229, 168, 59, ${0.95 * reveal})`;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();

    if (reveal > 0.6) {
      ctx.save();
      ctx.globalAlpha = (reveal - 0.6) / 0.4;
      for (let i = 0; i < total; i += 1) {
        const p = pointAt(i, (Math.max(0, curVals[i]) / 100) * R);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.4, 0, Math.PI * 2);
        ctx.fillStyle = domainColor(rows[i].domain);
        ctx.fill();
      }
      ctx.restore();
    }

    if ((progress < 1 || maxDelta > 0.35) && motionOK()) {
      raf = requestAnimationFrame(paint);
    }
  }

  function kick() {
    if (!raf) raf = requestAnimationFrame(paint);
  }

  whenSeen(canvas, () => {
    started = true;
    if (!motionOK()) progress = 1;
    kick();
  });

  return {
    setProfile(next) {
      profile = next;
      if (!started) {
        if (!motionOK()) {
          started = true;
          progress = 1;
          kick();
        }
        return;
      }
      if (!motionOK()) progress = 1;
      kick();
    },
    resize() {
      if (started && profile) kick();
    },
  };
}

/* Profile sliders */

function buildProfileSliders() {
  for (const domain of DOMAINS) {
    const card = document.querySelector(`.domain-card[data-domain="${domain.id}"]`);
    const rows = card.querySelector('.slider-rows');
    for (const def of ATTRIBUTES[domain.id]) {
      const id = `${domain.id}-${def.id}`;
      const value = state.profile[domain.id][def.id];
      const row = document.createElement('div');
      row.className = 'slider-row';
      row.innerHTML = `
        <div class="slider-head">
          <label for="${id}">${def.label}</label>
          <output id="${id}-out" for="${id}">${value}</output>
        </div>
        <input type="range" id="${id}" min="0" max="100" step="1" value="${value}" aria-describedby="${id}-ends">
        <div class="slider-ends" id="${id}-ends"><span>${def.low}</span><span>${def.high}</span></div>`;
      rows.appendChild(row);
      row.querySelector('input').addEventListener('input', (event) => {
        setAttr(state.profile, domain.id, def.id, event.target.value);
        row.querySelector('output').textContent = event.target.value;
        syncMasterSlider(domain.id);
        updateMeanReadout(domain.id);
        saveProfile();
        scheduleRefresh();
      });
    }
  }
}

/* Hero master threads: one slider per domain, setting all four of its
 * attributes at once so the weave answers immediately. */

function buildMasterThreads() {
  const wrap = $('#masterThreads');
  for (const domain of DOMAINS) {
    const value = domainMean(state.profile, domain.id);
    const row = document.createElement('div');
    row.className = 'master-row';
    row.style.setProperty('--chip', domainColor(domain.id));
    row.innerHTML = `
      <label class="master-label" for="master-${domain.id}"><span class="dot" aria-hidden="true"></span>${domain.label}</label>
      <input class="master-slider" type="range" id="master-${domain.id}" min="0" max="100" step="1" value="${value}">
      <output class="master-out" id="master-${domain.id}-out" for="master-${domain.id}">${value}</output>`;
    wrap.appendChild(row);
    row.querySelector('input').addEventListener('input', (event) => {
      const v = Number(event.target.value) || 0;
      for (const def of ATTRIBUTES[domain.id]) setAttr(state.profile, domain.id, def.id, v);
      syncFineSliders(domain.id);
      updateMeanReadout(domain.id);
      saveProfile();
      scheduleRefresh();
    });
  }
}

function syncFineSliders(domainId) {
  for (const def of ATTRIBUTES[domainId]) {
    const input = document.getElementById(`${domainId}-${def.id}`);
    const output = document.getElementById(`${domainId}-${def.id}-out`);
    const value = state.profile[domainId][def.id];
    if (input) input.value = String(value);
    if (output) output.textContent = String(value);
  }
}

function syncMasterSlider(domainId) {
  const mean = domainMean(state.profile, domainId);
  const input = document.getElementById(`master-${domainId}`);
  const output = document.getElementById(`master-${domainId}-out`);
  if (input) input.value = String(mean);
  if (output) output.textContent = String(mean);
}

function updateMeanReadout(domainId) {
  const el = document.getElementById(`mean-${domainId}`);
  if (el) el.textContent = `Mean ${domainMean(state.profile, domainId)}`;
}

function syncAllControls() {
  for (const domain of DOMAINS) {
    syncFineSliders(domain.id);
    syncMasterSlider(domain.id);
    updateMeanReadout(domain.id);
  }
}

/* Summaries */

function renderSignatureSummary() {
  const target = $('#signatureSummary');
  if (isNeutral(state.profile)) {
    target.textContent = 'All twenty attributes sit at neutral. Pull a master thread to start the weave.';
    return;
  }
  const top = standouts(state.profile, 3)
    .map((s) => `${s.lean} ${s.label} (${s.value})`)
    .join(', ');
  const byDomain = domainAssertiveness(state.profile);
  const tied = byDomain[0].mean === byDomain[byDomain.length - 1].mean;
  target.textContent = `Loudest right now: ${top}. ${tied ? 'Every domain is equally distinctive.' : `Most distinctive domain: ${byDomain[0].label}.`}`;
}

function renderInterpretation() {
  const target = $('#sigInterpretation');
  if (isNeutral(state.profile)) {
    target.textContent = 'A perfectly neutral profile weaves five flat threads. Move a few sliders and the loom starts to speak.';
    return;
  }
  const rows = standouts(state.profile, 2);
  const byDomain = domainAssertiveness(state.profile);
  const tied = byDomain[0].mean === byDomain[byDomain.length - 1].mean;
  const domainText = tied
    ? 'Your five domains are equally distinctive.'
    : `${byDomain[0].label} is your most distinctive domain and ${byDomain[byDomain.length - 1].label} your quietest.`;
  const leads = rows.map((s) => `you lean ${s.lean} on ${s.label} (${s.value})`).join(' and ');
  target.textContent = `Across the twenty sliders, ${leads}. ${domainText} Both drawings update the moment a slider moves.`;
}

/* Discovery feed: catalog entries with their numbers and their math */

function whyList(profile, item) {
  const { close, stretch } = explainDomainFit(profile, item);
  const gaps = close.length > 0 ? close : domainGaps(profile, item).slice(0, 2);
  const rows = gaps.map(
    (gap) => `
      <li class="gap-row">
        <span class="gap-attr">${gap.label}</span>
        <span class="gap-nums">You ${gap.userValue}, Here ${gap.itemValue}</span>
        <span class="gap-delta">Gap ${gap.gap}</span>
      </li>`
  );
  if (stretch) {
    rows.push(`
      <li class="gap-row gap-stretch">
        <span class="gap-attr">Stretch</span>
        <span class="gap-nums">${stretch.label}, You ${stretch.userValue}, Here ${stretch.itemValue}</span>
      </li>`);
  }
  return rows.join('');
}

function feedCard(item, fit) {
  const card = document.createElement('article');
  card.className = `card card-${item.domain}`;
  const pct = fitPercent(fit.score);
  const entryNo = String(ENTRY_NUMBER.get(item.id) || 0).padStart(2, '0');
  card.innerHTML = `
    <div class="card-meta">
      <span class="card-no">Entry ${entryNo}</span>
      <span class="chip chip-${item.domain}"><span class="dot" aria-hidden="true"></span>${domainLabel(item.domain)}</span>
      <span class="card-fit">${pct}% Fit</span>
    </div>
    <h3>${item.title}</h3>
    <p class="card-creator">${item.creator}</p>
    <p class="card-blurb">${item.blurb}</p>
    <div class="fit-rule" aria-hidden="true"><span style="width: ${pct}%"></span></div>
    <div class="card-gaps">
      <p class="gaps-title">Why This Matched</p>
      <ul class="why">${whyList(state.profile, item)}</ul>
    </div>
    <p class="card-cost">Cost to enjoy: ${costLabel(item.cost)}</p>`;
  return card;
}

function renderFeed() {
  const grid = $('#feedGrid');
  const scored = CATALOG.filter(isScorableItem).map((item) => ({ item, fit: domainFit(state.profile, item) }));
  scored.sort((a, b) => b.fit.score - a.fit.score);
  const shown = state.filter === 'all' ? scored.slice(0, 12) : scored.filter((x) => x.item.domain === state.filter);
  grid.replaceChildren(...shown.map(({ item, fit }) => feedCard(item, fit)));
}

/* Taste neighbors: a ledger of rows, not a card grid */

function neighborRow(neighbor, fit) {
  const row = document.createElement('article');
  row.className = 'neighbor-row';
  row.setAttribute('role', 'listitem');
  const pct = fitPercent(fit.score);
  const shared = fit.shared
    .map(
      (g) => `
        <li class="gap-row">
          <span class="gap-attr">${g.label}</span>
          <span class="gap-nums">You ${g.you}, Them ${g.them}</span>
        </li>`
    )
    .join('');
  const divergent = fit.divergent
    ? `
    <li class="gap-row gap-stretch">
      <span class="gap-attr">Most Different</span>
      <span class="gap-nums">${fit.divergent.label}, You ${fit.divergent.you}, Them ${fit.divergent.them}</span>
    </li>`
    : '';
  row.innerHTML = `
    <div class="neighbor-id">
      <h3>${neighbor.name}</h3>
      <p class="neighbor-note">${neighbor.note}</p>
    </div>
    <div class="neighbor-fit">
      <span class="neighbor-pct">${pct}%</span>
      <span class="neighbor-fit-label">aligned across all twenty attributes</span>
      <div class="fit-rule" aria-hidden="true"><span style="width: ${pct}%"></span></div>
    </div>
    <div class="neighbor-detail">
      <p class="gaps-title">Shared Ground</p>
      <ul class="why">${shared}${divergent}</ul>
    </div>`;
  return row;
}

function renderNeighbors() {
  const grid = $('#neighborGrid');
  const scored = NEIGHBORS.filter((neighbor) => isValidProfile(neighbor.profile))
    .map((neighbor) => ({ neighbor, fit: neighborFit(state.profile, neighbor.profile) }));
  scored.sort((a, b) => b.fit.score - a.fit.score);
  grid.replaceChildren(...scored.slice(0, 4).map(({ neighbor, fit }) => neighborRow(neighbor, fit)));
}

/* Planner */

function readPlannerControls() {
  state.budget = Number($('#budgetRange').value) || 0;
  $('#budgetOutput').textContent = `$${state.budget}`;
  for (const mood of MOODS) {
    state.moods[mood.id] = Number($(`#mood-${mood.id}`).value) || 0;
    $(`#mood-${mood.id}-out`).textContent = String(state.moods[mood.id]);
  }
}

function pickCard(pick) {
  const card = document.createElement('article');
  card.className = `card pick-card card-${pick.item.domain}`;
  const pct = fitPercent(pick.total);
  card.innerHTML = `
    <div class="slip-head">
      <span class="slip-verb">${pick.verb}</span>
      <span class="chip chip-${pick.item.domain}"><span class="dot" aria-hidden="true"></span>${domainLabel(pick.item.domain)}</span>
      <span class="card-fit">${pct}% Fit</span>
    </div>
    <h3>${pick.item.title}</h3>
    <p class="card-creator">${pick.item.creator}</p>
    <p class="pick-cost">Cost ${costLabel(pick.cost)}, ${domainLabel(pick.item.domain)} domain</p>
    <div class="fit-rule" aria-hidden="true"><span style="width: ${pct}%"></span></div>
    <p class="pick-reason">${pick.reason}</p>`;
  return card;
}

function renderPicks(result) {
  const grid = $('#pickGrid');
  const cards = SLOTS.map((slot) => (result.picks[slot.id] ? pickCard(result.picks[slot.id]) : null)).filter(Boolean);
  grid.replaceChildren(...cards);
  const tail = result.allocations
    ? ' Slot shares: ' + SLOTS.map((s) => `${s.verb} $${result.allocations[s.id]}`).join(', ') + '.'
    : ' Exact optimum: no fixed slot shares, every dollar goes where it buys the most fit.';
  $('#planSummary').textContent =
    `Total cost $${result.totalCost} of the $${result.budget} budget, $${result.headroom} headroom.` + tail;
}

function stepToLi(step) {
  const li = document.createElement('li');
  li.className = `log-step phase-${step.phase}`;
  const message = document.createElement('p');
  message.className = 'log-msg';
  message.textContent = step.message;
  const phase = document.createElement('span');
  phase.className = 'log-phase';
  phase.textContent = `Step ${String(step.id).padStart(2, '0')}, ${step.phase.charAt(0).toUpperCase()}${step.phase.slice(1)}`;
  li.append(phase, message);
  return li;
}

function renderLog(trace) {
  const list = $('#agentLog');
  logTimers.forEach(clearTimeout);
  logTimers = [];
  const items = trace.steps.map(stepToLi);
  list.replaceChildren();
  if (reduceMotion.matches) {
    items.forEach((li) => list.appendChild(li));
    return;
  }
  items.forEach((li, index) => {
    logTimers.push(
      setTimeout(() => {
        list.appendChild(li);
        list.scrollTop = list.scrollHeight;
      }, index * 170)
    );
  });
}

function runPlanner(event) {
  if (event) event.preventDefault();
  readPlannerControls();
  const checked = document.querySelector('input[name="plan-strategy"]:checked');
  state.strategy = checked ? checked.value : 'greedy';
  const args = { profile: state.profile, moods: state.moods, budget: state.budget, catalog: CATALOG };
  const result = state.strategy === 'optimal' ? optimizeItinerary(args) : planItinerary(args);
  renderPicks(result);
  renderLog(result.trace);
  const filled = SLOTS.filter((slot) => result.picks[slot.id]).length;
  $('#plannerStatus').textContent =
    `${state.strategy === 'optimal' ? 'Exact optimizer' : 'Slot-share planner'} finished: ${filled} picks, $${result.totalCost} of $${result.budget} spent, $${result.headroom} left.`;
  renderFrontier();
  $('#planSummary').scrollIntoView({ behavior: reduceMotion.matches ? 'auto' : 'smooth', block: 'nearest' });
}

/* One-click judge demo: load a contrasting archetype, budget and mood tilt,
 * run the exact planner for real, then verify the canonical digest in place. */

const JUDGE_DEMO = {
  archetype: 'night-market-walker',
  budget: 40,
  moods: { energize: 12, unwind: 8, focus: 72, wander: 34 },
};

function judgeLabModule() {
  if (frontierLab) return Promise.resolve(frontierLab);
  return import('./js/engine/frontier-lab.js').then((module) => {
    if (!frontierLab) frontierLab = module;
    return module;
  });
}

function prepareJudgeDemoSession() {
  const archetype = NEIGHBORS.find((neighbor) => neighbor.id === JUDGE_DEMO.archetype);
  if (!archetype || !isValidProfile(archetype.profile)) throw new Error('demo archetype unavailable');
  state.profile = JSON.parse(JSON.stringify(archetype.profile));
  state.moods = { ...JUDGE_DEMO.moods };
  state.budget = JUDGE_DEMO.budget;
  state.strategy = 'optimal';
  $('#budgetRange').value = String(state.budget);
  $('#budgetOutput').textContent = `$${state.budget}`;
  for (const mood of MOODS) {
    $(`#mood-${mood.id}`).value = String(state.moods[mood.id]);
    $(`#mood-${mood.id}-out`).textContent = String(state.moods[mood.id]);
  }
  const radio = document.querySelector('input[name="plan-strategy"][value="optimal"]');
  if (radio) radio.checked = true;
  saveProfile();
  syncAllControls();
}

function renderJudgeDemoCard(result, brief, digest, verification) {
  const allocation = SLOTS.map((slot) => {
    const pick = result.picks[slot.id];
    return `${slot.verb} $${pick ? pick.cost : 0}`;
  }).join(', ');
  const intact = verification.ok && result.totalCost <= result.budget && result.filledSlots === SLOTS.length;
  $('#judgeDemoAllocation').textContent = allocation;
  $('#judgeDemoCost').textContent = `$${result.totalCost} of $${result.budget}, mean fit ${brief.plan.meanFit}, $${result.headroom} headroom`;
  $('#judgeDemoDigest').textContent = `sha256 ${digest}`;
  $('#judgeDemoVerdict').textContent = intact
    ? `Verdict: proof passed. The exact optimum filled ${result.filledSlots} slots inside budget and the canonical brief verified intact.`
    : 'Verdict: proof needs review. The planner or digest check did not hold.';
  $('#judgeDemoProof').textContent =
    `${brief.compare.plansScored} complete plans scored. Slot shares mean fit ${brief.compare.greedyMeanFit} for $${brief.compare.greedyCost}; exact optimum mean fit ${brief.compare.exactMeanFit} for $${brief.compare.exactCost}; regret gap ${brief.compare.regret} points.`;
  $('#judgeDemoCard').hidden = false;
}

async function runJudgeDemo() {
  const button = $('#judgeDemoButton');
  if (!button || button.disabled) return;
  button.disabled = true;
  $('#judgeDemoStatus').textContent = 'Loading the contrasting Night Market Walker session and running the exact planner.';
  try {
    const lab = await judgeLabModule();
    prepareJudgeDemoSession();
    const args = { profile: state.profile, moods: state.moods, budget: state.budget, catalog: CATALOG };
    const result = optimizeItinerary(args);
    renderPicks(result);
    renderLog(result.trace);
    $('#plannerStatus').textContent =
      `Judge demo exact optimizer finished: ${result.filledSlots} picks, $${result.totalCost} of $${result.budget} spent, $${result.headroom} left.`;
    renderFrontier();
    scheduleRefresh();
    const brief = lab.buildBrief({
      profile: state.profile,
      moods: state.moods,
      budget: state.budget,
      strategy: state.strategy,
      catalog: CATALOG,
    });
    const digest = lab.briefDigest(brief);
    const verification = lab.verifyBrief(lab.renderJsonBrief(brief, digest));
    renderJudgeDemoCard(result, brief, digest, verification);
    $('#judgeDemoStatus').textContent = verification.ok
      ? 'Demo proof complete. The live allocation, planner trace, frontier, and digest now reflect the same deterministic session.'
      : 'Demo completed, but digest verification failed. Inspect the proof card before trusting the result.';
    button.textContent = 'Run 30s Judge Demo Again';
  } catch {
    $('#judgeDemoStatus').textContent = 'The judge demo could not complete because the audit module or demo archetype failed to load.';
  } finally {
    button.disabled = false;
  }
}

/* Optimality and Regret Lab. The engine module is loaded dynamically so the
 * whole section stays hidden if its file ever fails to arrive. */

let frontierLab = null;
let briefCache = null;
const labMemo = {
  rowsKey: '',
  curveKey: '',
  comparator: null,
  curve: null,
  rowId: 'you',
  rowName: 'Your Sliders',
  rowProfile: null,
  brief: null,
};

import('./js/engine/frontier-lab.js')
  .then((module) => {
    frontierLab = module;
    initLab();
  })
  .catch(() => {
    const section = $('#lab');
    if (section) section.hidden = true;
  });

function initLab() {
  const section = $('#lab');
  if (!section) return;
  briefCache = frontierLab.createBriefCache();
  const restored = frontierLab.decodeShareState(location.hash);
  if (restored) applyShareState(restored);
  section.hidden = false;
  wireLab();
  applyLabOpen();
  renderLab();
  runLabTests();
}

function applyShareState(decoded) {
  state.profile = decoded.profile;
  state.moods = { ...state.moods, ...decoded.moods };
  state.budget = decoded.budget;
  state.strategy = decoded.strategy === 'exact' ? 'optimal' : 'greedy';
  state.labRow = decoded.archetype;
  state.labOpen = decoded.labOpen;
  $('#budgetRange').value = String(state.budget);
  $('#budgetOutput').textContent = `$${state.budget}`;
  for (const mood of MOODS) {
    $(`#mood-${mood.id}`).value = String(state.moods[mood.id]);
    $(`#mood-${mood.id}-out`).textContent = String(state.moods[mood.id]);
  }
  const radio = document.querySelector(`input[name="plan-strategy"][value="${state.strategy}"]`);
  if (radio) radio.checked = true;
  saveProfile();
  syncAllControls();
  scheduleRefresh();
}

function applyLabOpen() {
  const body = $('#labBody');
  const toggle = $('#labToggle');
  if (!body || !toggle) return;
  body.hidden = !state.labOpen;
  toggle.setAttribute('aria-expanded', state.labOpen ? 'true' : 'false');
  toggle.textContent = state.labOpen ? 'Hide the Lab' : 'Show the Lab';
}

function renderLab() {
  if (!frontierLab) return;
  const section = $('#lab');
  if (!section || section.hidden) return;

  const rowsKey = frontierLab.encodeShareState({
    profile: state.profile,
    moods: state.moods,
    budget: 0,
    strategy: 'greedy',
    archetype: 'you',
    labOpen: 1,
  });
  if (labMemo.rowsKey !== rowsKey) {
    labMemo.rowsKey = rowsKey;
    labMemo.comparator = frontierLab.buildComparator({
      profile: state.profile,
      moods: state.moods,
      catalog: CATALOG,
      neighbors: NEIGHBORS,
    });
  }
  if (!labMemo.comparator.rows.some((row) => row.id === state.labRow)) state.labRow = 'you';
  const tableKey = `${rowsKey}|${state.labRow}`;
  if (labMemo.tableKey !== tableKey) {
    labMemo.tableKey = tableKey;
    renderLabTable();
  }
  const row = labMemo.comparator.rows.find((r) => r.id === state.labRow);
  const curveKey = `${rowsKey}|${row.id}`;
  if (labMemo.curveKey !== curveKey) {
    labMemo.curveKey = curveKey;
    labMemo.rowId = row.id;
    labMemo.rowName = row.name;
    labMemo.rowProfile = row.profile;
    labMemo.curve = frontierLab.regretCurve({ profile: row.profile, moods: state.moods, catalog: CATALOG });
  }
  renderLabChart();
  renderLabBrief();
}

function renderLabTable() {
  const tbody = $('#labTableBody');
  const hadFocus =
    document.activeElement &&
    document.activeElement.classList &&
    document.activeElement.classList.contains('lab-row-pick');
  const pct = (v) => Math.round(v * 100);
  tbody.innerHTML = labMemo.comparator.rows
    .map((row) => {
      const cells = row.cells
        .map((cell) => {
          const g = pct(cell.greedy.meanFit);
          const e = pct(cell.exact.meanFit);
          const r = pct(cell.regret);
          const tip = `slot shares $${cell.greedy.cost}, exact $${cell.exact.cost}`;
          return `<td title="${tip}"><span class="lab-cell-g">${g}</span><span class="lab-cell-sep">/</span><span class="lab-cell-e">${e}</span><span class="lab-cell-r${r === 0 ? ' lab-r-zero' : ''}">${r > 0 ? `+${r}` : r}</span></td>`;
        })
        .join('');
      const action =
        row.source === 'archetype'
          ? `<button type="button" class="lab-load" data-load="${row.id}">Load into Studio</button>`
          : '<span class="lab-live-note">live sliders</span>';
      const knee = row.knee ? `$${row.knee.x}` : 'flat';
      return `<tr><td><button type="button" class="lab-row-pick" data-row="${row.id}" aria-pressed="${row.id === state.labRow}"><span class="lab-row-swatch" aria-hidden="true"></span>${row.name}</button></td>${cells}<td>${knee}</td><td>${row.frontierCount}/${row.planCount}</td><td>${action}</td></tr>`;
    })
    .join('');
  const violations = labMemo.comparator.violations;
  $('#labLadderNote').textContent = violations.length
    ? `Honesty check: ${violations.length} ladder cells broke an invariant and are flagged above.`
    : 'Cell math reads greedy / exact mean fit with the regret in parentheses. Every cell holds: the exact optimum never trails slot shares, and no plan overspends.';
  if (hadFocus) {
    const btn = tbody.querySelector('.lab-row-pick[aria-pressed="true"]');
    if (btn) btn.focus();
  }
}

function renderLabChart() {
  const box = $('#labChart');
  if (!box || !labMemo.curve) return;
  const model = frontierLab.chartModel(labMemo.curve, { w: 760, h: 280, budget: state.budget });
  box.innerHTML = frontierLab.chartSvg(model);
  const detail = $('#labChartDetail');
  if (!detail.textContent) {
    detail.textContent = `${labMemo.rowName} on the curve. Focus the knee or largest regret marker for the plan behind it.`;
  }
}

function showLabDetail(budget) {
  const detail = frontierLab.detailAt({ profile: labMemo.rowProfile, moods: state.moods, catalog: CATALOG, budget });
  const names = detail.exact.picks.filter((p) => p.title).map((p) => `${p.verb} ${p.title}`).join(', ') || 'nothing affordable';
  const e = Math.round(detail.exact.meanFit * 100);
  const g = Math.round(detail.greedy.meanFit * 100);
  const r = Math.round(detail.regret * 100);
  $('#labChartDetail').textContent =
    `At $${detail.budget} on ${labMemo.rowName}: exact optimum mean fit ${e} for $${detail.exact.cost} (${names}). Slot shares mean fit ${g} for $${detail.greedy.cost}. Regret ${r} points.`;
}

function renderLabBrief() {
  if (!briefCache) return;
  const key = frontierLab.encodeShareState(state);
  labMemo.brief = briefCache.payloadFor(key, () =>
    frontierLab.buildBrief({ profile: state.profile, moods: state.moods, budget: state.budget, strategy: state.strategy, catalog: CATALOG })
  );
  $('#labDigest').textContent = `sha256 ${labMemo.brief.digest}`;
}

function setLabStatus(text) {
  $('#labExportStatus').textContent = text;
}

const BRIEF_FILES = {
  json: ['tasteweave-brief.json', 'application/json'],
  csv: ['tasteweave-brief.csv', 'text/csv'],
  markdown: ['tasteweave-brief.md', 'text/markdown'],
};

function downloadBrief(kind) {
  const record = labMemo.brief;
  const meta = BRIEF_FILES[kind];
  if (!record || !meta) return;
  const blob = new Blob([record[kind]], { type: meta[1] });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = meta[0];
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  setLabStatus(`${meta[0]} written, stamped with digest ${record.digest.slice(0, 20)}.`);
}

function copyShareLink() {
  const link = `${location.href.split('#')[0]}#${frontierLab.encodeShareState(state)}`;
  const finish = (copied) => setLabStatus(`${copied ? 'Share link copied' : 'Share link, copy manually'}: ${link}`);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(link).then(
      () => finish(true),
      () => fallbackCopy(link, finish)
    );
  } else {
    fallbackCopy(link, finish);
  }
}

function fallbackCopy(text, finish) {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  area.remove();
  finish(copied);
}

function runTamperCheck() {
  const record = labMemo.brief;
  if (!record) return;
  const clean = frontierLab.verifyBrief(record.json);
  let bad = { ok: false, expected: '', found: '' };
  try {
    bad = frontierLab.verifyBrief(frontierLab.tamperJsonBrief(record.json));
  } catch {
    bad = { ok: true, expected: '', found: '' };
  }
  setLabStatus(
    bad.ok
      ? 'Tamper check failed to catch a mutation. The audit itself needs attention.'
      : `Clean brief verifies: ${clean.ok}. Mutated copy caught, expected ${String(bad.expected).slice(0, 16)} but found ${String(bad.found).slice(0, 16)}.`
  );
}

function runLabTests() {
  const results = frontierLab.runSelfTests({ catalog: CATALOG, neighbors: NEIGHBORS });
  const passed = results.filter((r) => r.pass).length;
  $('#labTestCount').textContent = `${passed}/${results.length} passing`;
  $('#labTestList').replaceChildren(
    ...results.map((r) => {
      const li = document.createElement('li');
      li.className = `lab-test ${r.pass ? 'lab-pass' : 'lab-fail'}`;
      const name = document.createElement('span');
      name.className = 'lab-test-name';
      name.textContent = r.name;
      const detail = document.createElement('span');
      detail.className = 'lab-test-detail';
      detail.textContent = r.pass ? r.detail : `FAILED ${r.detail}`;
      li.append(name, detail);
      return li;
    })
  );
}

function wireLab() {
  $('#labToggle').addEventListener('click', () => {
    state.labOpen = state.labOpen ? 0 : 1;
    applyLabOpen();
  });

  $('#labTableBody').addEventListener('click', (event) => {
    const pick = event.target.closest('.lab-row-pick');
    if (pick) {
      state.labRow = pick.dataset.row;
      renderLab();
      return;
    }
    const load = event.target.closest('.lab-load');
    if (load) loadArchetypeIntoStudio(load.dataset.load);
  });

  const chart = $('#labChart');
  chart.addEventListener('click', (event) => {
    const marker = event.target.closest('.lc-marker');
    if (marker) showLabDetail(Number(marker.dataset.budget));
  });
  chart.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const marker = event.target.closest('.lc-marker');
    if (!marker) return;
    event.preventDefault();
    showLabDetail(Number(marker.dataset.budget));
  });

  $('#labExportJson').addEventListener('click', () => downloadBrief('json'));
  $('#labExportCsv').addEventListener('click', () => downloadBrief('csv'));
  $('#labExportMd').addEventListener('click', () => downloadBrief('markdown'));
  $('#labShare').addEventListener('click', copyShareLink);
  $('#labTamper').addEventListener('click', runTamperCheck);
  $('#labRunTests').addEventListener('click', runLabTests);
}

function loadArchetypeIntoStudio(id) {
  const neighbor = NEIGHBORS.find((n) => n.id === id);
  if (!neighbor || !isValidProfile(neighbor.profile)) return;
  state.profile = JSON.parse(JSON.stringify(neighbor.profile));
  state.labRow = 'you';
  saveProfile();
  syncAllControls();
  scheduleRefresh();
  $('#labChartDetail').textContent = `${neighbor.name} loaded into the Profile Studio. Every slider now mirrors that archetype.`;
}

/* Wiring */

function wire() {
  buildMasterThreads();
  buildProfileSliders();
  syncAllControls();

  $('#randomize').addEventListener('click', () => {
    state.profile = randomProfile();
    saveProfile();
    syncAllControls();
    scheduleRefresh();
  });

  $('#resetProfile').addEventListener('click', () => {
    state.profile = defaultProfile();
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Nothing to clean up if storage is unavailable.
    }
    syncAllControls();
    scheduleRefresh();
  });

  for (const radio of document.querySelectorAll('input[name="domain-filter"]')) {
    radio.addEventListener('change', (event) => {
      state.filter = event.target.value;
      renderFeed();
    });
  }

  $('#budgetRange').addEventListener('input', (event) => {
    state.budget = Number(event.target.value) || 0;
    $('#budgetOutput').textContent = `$${state.budget}`;
    scheduleFrontier();
  });

  for (const mood of MOODS) {
    $(`#mood-${mood.id}`).addEventListener('input', (event) => {
      state.moods[mood.id] = Number(event.target.value) || 0;
      $(`#mood-${mood.id}-out`).textContent = event.target.value;
      scheduleFrontier();
    });
  }

  const shortcutToggle = $('#shortcutToggle');
  if (shortcutToggle) {
    shortcutToggle.addEventListener('change', (event) => {
      state.shortcuts = event.target.checked;
      const hint = $('#planKeyHint');
      if (hint) hint.hidden = !state.shortcuts;
    });
  }

  document.addEventListener('keydown', (event) => {
    if (!state.shortcuts) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target || {};
    const tag = String(target.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || target.isContentEditable || (tag === 'INPUT' && target.type !== 'range' && target.type !== 'radio')) return;
    const key = String(event.key || '').toLowerCase();
    if (key === 'p') {
      event.preventDefault();
      runPlanner();
    } else if (key === 'o') {
      event.preventDefault();
      const checked = document.querySelector('input[name="plan-strategy"]:checked');
      const next = document.querySelector(`input[name="plan-strategy"][value="${checked && checked.value === 'optimal' ? 'greedy' : 'optimal'}"]`);
      if (next) next.checked = true;
      runPlanner();
    }
  });

  $('#plannerForm').addEventListener('submit', runPlanner);
  $('#judgeDemoButton').addEventListener('click', runJudgeDemo);

  let resizeQueued = false;
  window.addEventListener('resize', () => {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => {
      resizeQueued = false;
      weaveViews.hero.resize();
      weaveViews.plate.resize();
      weaveViews.radar.resize();
      renderFrontier();
    });
  });

  const reveals = document.querySelectorAll('.reveal');
  if (reduceMotion.matches || !('IntersectionObserver' in window)) {
    reveals.forEach((el) => el.classList.add('in'));
  } else {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('in');
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.08 }
    );
    reveals.forEach((el) => observer.observe(el));
  }

  readPlannerControls();
  scheduleRefresh();
}

wire();
