import test from 'node:test';
import assert from 'node:assert/strict';
import { aimForTarget, headingDeg, pushDeg, wrapDeg } from '../public/aim-target.mjs';

const YD = 0.9144;
const ball = { x: 0, y: 0 };
// a point `yd` out on heading `deg`
const at = (deg, yd) => ({ x: Math.sin(deg * Math.PI / 180) * yd * YD, y: Math.cos(deg * Math.PI / 180) * yd * YD });

test('headings run clockwise from north', () => {
  assert.equal(Math.round(headingDeg(ball, { x: 0, y: 10 })), 0);
  assert.equal(Math.round(headingDeg(ball, { x: 10, y: 0 })), 90);
  assert.equal(Math.round(headingDeg(ball, { x: -10, y: 0 })), -90);
  assert.equal(wrapDeg(350), -10);
  assert.equal(wrapDeg(-190), 170);
});

test('the push is how far right of the aim the prediction stops', () => {
  // aimed on heading 26 (4 left of a line on 30); the ball stops on 30.3: a 4.3 push
  const p = pushDeg({ ball, aimDeg: 26, rest: at(30.3, 136) });
  assert.ok(Math.abs(p - 4.3) < 1e-6, String(p));
  assert.equal(pushDeg({ ball, aimDeg: 30, rest: null }), 0);
  assert.equal(pushDeg({ ball, aimDeg: undefined, rest: at(30, 136) }), 0);
  assert.equal(pushDeg({ ball, aimDeg: 30, rest: { x: 0.2, y: 0.1 } }), 0);   // a ball that goes nowhere
});

test('the target goes where it is put: the aim takes the push off', () => {
  // the Augusta par-3 case: the sand wedge starts 4.3 right; the pin is on the line
  const aim = aimForTarget({ ball, baseDeg: 0, target: at(0, 136), push: 4.3 });
  assert.equal(aim, -4.5);   // to the half degree, as the aim control holds it
  // and a spot 10 yd right of the pin needs only a little left
  const right = aimForTarget({ ball, baseDeg: 0, target: at(Math.atan2(10, 136) * 180 / Math.PI, 136), push: 4.3 });
  assert.equal(right, 0);
});

test('without a push the aim is the spot\'s direction', () => {
  assert.equal(aimForTarget({ ball, baseDeg: 120, target: at(132, 150) }), 12);
  assert.equal(aimForTarget({ ball, baseDeg: 120, target: at(110, 150) }), -10);
});

test('across north the angles still fold', () => {
  assert.equal(aimForTarget({ ball, baseDeg: 355, target: at(5, 150) }), 10);
  assert.equal(aimForTarget({ ball, baseDeg: 5, target: at(355, 150) }), -10);
});

test('the aim stays inside the control', () => {
  assert.equal(aimForTarget({ ball, baseDeg: 0, target: at(50, 150) }), 30);
  assert.equal(aimForTarget({ ball, baseDeg: 0, target: at(-50, 150) }), -30);
});

test('no aim for a spot on the ball or behind it', () => {
  assert.equal(aimForTarget({ ball, baseDeg: 0, target: { x: 0.3, y: 0.2 } }), null);
  assert.equal(aimForTarget({ ball, baseDeg: 0, target: at(170, 50) }), null);
  assert.equal(aimForTarget({ ball, baseDeg: 0, target: null }), null);
});
