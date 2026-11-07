'use strict';
// Toy and practice balls and Kids mode (lib/balls.js, lib/junior.js, the physics'
// opts.ball): the toy ball's own flight, the golf ball the same swing would have hit,
// and a junior's shot scaled up to an adult's.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { simulateShot } = require('../lib/physics');
const { resolveBall } = require('../lib/balls');
const { golfEquivalent, adultEquivalent, boostFor, learnRatio } = require('../lib/junior');

const at0 = { x: 0, y: 0 };
const fairway = () => 'fairway';
const carry = (l, o = {}) => simulateShot(l, at0, 0, fairway, o).carryYd;

test('a golf ball flies exactly as before; opts.ball flies a light ball on its own air', () => {
  const L = { speedMph: 120, vla: 16, hla: 0, totalSpin: 7000, spinAxis: 0 };
  const a = simulateShot(L, at0, 0, fairway, {});
  const b = simulateShot(L, at0, 0, fairway, { ball: null });
  assert.equal(a.carryYd, b.carryYd);
  assert.equal(a.totalYd, b.totalYd);
  const toy = resolveBall({ id: 'toy-plastic' });
  const t = simulateShot({ ...L, speedMph: 50, totalSpin: 1500 }, at0, 0, fairway, { ball: toy.physics, carryOnly: true });
  assert.ok(t.carryYd > 8 && t.carryYd < 30, `toy ball carries ${t.carryYd}`);
  assert.ok(t.carryYd < carry({ ...L, speedMph: 50, totalSpin: 1500 }), 'a light ball dies in the air');
  const heavy = resolveBall({ custom: { kind: 'plastic', massG: 30, diamMm: 42 } });
  assert.ok(carry({ ...L, speedMph: 50 }, { ball: heavy.physics }) > t.carryYd, 'a heavier ball of the same size carries farther');
});

test('balls resolve from the catalog or the golfer\'s own measurements', () => {
  assert.equal(resolveBall(null).kind, 'golf');
  const pv1 = resolveBall({ id: 'titleist-pro-v1' });
  assert.equal(pv1.name, 'Titleist Pro V1');
  assert.equal(pv1.physics, null);
  assert.equal(pv1.compression, 92);
  const toy = resolveBall({ id: 'toy-plastic' });
  assert.ok(toy.toy);
  assert.deepEqual(toy.estimated, ['weight', 'size']);
  const mine = resolveBall({ custom: { name: 'Blue ball', kind: 'plastic', massG: 9.5, diamMm: 44, surface: 'smooth' } });
  assert.deepEqual(mine.estimated, []);
  assert.equal(mine.physics.massKg, 0.0095);
  assert.equal(mine.physics.radiusM, 0.022);
});

test('golf equivalent: untouched for a golf ball; from the measured club speed, else the toy ball\'s speed', () => {
  const L = { speedMph: 45, vla: 15, hla: 2, totalSpin: 0, spinAxis: 3 };
  const golf = resolveBall({ id: 'titleist-pro-v1' });
  assert.equal(golfEquivalent(L, golf, { clubKey: 'DR' }).launch, L);
  const toy = resolveBall({ id: 'toy-plastic' });
  const fromClub = golfEquivalent(L, toy, { clubKey: 'DR', clubSpeedMph: 32 });
  assert.equal(fromClub.how, 'club speed');
  assert.ok(Math.abs(fromClub.launch.speedMph - 32 * 1.5 * 0.97) < 0.1);
  const fromBall = golfEquivalent(L, toy, { clubKey: 'DR' });
  assert.equal(fromBall.how, 'toy ball speed');
  assert.ok(fromBall.clubSpeedMph < 45, 'a light ball comes off faster than the club');
  // launch angle, start line and spin axis stay the swing's
  for (const r of [fromClub, fromBall]) {
    assert.equal(r.launch.vla, 15); assert.equal(r.launch.hla, 2); assert.equal(r.launch.spinAxis, 3);
    assert.ok(r.launch.totalSpin > 0);
  }
  const heavierHead = golfEquivalent(L, toy, { clubKey: 'DR', toyHeadG: 250 });
  assert.ok(heavierHead.clubSpeedMph < fromBall.clubSpeedMph, 'with a heavier head the same toy-ball speed means a slower swing');
});

test('Kids mode: a junior\'s usual shot plays as the reference adult\'s usual shot', () => {
  const learned = (r) => ({ kids: true, junior: { boost: 'auto', playLike: 'amateur' }, learned: { ratios: [r, r, r, r] } });
  const kid = learned(0.4);                  // 40 % of tour driver speed: 66.8 mph
  const usual = { speedMph: 0.4 * 167, vla: 14, hla: -1, totalSpin: 1100, spinAxis: -4 };
  const a = adultEquivalent(usual, kid, 'DR');
  assert.ok(Math.abs(a.launch.speedMph - 133) < 0.6, `plays ${a.launch.speedMph} mph, the average adult's 133`);
  assert.equal(a.launch.vla, 14); assert.equal(a.launch.hla, -1); assert.equal(a.launch.spinAxis, -4);
  assert.ok(a.launch.totalSpin >= 0.5 * 3275 && a.launch.totalSpin <= 2 * 3275);
  // a better strike stays better by the same share
  const better = adultEquivalent({ ...usual, speedMph: usual.speedMph * 1.1 }, kid, 'DR');
  assert.ok(Math.abs(better.launch.speedMph / a.launch.speedMph - 1.1) < 0.01);
  // playing like a tour pro asks for more
  assert.ok(adultEquivalent(usual, { ...kid, junior: { ...kid.junior, playLike: 'tour' } }, 'DR').launch.speedMph > 160);
  // a set boost wins over learning; never below x1, never above x5
  assert.equal(boostFor({ junior: { boost: 2.5 }, learned: { ratios: [0.9, 0.9, 0.9] } }).k, 2.5);
  assert.equal(boostFor(learned(1.2)).k, 1);
  assert.equal(boostFor({ junior: { boost: 'auto', age: 6 }, learned: { ratios: [] } }).source, 'age 6');
  assert.ok(boostFor({ junior: { boost: 'auto', age: 6 }, learned: { ratios: [] } }, 'DR', { toy: true }).k >
    boostFor({ junior: { boost: 'auto', age: 6 }, learned: { ratios: [] } }).k, 'a toy set swings slower');
});

test('what a shot teaches about a junior: not a duff', () => {
  const kid = { learned: { ratios: [0.4, 0.42, 0.41] } };
  assert.ok(Math.abs(learnRatio(70, 'DR', kid) - 70 / 167) < 1e-9);
  assert.equal(learnRatio(25, 'DR', kid), null, 'a mishit');
  assert.equal(learnRatio(70, 'PT', kid), null);
});
