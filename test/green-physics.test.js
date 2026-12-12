'use strict';
// The ball on and round the green (lib/physics.js): a spinning chip checks, only a full,
// fast, steep wedge spins back and then only a few yards, the bounce off a green stays
// low, the roll decelerates as the Stimpmeter says and always comes to rest, and the
// replay meets the ground at every bounce.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { simulateShot, stimpDecel, MPH, YD } = require('../lib/physics');
const { makeTerrain } = require('../lib/elevation');
const { CLUB_FULL } = require('../lib/game');

const FT = YD / 3;
const green = () => 'green';
// 10 yd carry, 8,925 rpm: the lob-wedge chip that came back to the golfer's feet
const CHIP_10YD = { speedMph: 21.5, vla: 45, hla: 0, totalSpin: 8925, spinAxis: 0 };
// the same swing as the launch monitor read it (a ~7 yd carry here)
const CHIP_REPORTED = { speedMph: 18, vla: 49.8, hla: 0, totalSpin: 8925, spinAxis: 0 };
const full = (k) => ({ speedMph: CLUB_FULL[k].speedMph, vla: CLUB_FULL[k].vla, hla: 0, totalSpin: CLUB_FULL[k].spin, spinAxis: 0 });
const fly = (launch, opts = {}, surf = green) => simulateShot(launch, { x: 0, y: 0 }, 0, surf, opts);
// a 60 m square of 1 m ground round the shot, rising away from the golfer (north) at `slope`
function hill(slope) {
  const n = 61, heights = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) heights.push(slope * (j - 10));
  return makeTerrain({ minX: -30, minY: -10, cellM: 1, nx: n, ny: n, heights }, [], { smooth: true });
}
// the golfer chips from the fringe (y < 4 m) onto the green
const fringeThenGreen = (x, y) => (y < 4 ? 'fairway' : 'green');

test('a 10-yd chip with 8,925 rpm ends near where it lands, never back at the golfer', () => {
  for (const launch of [CHIP_10YD, CHIP_REPORTED]) {
    for (const firmness of [0, 0.5, 1]) {
      const r = fly(launch, { firmness });
      const landYd = r.land.y / YD, endYd = r.end.y / YD;
      assert.ok(r.carryYd > 6 && r.carryYd < 11, `carry ${r.carryYd.toFixed(1)}`);
      // checks: at most a foot back, a yard or so on at most
      assert.ok(endYd >= landYd - 1 / 3, `firmness ${firmness}: back ${(landYd - endYd).toFixed(2)} yd from where it landed`);
      assert.ok(endYd <= landYd + 1.5, `firmness ${firmness}: ran on ${(endYd - landYd).toFixed(2)} yd`);
    }
    // on a green that runs back down toward the golfer, as steep as the bare-earth data
    // under some real greens (13 %), it still stops where it checks
    for (const slope of [0.04, 0.08, 0.13]) {
      const r = fly(launch, { terrain: hill(slope) }, fringeThenGreen);
      const landYd = r.land.y / YD, endYd = r.end.y / YD;
      assert.ok(endYd >= landYd - 1 / 3, `${slope * 100}% slope: came back ${(landYd - endYd).toFixed(2)} yd`);
      assert.ok(endYd > 0.8 * landYd, `${slope * 100}% slope: ended ${endYd.toFixed(1)} yd from the golfer`);
      assert.ok(r.points[r.points.length - 1].t < 4, `${slope * 100}% slope: still rolling at ${r.points[r.points.length - 1].t.toFixed(1)} s`);
    }
  }
});

test('a slow pitch with spin checks and releases forward, it does not zip back', () => {
  const pitch = { speedMph: 40, vla: 35, hla: 0, totalSpin: 6000, spinAxis: 0 };
  for (const firmness of [0, 0.5, 1]) {
    const roll = (fly(pitch, { firmness }).end.y - fly(pitch, { firmness }).land.y) / YD;
    assert.ok(roll >= 0 && roll < 4, `firmness ${firmness}: roll ${roll.toFixed(2)} yd`);
  }
});

