'use strict';
// The carry boost: the player's full swings carry this many yards farther than the
// launch monitor's numbers fly here, so the game matches the distances they get on a
// real course (+40 yd a club, about +30 on a cold day).
//
// It is a ball-speed multiplier per club (simulateShot's speedFactor), never a fixed
// number of yards: the factor that adds the boost to the club's full swing (the
// player's median launch for it, lib/bag.js modelFor) adds proportionally less to a
// part swing with the same club, and nothing to a putt (lib/physics.js skips putts).
// Real shots (lib/game.js, lib/practice.js) and every prediction (lib/predict.js) use
// the same factor, so what the lineup shows is what the shot does.
//
//   boostYdFor(conditions)                yards for today's temperature
//   speedFactorFor(launch, boostYd)       the factor that adds boostYd to this launch's carry
//   clubSpeedFactor({ bag, club, launch, conditions })
//                                         the factor for a club (its full swing, or the
//                                         launch itself when the club is unknown)
//
// BIRDIE_CARRY_BOOST / BIRDIE_CARRY_BOOST_COLD set the yards (0 turns the boost off).

const { simulateShot } = require('./physics');
const { normalizeConditions } = require('./conditions');

const yards = (v, dflt) => {
  const n = v === undefined || v === '' ? dflt : Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : dflt;
};
const BOOST_YD = yards(process.env.BIRDIE_CARRY_BOOST, 40);
const COLD_BOOST_YD = yards(process.env.BIRDIE_CARRY_BOOST_COLD, 30);
const WARM_F = 60;   // this warm or warmer: the full boost
const COLD_F = 45;   // this cold or colder (the Cold preset): the cold boost
const FACTOR_MAX = 2;
const ITER = 14;     // bisection steps: the factor to ~0.0001

// Yards to add for the conditions' temperature: the cold boost at COLD_F and below,
// the full boost at WARM_F and above, in a straight line between.
function boostYdFor(conditions, { warm = BOOST_YD, cold = COLD_BOOST_YD } = {}) {
  const t = normalizeConditions(conditions).tempF;
  if (t >= WARM_F) return warm;
  if (t <= COLD_F) return cold;
  return cold + (warm - cold) * (t - COLD_F) / (WARM_F - COLD_F);
}

// Carry (yd) of a launch on level fairway in still, standard air.
const FLAT = () => 'fairway';
function flatCarry(launch, speedFactor) {
  return simulateShot(launch, { x: 0, y: 0 }, 0, FLAT, { carryOnly: true, speedFactor }).carryYd;
}

const cache = new Map();
// The ball-speed factor that carries this launch boostYd farther (1 when there is
// nothing to add or the launch is not a usable full swing).
function speedFactorFor(launch, boostYd) {
  if (!launch || !(boostYd > 0) || !(launch.speedMph > 0) || !Number.isFinite(launch.vla)) return 1;
  const key = [launch.speedMph, launch.vla, launch.totalSpin || 0].map((v) => v.toFixed(1)).join('|') + `|${boostYd.toFixed(2)}`;
  if (cache.has(key)) return cache.get(key);
  const target = flatCarry(launch, 1) + boostYd;
  let lo = 1, hi = FACTOR_MAX;
  if (!(flatCarry(launch, hi) >= target)) {
    lo = hi;   // even double speed falls short (a topped or skied shot): cap it
  } else {
    for (let i = 0; i < ITER; i++) {
      const mid = (lo + hi) / 2;
      if (flatCarry(launch, mid) < target) lo = mid; else hi = mid;
    }
  }
  const f = Math.round(((lo + hi) / 2) * 10000) / 10000;
  if (cache.size > 500) cache.clear();
  cache.set(key, f);
  return f;
}

// The factor for a club: from its full swing (the player's median launch, else the
// typical one), so every swing with the club gets the same multiplier. An unknown
// club (no club from the monitor or the player) is taken as the launch itself.
function clubSpeedFactor({ bag = null, club = null, launch = null, conditions = null, boostYd = null } = {}) {
  const yd = boostYd ?? boostYdFor(conditions);
  if (!(yd > 0)) return 1;
  const { modelFor } = require('./bag');   // here: bag.js needs game.js, which needs this
  const model = club ? modelFor(bag, club) : null;
  if (model && model.launch && model.launch.vla < 2 && model.launch.speedMph < 40) return 1;   // the putter
  return speedFactorFor(model ? model.launch : launch, yd);
}

module.exports = { boostYdFor, speedFactorFor, clubSpeedFactor, BOOST_YD, COLD_BOOST_YD };
