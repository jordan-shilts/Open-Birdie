'use strict';
// The carry boost (lib/carry-boost.js): the player's full swings carry ~40 yd farther
// (~30 on a cold day), part swings proportionally less, putts not at all.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { simulateShot } = require('../lib/physics');
const { CLUB_FULL } = require('../lib/game');
const { boostYdFor, speedFactorFor, clubSpeedFactor, BOOST_YD, COLD_BOOST_YD } = require('../lib/carry-boost');

const typical = (club) => ({ speedMph: CLUB_FULL[club].speedMph, vla: CLUB_FULL[club].vla, hla: 0, totalSpin: CLUB_FULL[club].spin, spinAxis: 0 });
const flat = (launch, speedFactor = 1, surface = 'fairway') => simulateShot(launch, { x: 0, y: 0 }, 0, () => surface, { speedFactor });

test('the boost: 40 yd, 30 on a cold day, in a straight line between', () => {
  assert.equal(BOOST_YD, 40);
  assert.equal(COLD_BOOST_YD, 30);
  assert.equal(boostYdFor({ tempF: 70 }), 40);
  assert.equal(boostYdFor({ tempF: 95 }), 40);
  assert.equal(boostYdFor({ tempF: 60 }), 40);
  assert.equal(boostYdFor({ tempF: 45 }), 30, 'the Cold preset');
  assert.equal(boostYdFor({ tempF: 20 }), 30);
  assert.equal(boostYdFor({ tempF: 52.5 }), 35);
  assert.equal(boostYdFor(null), 40, 'standard conditions are 70 °F');
});

test('a full swing with any club carries the boost farther on level ground', () => {
  for (const club of ['DR', 'W3', 'I4', 'I7', 'PW', 'GW', 'SW', 'LW']) {
    const launch = typical(club);
    for (const yd of [40, 30]) {
      const f = speedFactorFor(launch, yd);
      assert.ok(f > 1 && f < 2, `${club}: x${f}`);
      const gain = flat(launch, f).carryYd - flat(launch).carryYd;
      assert.ok(Math.abs(gain - yd) < 0.3, `${club} +${yd}: carried +${gain.toFixed(2)}`);
    }
  }
});

test('nothing to add, no usable launch, or the putter: no boost', () => {
  assert.equal(speedFactorFor(typical('I7'), 0), 1);
  assert.equal(speedFactorFor(null, 40), 1);
  assert.equal(speedFactorFor({ speedMph: 0, vla: 10 }, 40), 1);
  assert.equal(clubSpeedFactor({ club: 'PT' }), 1);
  assert.equal(clubSpeedFactor({ club: 'I7', boostYd: 0 }), 1);
  assert.equal(clubSpeedFactor({ club: 'I7' }), speedFactorFor(typical('I7'), 40));
  assert.equal(clubSpeedFactor({ club: 'I7', conditions: { tempF: 40 } }), speedFactorFor(typical('I7'), 30));
  // no club known: the launch itself is taken as the full swing
  const odd = { speedMph: 120, vla: 14, hla: 0, totalSpin: 5000, spinAxis: 0 };
  assert.equal(clubSpeedFactor({ launch: odd }), speedFactorFor(odd, 40));
});

test('one factor a club: a part swing gains proportionally less', () => {
  const full = typical('SW');
  const f = clubSpeedFactor({ club: 'SW' });
  const half = { ...full, speedMph: full.speedMph * 0.5, totalSpin: full.totalSpin * 0.5 };
  const gain = flat(half, f).carryYd - flat(half).carryYd;
  assert.ok(gain > 3 && gain < 25, `a half wedge gains ${gain.toFixed(1)} yd`);
});

test('the physics never boosts a putt', () => {
  const putt = { speedMph: 6, vla: 0, hla: 0, totalSpin: 0, spinAxis: 0 };
  assert.deepEqual(flat(putt, 1.5, 'green'), flat(putt, 1, 'green'));
  // a chip from the green is not a putt: it is boosted
  const chip = { speedMph: 30, vla: 30, hla: 0, totalSpin: 3000, spinAxis: 0 };
  assert.ok(flat(chip, 1.3, 'green').carryYd > flat(chip, 1, 'green').carryYd);
});
