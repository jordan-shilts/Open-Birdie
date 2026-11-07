'use strict';
// Power-ups: on a kids course for every golfer, and on any course in Kids mode (a golfer
// profile's, lib/golfers.js). Each hole has a few glowing pick-ups in its landing zones
// (the drive zone, a par 5's lay-up zone, short of the green); a ball that flies low
// past one, lands or rolls near it collects it. The first one is ready for the next shot at once, later
// ones wait in a pocket of three; tapping one in the pocket swaps it in.
//
//   rocket   Rocket Ball     the next full shot flies about a fifth farther
//   laser    Laser Shot      the next full shot starts nearly straight and barely curves
//   bounce   Super Bounce    the next full shot bounces higher and rolls out
//   calm     Wind Stopper    no wind on the next full shot
//   skipper  Water Skipper   the next full shot skips over water instead of going in
//   magnet   Magnet Ball     the next shot (putts too) that finishes within 30 yd of the
//                            pin is pulled three quarters of the way to it
//   bigcup   Giant Cup       used when picked up: a cup three times as wide for the rest
//                            of the hole
//
// Gameplay only ever changes through the launch and the physics options handed to
// lib/physics.js and, for the magnet and the skipper, where the ball finishes; the
// physics itself stays the standard physics.

const { YD } = require('./physics');

const TYPES = Object.freeze({
  rocket: { label: 'Rocket Ball', icon: '🚀', color: '#ff5a36', tip: 'Next shot flies farther' },
  laser: { label: 'Laser Shot', icon: '🎯', color: '#19c3ff', tip: 'Next shot flies straight' },
  bounce: { label: 'Super Bounce', icon: '🏀', color: '#ff9f1c', tip: 'Next shot bounces and rolls' },
  calm: { label: 'Wind Stopper', icon: '🍃', color: '#7bd389', tip: 'No wind on the next shot' },
  skipper: { label: 'Water Skipper', icon: '🐸', color: '#2ec4b6', tip: 'Next shot skips over water' },
  magnet: { label: 'Magnet Ball', icon: '🧲', color: '#e63946', tip: 'Close shots get pulled in' },
  bigcup: { label: 'Giant Cup', icon: '⭐', color: '#ffd60a', tip: 'A giant cup on this hole' },
});
const ON_PUTTS = new Set(['magnet']);   // the rest wait for a full shot
const POCKET = 3;
const PICKUP_M = 7;            // collected within 7 m (horizontal) ...
const PICKUP_LOW_M = 12;       // ... of a ball no higher than 12 m above the ground
const ROCKET_SPEED = 1.14;     // ball speed x1.14: about +20 % carry with a driver or an iron
const LASER_KEEP = 0.25;       // start direction and spin axis kept (a quarter of each)
const BOUNCE = Object.freeze({ e: 1.7, keep: 1.35, roll: 0.55 });
const MAGNET_YD = 30;
const MAGNET_PULL = 0.75;
const BIG_CUP = 3;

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

function lineLength(line) {
  let L = 0;
  for (let i = 1; i < line.length; i++) L += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
  return L;
}
function along(line, d) {
  let left = d;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (left <= L || i === line.length - 1) {
      const t = Math.min(1, Math.max(0, left / L));
      return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, dx: (b[0] - a[0]) / L, dy: (b[1] - a[1]) / L };
    }
    left -= L;
  }
  return { x: line[0][0], y: line[0][1], dx: 0, dy: 1 };
}

// Where the pick-ups go on each hole: in the landing zones of an adult's game (a junior
// in Kids mode plays at that level, lib/junior.js): a par 3 short of the green; a par 4
// in the drive zone (~235 yd, nearer on a short hole) and short of the green; a par 5
// in the drive zone, the lay-up zone and short of the green. A few metres either side
// of the line, never in water or sand.
// Types are spread so every hole offers something different (a skipper where water
// is in play, a giant cup by the green).
function placeTokens(course, surfaceAt) {
  const rnd = mulberry32(0x5eed + (course.holes?.length || 0));
  const out = [];
  (course.holes || []).forEach((h, hi) => {
    const line = Array.isArray(h.line) && h.line.length > 1 ? h.line : [h.tee, h.pin];
    const L = lineLength(line);
    const DRIVE_M = 215;
    const at = h.par <= 3 ? [L - 30]
      : h.par === 4 ? [Math.min(0.72 * L, DRIVE_M), L - 30]
        : [Math.min(0.5 * L, DRIVE_M + 5), L - 95, L - 30];
    const hasWater = (() => {
      for (let d = 20; d < L; d += 8) { const p = along(line, d); if (surfaceAt && surfaceAt(p.x, p.y) === 'water') return true; }
      return false;
    })();
    const pool = ['laser', 'bounce', 'calm', 'magnet', 'rocket'];
    const tokens = [];
    const taken = new Set();
    at.forEach((d0, k) => {
      let type;
      if (h.par <= 3) type = hi % 2 ? 'magnet' : 'bigcup';
      else if (k === 0) type = hasWater ? 'skipper' : 'rocket';
      else if (k === at.length - 1 && rnd() < 0.3) type = 'bigcup';
      else {
        const left = pool.filter((t) => !taken.has(t));
        type = left[Math.floor(rnd() * left.length)];
      }
      taken.add(type);
      const side = (k + hi) % 2 ? 1 : -1;
      let spot = null;
      for (let tries = 0; tries < 12 && !spot; tries++) {
        const d = Math.max(25, Math.min(L - 12, d0 + (tries ? (tries % 2 ? 1 : -1) * Math.ceil(tries / 2) * 9 : 0)));
        const p = along(line, d);
        const off = side * (4 + rnd() * 6);
        const x = p.x + p.dy * off, y = p.y - p.dx * off;
        const s = surfaceAt ? surfaceAt(x, y) : 'fairway';
        if (s !== 'water' && s !== 'bunker' && s !== 'ob') spot = { x: +x.toFixed(2), y: +y.toFixed(2) };
      }
      if (spot) tokens.push({ id: `h${hi + 1}-${k + 1}`, type, ...spot });
    });
    out.push(tokens);
  });
  return out;
}