test('a full wedge spins back at most a few yards, and only on a green that takes it', () => {
  for (const k of ['LW', 'SW', 'PW']) {
    const roll = (firmness) => { const r = fly(full(k), { firmness }); return (r.end.y - r.land.y) / YD; };
    const soft = roll(0), normal = roll(0.5), firm = roll(1);
    assert.ok(soft < normal && normal < 0 && firm > normal, `${k}: ${soft.toFixed(2)} / ${normal.toFixed(2)} / ${firm.toFixed(2)}`);
    assert.ok(soft >= -3.2, `${k} on a soft green came back ${(-soft).toFixed(2)} yd`);
    assert.ok(firm >= -0.2, `${k} on a firm green: ${firm.toFixed(2)} yd`);
  }
  // a fast green with a 5 % slope back down toward the golfer still lets it come back only a few yards
  const r = fly(full('SW'), { firmness: 0, terrain: hill(0.05) });
  assert.ok((r.land.y - r.end.y) / YD < 10, `downslope zip ${((r.land.y - r.end.y) / YD).toFixed(1)} yd`);
});

test('the bounce off a green stays low for a full iron, a chip still hops', () => {
  const peak = (r) => {
    let top = 0;
    for (const p of r.points) if (p.t > r.flightTime) top = Math.max(top, p.z);
    return top;
  };
  for (const k of ['PW', 'I9', 'I7']) {
    const h = peak(fly(full(k)));
    assert.ok(h < 0.5, `${k} first bounce ${h.toFixed(2)} m`);
  }
  const chipHop = peak(fly(CHIP_10YD));
  assert.ok(chipHop > 0.05 && chipHop < 0.4, `chip hop ${chipHop.toFixed(2)} m`);
});

test('green roll: a ball off the Stimpmeter rolls the reading in feet, then stops smoothly', () => {
  const v = 1.83;   // the stimp ramp's release speed
  for (const stimp of [9, 10.5, 13]) {
    const r = fly({ speedMph: v / MPH, vla: 0, hla: 0, totalSpin: 0, spinAxis: 0 }, { putt: true, greenStimp: stimp });
    const ft = r.end.y / FT;
    assert.ok(Math.abs(ft - stimp) < 0.03 * stimp, `stimp ${stimp}: rolled ${ft.toFixed(2)} ft`);
    // steady deceleration to rest: speed never rises and the last metre takes its time
    const pts = r.points;
    let last = Infinity;
    for (let i = 1; i < pts.length; i++) {
      const dt = pts[i].t - pts[i - 1].t;
      if (dt < 1e-6) continue;
      const s = (pts[i].y - pts[i - 1].y) / dt;
      assert.ok(s <= last + 1e-6 && s >= 0, `speed ${s.toFixed(3)} after ${last.toFixed(3)}`);
      last = s;
    }
  }
  assert.ok(Math.abs(stimpDecel(10.5) - 0.523) < 0.002);
});

test('a ball on a steep green comes to rest instead of running away down it', () => {
  // a dying putt up a 13 % slope: it stops and stays, it does not roll back down 10 m
  const r = simulateShot({ speedMph: 2, vla: 0, hla: 0, totalSpin: 0, spinAxis: 0 }, { x: 0, y: 5 }, 0, green, { putt: true, terrain: hill(0.13) });
  const back = 5 - r.end.y;
  assert.ok(back < 0.5, `came back ${back.toFixed(2)} m`);
  assert.ok(r.points[r.points.length - 1].t < 3);
  // downhill it runs out farther than on the flat, and still stops
  const flat = fly({ speedMph: 4, vla: 0, hla: 0, totalSpin: 0, spinAxis: 0 }, { putt: true });
  const down = simulateShot({ speedMph: 4, vla: 0, hla: 0, totalSpin: 0, spinAxis: 180 }, { x: 0, y: 40 }, 180, green, { putt: true, terrain: hill(0.13) });
  const downM = 40 - down.end.y;
  assert.ok(downM > flat.end.y && downM < 4 * flat.end.y, `downhill ${downM.toFixed(2)} m vs flat ${flat.end.y.toFixed(2)} m`);
});

test('the replay touches the ground at every bounce', () => {
  const terrain = hill(0.02);
  for (const launch of [full('DR'), full('I7'), full('SW'), CHIP_10YD]) {
    for (const surf of [green, () => 'fairway']) {
      const r = simulateShot(launch, { x: 0, y: 0 }, 0, surf, { terrain });
      const bounces = r.events.filter((e) => e.type === 'bounce');
      assert.ok(bounces.length > 0);
      for (const b of bounces) {
        const p = r.points.find((q) => q.x === b.x && q.y === b.y);
        assert.ok(p, `a replay point at the bounce (${b.x.toFixed(2)}, ${b.y.toFixed(2)})`);
        assert.ok(Math.abs(p.z - terrain.h(p.x, p.y)) < 1e-9);
      }
    }
  }
});
