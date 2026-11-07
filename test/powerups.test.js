'use strict';
// Power-ups (lib/powerups.js, in lib/game.js): where they sit, when they are in play,
// collecting them, and what each does to a shot.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Game } = require('../lib/game');
const { builtinCourse } = require('../lib/builtin-courses');
const { placeTokens, PowerUps } = require('../lib/powerups');
const { makeSurfaceLookup } = require('../lib/course');
const { simulateShot, YD } = require('../lib/physics');

const kidsGame = (golfer = null) => {
  const g = new Game();
  g.golfer = golfer;
  g.setCourse(builtinCourse('dino-valley'));
  return g;
};
const drive = { Speed: 150, VLA: 12, HLA: 0, TotalSpin: 2600, SpinAxis: 0 };

test('pick-ups sit in the landing zones: the drive zone and short of the green', () => {
  const c = builtinCourse('dino-valley');
  const at = makeSurfaceLookup(c);
  const tokens = placeTokens(c, at);
  c.holes.forEach((h, i) => {
    const yd = tokens[i].map((t) => Math.hypot(t.x - h.tee[0], t.y - h.tee[1]) / YD);
    assert.equal(tokens[i].length, h.par <= 3 ? 1 : h.par === 4 ? 2 : 3, `hole ${h.ref}`);
    if (h.par >= 4) assert.ok(yd[0] > 170 && yd[0] < 250, `hole ${h.ref} drive zone ${yd[0]}`);
    const last = tokens[i][tokens[i].length - 1];
    assert.ok(Math.hypot(last.x - h.pin[0], last.y - h.pin[1]) / YD < 45, `hole ${h.ref} last pick-up short of the green`);
    for (const t of tokens[i]) assert.ok(!['water', 'bunker', 'ob'].includes(at(t.x, t.y)));
  });
});

test('in play on a kids course for everyone and in Kids mode anywhere; a golfer can turn them off', () => {
  assert.equal(kidsGame().powerups.enabled, true);
  assert.equal(kidsGame({ id: 'a', kids: false, powerups: true }).powerups.enabled, true);
  assert.equal(kidsGame({ id: 'a', kids: true, powerups: false }).powerups.enabled, false);
  const course = { ...builtinCourse('dino-valley'), kids: false };   // a course that is not a kids course
  const g = new Game();
  g.setCourse(course);
  assert.equal(g.powerups.enabled, false);
  assert.equal(g.state().powerups, null);
  g.golfer = { id: 'k', kids: true };
  assert.equal(g.powerups.enabled, true);
  assert.equal(g.state().powerups.tokens.length, 2);
});

test('a drive through the first pick-up collects it; the rocket is ready for the next shot', () => {
  const g = kidsGame();
  const [rocket] = g.state().powerups.tokens;
  assert.equal(rocket.type, 'rocket');
  const hla = (Math.atan2(rocket.x, rocket.y) * 180) / Math.PI;
  const r = g.handleShot({ ...drive, Speed: 141, VLA: 13, HLA: hla, TotalSpin: 3300 }, 'Driver');
  assert.deepEqual(r.powerups.collected.map((t) => t.type), ['rocket']);
  assert.equal(g.state().powerups.armed, 'rocket');
  assert.equal(g.state().powerups.tokens.some((t) => t.id === rocket.id), false);
  // a mulligan puts the pick-up back
  assert.ok(g.mulligan());
  assert.equal(g.state().powerups.armed, null);
  assert.ok(g.state().powerups.tokens.some((t) => t.id === rocket.id));
});

test('what each power-up does to a shot', () => {
  const pu = new PowerUps({ holes: [] }, null, () => true);
  const L = { speedMph: 150, vla: 12, hla: 4, totalSpin: 2600, spinAxis: 8 };
  pu.armed = 'rocket';
  let out = pu.beforeShot(0, L, {}, false);
  assert.equal(out.used, 'rocket');
  assert.ok(out.launch.speedMph > 150 * 1.1);
  const fly = (l, o = {}) => simulateShot(l, { x: 0, y: 0 }, 0, () => 'fairway', o).carryYd;
  const gain = fly(out.launch) / fly(L);
  assert.ok(gain > 1.15 && gain < 1.3, `rocket carry x${gain.toFixed(2)}`);
  pu.armed = 'laser';
  out = pu.beforeShot(0, L, {}, false);
  assert.equal(out.launch.hla, 1);
  assert.equal(out.launch.spinAxis, 2);
  pu.armed = 'calm';
  out = pu.beforeShot(0, L, { wind: { speedMps: 9, fromDeg: 0 } }, false);
  assert.equal(out.opts.wind, null);
  pu.armed = 'bounce';
  out = pu.beforeShot(0, L, {}, false);
  const roll = (o) => { const s = simulateShot(L, { x: 0, y: 0 }, 0, () => 'fairway', o); return s.totalYd - s.carryYd; };
  assert.ok(roll(out.opts) > roll({}) * 1.3, 'super bounce rolls out');
  // full-shot power-ups wait out a putt; the magnet does not
  pu.armed = 'rocket';
  out = pu.beforeShot(0, { speedMph: 6, vla: 0, hla: 0, totalSpin: 0, spinAxis: 0 }, {}, true);
  assert.equal(out.used, null);
  assert.equal(pu.armed, 'rocket');
  pu.armed = 'magnet';
  assert.equal(pu.magnet({ x: 0, y: 40 * YD }, [0, 0]), null, 'too far: no pull');
  const m = pu.magnet({ x: 0, y: 20 }, [0, 0]);
  assert.ok(Math.abs(m.y - 5) < 1e-9 && pu.armed === null);
  // the giant cup is for the rest of the hole
  pu.bigCupHole = 0;
  assert.ok(pu.beforeShot(0, L, {}, false).opts.cupRadius > 0.6);
  assert.equal(pu.beforeShot(1, L, {}, false).opts.cupRadius, undefined);
});

test('the pocket holds three; tapping one swaps it in', () => {
  const pu = new PowerUps({ holes: [] }, null, () => true);
  pu.tokens = [[{ id: 'a', type: 'rocket', x: 0, y: 10 }, { id: 'b', type: 'laser', x: 0, y: 20 }, { id: 'c', type: 'calm', x: 0, y: 30 }, { id: 'd', type: 'bounce', x: 0, y: 40 }, { id: 'e', type: 'magnet', x: 0, y: 50 }]];
  const pts = [0, 10, 20, 30, 40, 50].map((y) => ({ x: 0, y, z: 0 }));
  pu.collect(0, pts, { h: () => 0 });
  assert.equal(pu.armed, 'rocket');
  assert.deepEqual(pu.pocket, ['magnet', 'bounce', 'calm']);
  assert.ok(pu.arm(2));
  assert.equal(pu.armed, 'calm');
  assert.deepEqual(pu.pocket, ['rocket', 'magnet', 'bounce']);
  assert.equal(pu.arm(5), false);
});

test('a high ball over a pick-up does not collect it', () => {
  const pu = new PowerUps({ holes: [] }, null, () => true);
  pu.tokens = [[{ id: 'a', type: 'rocket', x: 0, y: 100 }]];
  assert.deepEqual(pu.collect(0, [{ x: 0, y: 100, z: 30 }], { h: () => 0 }), []);
  assert.equal(pu.collect(0, [{ x: 3, y: 100, z: 4 }], { h: () => 0 }).length, 1);
});