class PowerUps {
  // isOn(): whether power-ups are in play right now (Kids mode); placed on every course
  constructor(course, surfaceAt, isOn = () => false) {
    this.isOn = isOn;
    this.tokens = placeTokens(course, surfaceAt);
    this.collected = new Set();
    this.armed = null;
    this.pocket = [];
    this.bigCupHole = null;
  }

  get enabled() { return !!this.isOn(); }

  snapshot() {
    return { collected: [...this.collected], armed: this.armed, pocket: [...this.pocket], bigCupHole: this.bigCupHole };
  }
  restore(s) {
    if (!s) return;
    this.collected = new Set(s.collected);
    this.armed = s.armed;
    this.pocket = [...s.pocket];
    this.bigCupHole = s.bigCupHole;
  }
  reset() { this.restore({ collected: [], armed: null, pocket: [], bigCupHole: null }); }

  // Swap a pocketed power-up in (the armed one, if any, goes to the pocket).
  arm(index) {
    if (!Number.isInteger(index) || index < 0 || index >= this.pocket.length) return false;
    const [type] = this.pocket.splice(index, 1);
    if (this.armed) this.pocket.unshift(this.armed);
    this.armed = type;
    return true;
  }

  // What the armed power-up does to this shot: { launch, opts, used } with the launch
  // and physics options to play it with. `puttish`: the physics will play it as a putt.
  beforeShot(holeIndex, launch, opts, puttish) {
    const out = { launch, opts, used: null };
    if (!this.enabled) return out;
    if (this.bigCupHole === holeIndex) out.opts = { ...out.opts, cupRadius: (out.opts.cupRadius || 0.22) * BIG_CUP };
    const t = this.armed;
    if (!t || t === 'magnet' || (puttish && !ON_PUTTS.has(t))) return out;
    out.used = t;
    if (t === 'rocket') out.launch = { ...launch, speedMph: launch.speedMph * ROCKET_SPEED };
    if (t === 'laser') out.launch = { ...launch, hla: launch.hla * LASER_KEEP, spinAxis: (launch.spinAxis || 0) * LASER_KEEP };
    if (t === 'bounce') out.opts = { ...out.opts, bounce: BOUNCE };
    if (t === 'calm') out.opts = { ...out.opts, wind: null };
    if (t === 'skipper') out.skipper = true;
    this.armed = null;
    return out;
  }

  // The magnet, after the flight: the finish pulled toward the pin. Returns the new end
  // (and whether it dropped) or null when the magnet is not armed or the ball is too far.
  magnet(end, pin) {
    if (!this.enabled || this.armed !== 'magnet') return null;
    const dYd = Math.hypot(pin[0] - end.x, pin[1] - end.y) / YD;
    if (dYd > MAGNET_YD) return null;
    this.armed = null;
    const x = pin[0] + (end.x - pin[0]) * (1 - MAGNET_PULL), y = pin[1] + (end.y - pin[1]) * (1 - MAGNET_PULL);
    return { x, y, holed: Math.hypot(pin[0] - x, pin[1] - y) < 0.6 };
  }

  // Pick-ups the ball passed: low enough over the ground and close enough on the map.
  collect(holeIndex, points, terrain) {
    if (!this.enabled) return [];
    const got = [];
    for (const tok of this.tokens[holeIndex] || []) {
      if (this.collected.has(tok.id)) continue;
      const hit = points.some((p) => Math.hypot(p.x - tok.x, p.y - tok.y) < PICKUP_M &&
        (p.z == null || !terrain || p.z - terrain.h(p.x, p.y) < PICKUP_LOW_M));
      if (!hit) continue;
      this.collected.add(tok.id);
      got.push(tok);
      if (tok.type === 'bigcup') { this.bigCupHole = holeIndex; continue; }
      if (!this.armed) this.armed = tok.type;
      else { this.pocket.unshift(tok.type); this.pocket.length = Math.min(this.pocket.length, POCKET); }
    }
    return got;
  }

  state(holeIndex) {
    if (!this.enabled) return null;
    return {
      armed: this.armed,
      pocket: [...this.pocket],
      bigCup: this.bigCupHole === holeIndex,
      tokens: (this.tokens[holeIndex] || []).filter((t) => !this.collected.has(t.id)),
    };
  }
}

module.exports = { PowerUps, placeTokens, TYPES, PICKUP_M, ROCKET_SPEED };
