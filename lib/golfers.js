'use strict';
// Golfer profiles: who is at the mat, the ball and clubs they play, and Kids mode.
// Kept in DATA_DIR/golfers.json, written whole (temp file + rename) on every change:
//
//   { version: 1, activeId, golfers: [golfer, ...] }
//
//   golfer = {
//     id, name,
//     kids: false,          Kids mode: the power-ups (lib/powerups.js) and the distance
//                           scaling to an adult's game (lib/junior.js)
//     powerups: true,       power-ups in Kids mode (they never appear outside it)
//     junior: { boost: 'auto' | 1.2..5, playLike: 'amateur' | 'scratch' | 'tour', age: 3..17 | null },
//     ball: { id } | { custom: { name, kind, massG, diamMm, surface } } | null
//     clubs: { DR: { id?, make?, model?, loft?, toy?: { headG, lengthIn } }, ... }
//     learned: { ratios: [number, ...] }   the junior's recent ball speeds as a share of
//                                         the adult reference (lib/junior.js), newest last
//   }
//
// A ball or club `id` names an entry of lib/gear-catalog.js; anything not in the
// catalog is a custom entry (a toy ball the user weighed and measured, say).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CLUB_SLOTS = Object.freeze(['DR', 'W3', 'H3', 'I4', 'I5', 'I6', 'I7', 'I8', 'I9', 'PW', 'SW', 'LW', 'PT']);
const PLAY_LIKE = Object.freeze(['amateur', 'scratch', 'tour']);
const BALL_KINDS = Object.freeze(['golf', 'range', 'foam', 'wiffle', 'plastic']);
const SURFACES = Object.freeze(['dimpled', 'smooth', 'holes']);
const MAX_GOLFERS = 12;
const MAX_LEARNED = 30;

class GolferError extends Error {
  constructor(message, status = 400) { super(message); this.name = 'GolferError'; this.status = status; }
}

const str = (v, max = 60) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const num = (v, lo, hi) => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi ? n : null;
};

function newId() { return `g-${crypto.randomBytes(4).toString('hex')}`; }

function cleanBall(b) {
  if (!b || typeof b !== 'object') return null;
  if (str(b.id, 80)) return { id: str(b.id, 80) };
  const c = b.custom;
  if (!c || typeof c !== 'object') return null;
  const kind = BALL_KINDS.includes(c.kind) ? c.kind : 'plastic';
  return {
    custom: {
      name: str(c.name) || 'My ball',
      kind,
      massG: num(c.massG, 0.5, 60),
      diamMm: num(c.diamMm, 20, 90),
      surface: SURFACES.includes(c.surface) ? c.surface : (kind === 'wiffle' ? 'holes' : kind === 'golf' || kind === 'range' ? 'dimpled' : 'smooth'),
    },
  };
}

function cleanClub(c) {
  if (!c || typeof c !== 'object') return null;
  const out = {};
  if (str(c.id, 80)) out.id = str(c.id, 80);
  if (str(c.make)) out.make = str(c.make);
  if (str(c.model)) out.model = str(c.model);
  const loft = num(c.loft, 0, 70);
  if (loft !== null) out.loft = loft;
  if (c.toy && typeof c.toy === 'object') {
    out.toy = { headG: num(c.toy.headG, 5, 400), lengthIn: num(c.toy.lengthIn, 10, 50) };
  }
  return Object.keys(out).length ? out : null;
}

function cleanGolfer(g, prev = null) {
  const src = g && typeof g === 'object' ? g : {};
  const base = prev || {};
  const junior = { ...(base.junior || {}), ...(src.junior && typeof src.junior === 'object' ? src.junior : {}) };
  const boost = junior.boost === 'auto' || junior.boost == null ? 'auto' : num(junior.boost, 1, 5);
  const clubs = {};
  const srcClubs = src.clubs && typeof src.clubs === 'object' ? src.clubs : base.clubs || {};
  for (const slot of CLUB_SLOTS) { const c = cleanClub(srcClubs[slot]); if (c) clubs[slot] = c; }
  const ratios = Array.isArray(base.learned?.ratios) ? base.learned.ratios.filter((r) => num(r, 0.05, 2) !== null) : [];
  return {
    id: base.id || str(src.id, 40) || newId(),
    name: str(src.name, 40) || base.name || 'Golfer',
    kids: 'kids' in src ? !!src.kids : !!base.kids,
    powerups: 'powerups' in src ? src.powerups !== false : base.powerups !== false,
    junior: {
      boost: boost ?? 'auto',
      playLike: PLAY_LIKE.includes(junior.playLike) ? junior.playLike : 'amateur',
      age: num(junior.age, 2, 17),
    },
    ball: 'ball' in src ? cleanBall(src.ball) : (base.ball || null),
    clubs,
    learned: { ratios: ratios.slice(-MAX_LEARNED) },
  };
}

