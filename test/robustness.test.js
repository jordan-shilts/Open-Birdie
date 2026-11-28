'use strict';
// Tier-0 reliability regressions: malformed launch-monitor packets must not
// corrupt the round, and a course with no playable holes must be rejected
// rather than wedge the game. Pure logic — drives Game/parseOsm directly.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Game } = require('../lib/game');
const { parseOsm } = require('../lib/course');

function course(holeCount = 1, par = 4) {
  return {
    name: 'Test Course', surfaces: [], boundary: null, elevation: null,
    holes: Array.from({ length: holeCount }, () => ({
      par, tee: [0, 0], pin: [0, 100], lengthYd: 400, line: [[0, 0], [0, 100]],
    })),
  };
}

test('handleShot rejects malformed ball data without corrupting the round', () => {
  const g = new Game();
  g.setCourse(course(1));
  const bad = [
    {},                                   // no Speed
    { Speed: NaN, VLA: 15 },              // NaN (the original poisoning case)
    { Speed: 'fast' },                    // wrong type
    { Speed: 0 }, { Speed: -5 },          // non-positive
    { Speed: 99999 },                     // absurd
  ];
  for (const b of bad) assert.equal(g.handleShot(b), null);
  // strokes untouched and ball still finite — no NaN poisoning
  assert.equal(g.strokes, 0);
  assert.ok(Number.isFinite(g.ball.x) && Number.isFinite(g.ball.y));
});

test('a valid shot still works after a malformed packet (recovery)', () => {
  const g = new Game();
  g.setCourse(course(1));
  assert.equal(g.handleShot({ Speed: NaN }), null);       // poison attempt
  const r = g.handleShot({ Speed: 120, VLA: 15, HLA: 0, TotalSpin: 3000 });
  assert.ok(r, 'valid shot after a bad one must still resolve');
  assert.equal(g.strokes, 1);
  assert.ok(Number.isFinite(g.ball.x) && Number.isFinite(g.ball.y));
  assert.ok(Number.isFinite(g.distToPinYd));
});

test('handleShot sanitizes out-of-range launch fields instead of failing', () => {
  const g = new Game();
  g.setCourse(course(1));
  // extreme but finite VLA/HLA/spin should be clamped, not NaN-propagated
  const r = g.handleShot({ Speed: 130, VLA: 999, HLA: -999, TotalSpin: 999999, SpinAxis: NaN });
  assert.ok(r);
  assert.ok(Number.isFinite(r.end.x) && Number.isFinite(r.end.y));
});

test('setCourse rejects a course with no playable holes and keeps the loaded one', () => {
  const g = new Game();
  g.setCourse(course(2));
  for (const bad of [course(0), { holes: [] }, {}, null]) {
    assert.throws(() => g.setCourse(bad), /no playable holes/i);
  }
  // the good course is still active (guard runs before any mutation)
  assert.equal(g.state().loaded, true);
  assert.equal(g.state().holeCount, 2);
});

test('parseOsm throws when hole lines exist but none are playable', () => {
  const osm = { elements: [
    { type: 'way', tags: { golf: 'green' }, geometry: [{ lat: 0, lon: 0 }, { lat: 0, lon: 0.001 }, { lat: 0.001, lon: 0.001 }, { lat: 0, lon: 0 }] },
    { type: 'way', tags: { golf: 'hole' }, geometry: [{ lat: 0, lon: 0 }] }, // 1 point -> unplayable
  ] };
  assert.throws(() => parseOsm(osm, 'Test', null), /playable/i);
});

// A monitor that sends back and side spin but no SpinAxis: the axis is worked out from
// them. GSPro's Open Connect has the two on the same side (its own example pairs
// SpinAxis -13.2 with SideSpin -800; OpenFlight sends SideSpin = TotalSpin x sin(axis)),
// and positive is a fade for a right-hander (lib/physics.js), so side spin to the right
// must curve the ball right, and match the axis the club card shows (lib/club-delivery.js).
test('with no SpinAxis, side spin to the right is a positive axis: the ball curves right', () => {
  const { launchFromBall } = require('../lib/game');
  const { clubDelivery } = require('../lib/club-delivery');
  const { simulateShot } = require('../lib/physics');
  const fade = { Speed: 150, VLA: 12, HLA: 0, BackSpin: 2500, SideSpin: 800 };
  const draw = { ...fade, SideSpin: -800 };
  const f = launchFromBall(fade), d = launchFromBall(draw);
  assert.ok(Math.abs(f.spinAxis - 17.74) < 0.01, `fade axis ${f.spinAxis}`);
  assert.ok(Math.abs(d.spinAxis + 17.74) < 0.01, `draw axis ${d.spinAxis}`);
  assert.equal(clubDelivery(null, fade, 'DR').spinAxis, Math.round(f.spinAxis * 10) / 10, 'the club card and the flight agree');
  assert.equal(clubDelivery(null, draw, 'DR').spinAxis, Math.round(d.spinAxis * 10) / 10);
  const flat = () => 'fairway';
  assert.ok(simulateShot(f, { x: 0, y: 0 }, 0, flat).offlineYd > 5, 'a fade finishes right of the line');
  assert.ok(simulateShot(d, { x: 0, y: 0 }, 0, flat).offlineYd < -5, 'a draw finishes left of it');
  // a SpinAxis the monitor sends is used as it is
  assert.equal(launchFromBall({ ...fade, SpinAxis: -4 }).spinAxis, -4);
});
