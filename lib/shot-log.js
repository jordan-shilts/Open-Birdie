'use strict';
// Every launch-monitor shot with who hit it and with what (DATA_DIR/shot-log.jsonl, one
// JSON line per shot, newest last; past MAX_LINES the oldest are dropped), and from it
// the gear comparison: how the golfer's real balls and clubs perform.
//
// Only real gear counts in the comparison: shots in Kids mode, with a foam, perforated
// or toy ball, or with a toy club are logged (they show in the golfer's history) but
// left out, as are putts and practice-panel test shots (never logged).
//
//   line = { at, golfer: {id, name}, kids, club: {key, name, toy}, ball: {id, name, kind},
//            measured: {speed, vla, hla, spin, spinAxis, clubSpeed?},
//            played: {speed, spin} | null,  k?, result: {carry, total, offline, apex},
//            flat: {carry, total, offline, apex} (still air, flat fairway, no trees: what a
//            launch monitor reports; the comparison uses it), toyCarry?, course, hole, practice, putt }

const fs = require('fs');
const path = require('path');

const MAX_LINES = 20000;
const MIN_N = 3;   // shots of a ball or club before it gets a row

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const sd = (a) => (a.length > 1 ? Math.sqrt(a.reduce((s, v) => s + (v - mean(a)) ** 2, 0) / (a.length - 1)) : 0);
const r = (v, d = 1) => (finite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

function createShotLog({ dataDir, fsImpl = fs, log = console } = {}) {
  const file = dataDir ? path.join(dataDir, 'shot-log.jsonl') : null;
  let lines = null;

  function load() {
    if (lines) return lines;
    lines = [];
    if (!file) return lines;
    let raw = '';
    try { raw = fsImpl.readFileSync(file, 'utf8'); } catch (err) {
      if (err.code !== 'ENOENT') log.warn(`[shot-log] cannot read: ${err.message}`);
      return lines;
    }
    for (const row of raw.split('\n')) {
      if (!row.trim()) continue;
      try { lines.push(JSON.parse(row)); } catch (_) { /* a torn last line */ }
    }
    if (lines.length > MAX_LINES) lines = lines.slice(-MAX_LINES);
    return lines;
  }

  function append(entry) {
    load().push(entry);
    if (!file) return;
    try {
      fsImpl.mkdirSync(path.dirname(file), { recursive: true });
      if (lines.length > MAX_LINES * 1.1) {
        lines = lines.slice(-MAX_LINES);
        fsImpl.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
      } else {
        fsImpl.appendFileSync(file, JSON.stringify(entry) + '\n');
      }
    } catch (err) { log.warn(`[shot-log] could not write: ${err.message}`); }
  }

  return { append, all: () => [...load()], stats: (opts) => gearStats(load(), opts) };
}

const realGear = (l) => !l.kids && !l.putt && l.ball && (l.ball.kind === 'golf' || l.ball.kind === 'range') && !(l.club && l.club.toy);

// the flight to compare: the launch monitor's (flat, still air), else the course's
const flight = (l) => l.flat || l.result || {};

function summarize(rows) {
  const pick = (f) => rows.map(f).filter(finite);
  const clubSpeed = pick((l) => l.measured.clubSpeed);
  const ball = pick((l) => l.measured.speed);
  const smash = rows.filter((l) => finite(l.measured.clubSpeed) && l.measured.clubSpeed > 0).map((l) => l.measured.speed / l.measured.clubSpeed);
  const carry = pick((l) => flight(l).carry);
  return {
    n: rows.length,
    clubSpeed: clubSpeed.length ? r(mean(clubSpeed)) : null,
    ballSpeed: r(mean(ball)),
    smash: smash.length ? r(mean(smash), 2) : null,
    launch: r(mean(pick((l) => l.measured.vla))),
    spin: Math.round(mean(pick((l) => l.measured.spin))),
    carry: carry.length ? r(mean(carry)) : null,
    carrySd: carry.length > 1 ? r(sd(carry)) : null,
    offlineSd: r(sd(pick((l) => flight(l).offline))),
    // carry per mph of club speed: compares balls across swings of different speed
    carryPerMph: clubSpeed.length && carry.length ? r(mean(rows.filter((l) => finite(l.measured.clubSpeed) && finite(flight(l).carry) && l.measured.clubSpeed > 0)
      .map((l) => flight(l).carry / l.measured.clubSpeed)) || null, 2) : null,
  };
}

// { golfer, balls: [{ball, ...summary}], clubs: [{club, ...}], byClub: {DR: [{ball, ...}]} }
function gearStats(all, { golferId = null } = {}) {
  const rows = all.filter((l) => realGear(l) && (!golferId || (l.golfer && l.golfer.id === golferId)));
  const groupBy = (list, key) => {
    const m = new Map();
    for (const l of list) { const k = key(l); if (!k) continue; if (!m.has(k)) m.set(k, []); m.get(k).push(l); }
    return m;
  };
  const balls = [...groupBy(rows, (l) => l.ball.name)].filter(([, v]) => v.length >= MIN_N)
    .map(([ball, v]) => ({ ball, kind: v[0].ball.kind, ...summarize(v) })).sort((a, b) => b.n - a.n);
  const clubs = [...groupBy(rows, (l) => (l.club && l.club.key ? `${l.club.key}|${l.club.name || ''}` : null))].filter(([, v]) => v.length >= MIN_N)
    .map(([k, v]) => ({ slot: k.split('|')[0], club: k.split('|')[1] || null, ...summarize(v) }));
  const byClub = {};
  for (const [slot, v] of groupBy(rows, (l) => l.club && l.club.key)) {
    const per = [...groupBy(v, (l) => l.ball.name)].filter(([, w]) => w.length >= MIN_N).map(([ball, w]) => ({ ball, ...summarize(w) }));
    if (per.length) byClub[slot] = per.sort((a, b) => b.n - a.n);
  }
  return { shots: rows.length, balls, clubs, byClub };
}

module.exports = { createShotLog, gearStats, realGear };