function defaultData() {
  const g = cleanGolfer({ name: 'Player 1' });
  return { version: 1, activeId: g.id, golfers: [g] };
}

function createGolfers({ dataDir, fsImpl = fs, log = console } = {}) {
  const file = dataDir ? path.join(dataDir, 'golfers.json') : null;
  let data = null;

  function load() {
    if (data) return data;
    data = defaultData();
    if (!file) return data;
    let raw;
    try { raw = fsImpl.readFileSync(file, 'utf8'); } catch (err) {
      if (err.code !== 'ENOENT') log.warn(`[golfers] cannot read golfers.json: ${err.message}`);
      return data;
    }
    try {
      const d = JSON.parse(raw);
      const list = Array.isArray(d.golfers) ? d.golfers.slice(0, MAX_GOLFERS).map((g) => cleanGolfer(g, { ...g })) : [];
      if (list.length) data = { version: 1, golfers: list, activeId: list.some((g) => g.id === d.activeId) ? d.activeId : list[0].id };
    } catch (err) {
      log.warn(`[golfers] golfers.json unreadable (${err.message}); kept aside as golfers.json.corrupt`);
      try { fsImpl.renameSync(file, `${file}.corrupt`); } catch (_) { /* leave it */ }
    }
    return data;
  }

  function persist() {
    if (!file) return;
    try {
      fsImpl.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp.${process.pid}`;
      fsImpl.writeFileSync(tmp, JSON.stringify(data, null, 2));
      fsImpl.renameSync(tmp, file);
    } catch (err) { log.warn(`[golfers] could not save: ${err.message}`); }
  }

  const find = (id) => load().golfers.find((g) => g.id === id) || null;

  return {
    list() { const d = load(); return { activeId: d.activeId, golfers: d.golfers.map((g) => ({ ...g })) }; },
    active() { const d = load(); return find(d.activeId) || d.golfers[0]; },
    select(id) {
      if (!find(id)) throw new GolferError('No such golfer', 404);
      load().activeId = id; persist();
      return this.active();
    },
    // Add (no id) or change (id) a golfer; only the fields given change.
    save(patch) {
      const d = load();
      const prev = patch && patch.id ? find(patch.id) : null;
      if (patch && patch.id && !prev) throw new GolferError('No such golfer', 404);
      if (!prev && d.golfers.length >= MAX_GOLFERS) throw new GolferError(`At most ${MAX_GOLFERS} golfers`);
      const g = cleanGolfer(patch, prev);
      if (prev) d.golfers[d.golfers.indexOf(prev)] = g; else d.golfers.push(g);
      persist();
      return g;
    },
    remove(id) {
      const d = load();
      if (d.golfers.length <= 1) throw new GolferError('Keep at least one golfer');
      const g = find(id);
      if (!g) throw new GolferError('No such golfer', 404);
      d.golfers.splice(d.golfers.indexOf(g), 1);
      if (d.activeId === id) d.activeId = d.golfers[0].id;
      persist();
    },
    // One more learned ratio for a junior (lib/junior.js), newest last.
    learn(id, ratio) {
      const g = find(id);
      if (!g || num(ratio, 0.05, 2) === null) return;
      g.learned.ratios = [...g.learned.ratios, +ratio.toFixed(4)].slice(-MAX_LEARNED);
      persist();
    },
    forgetLearned(id) {
      const g = find(id);
      if (!g) return;
      g.learned.ratios = [];
      persist();
    },
  };
}

module.exports = { createGolfers, cleanGolfer, GolferError, CLUB_SLOTS, PLAY_LIKE, BALL_KINDS };
