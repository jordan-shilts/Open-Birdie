// P0a: gameplay/debug UI must not leak into survey/beauty (non-play) framings.
// The gate is a pure predicate so it can be tested without a renderer or DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPlayFraming, ballReadScale, pinReadScale, BALL_RADIUS_M, MIN_BALL_VIEW } from '../public/render/framing.js';

test('isPlayFraming: only idle + not animating is a play framing', () => {
  assert.equal(isPlayFraming('idle', false), true);   // address view — gameplay UI shows
  assert.equal(isPlayFraming('idle', true), false);   // shot replay in progress — UI hidden
  assert.equal(isPlayFraming('free', false), false);  // free-roam / overview / beauty — no gameplay UI
  assert.equal(isPlayFraming('static', false), false); // shot tracer (frozen cam) — no gameplay UI
});

test('ballReadScale: true size up close, a small on-screen floor at range, true size in survey framings', () => {
  const tan29 = Math.tan(29 * Math.PI / 180);
  // on screen: the ball's share of the view's height
  const share = (dist, mode, anim) => (2 * BALL_RADIUS_M * ballReadScale(dist, mode, anim, tan29)) / (2 * dist * tan29);
  assert.equal(BALL_RADIUS_M, 0.02135);                  // 42.7 mm across
  // up close, at address and through the replay: the real ball, never inflated
  for (const d of [1, 3, 6, 7.5]) {
    assert.equal(ballReadScale(d, 'idle', false, tan29), 1, `${d} m at address`);
    assert.equal(ballReadScale(d, 'static', true, tan29), 1, `${d} m in the replay`);
  }
  // at range it keeps MIN_BALL_VIEW of the view (~3.5 px of 720), no more
  for (const d of [30, 100, 250]) {
    assert.ok(Math.abs(share(d, 'idle', false) - MIN_BALL_VIEW) < 1e-12, `${d} m at address`);
    assert.ok(Math.abs(share(d, 'static', true) - MIN_BALL_VIEW) < 1e-12, `${d} m in the replay`);
  }
  assert.ok(MIN_BALL_VIEW * 720 <= 3.6);
  // a tighter lens shows it bigger, so it needs less help
  assert.ok(ballReadScale(100, 'idle', false, tan29 / 2) < ballReadScale(100, 'idle', false, tan29));
  // survey / flyover framings: true scale, never a billboard
  assert.equal(ballReadScale(1000, 'free', false, tan29), 1);
  assert.equal(ballReadScale(1000, 'flyover', null, tan29), 1);
});

test('pinReadScale: inflates for readability ONLY in play framing', () => {
  assert.equal(pinReadScale(1000, 'idle', false), 6);     // far, clamped to max
  assert.equal(pinReadScale(100, 'idle', false), 1.3);    // mid (100*0.013)
  assert.equal(pinReadScale(1000, 'free', false), 1);     // survey — true scale
  assert.equal(pinReadScale(1000, 'idle', true), 1);      // replay — true scale
});
