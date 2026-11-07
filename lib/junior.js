'use strict';
// From the ball the launch monitor measured to the shot the game plays, in two steps.
//
//   1. golfEquivalent: a foam, perforated or toy plastic ball -> the golf ball the same
//      swing would have sent. The swing's club speed is the monitor's when it measured
//      one, else it comes from the toy ball's speed by the impact of two bodies:
//        ball speed = club speed x (1 + e) / (1 + m_ball / m_head)
//      (e the ball's restitution off the face, lib/balls.js; m_head the toy club's head
//      when the golfer weighed it, else 100 g, a junior rubber head's weight). The golf
//      ball then leaves that club speed at the club's smash factor (lib/club-delivery.js
//      CLUB_DELIVERY, 3 % off a perfect strike) with tour-typical spin for that speed.
//
//   2. adultEquivalent (Kids mode): that shot scaled up to an adult's game. Ball speed x k,
//      with k the adult reference over the junior's typical speed for the club, so a
//      junior hitting their usual shot plays the reference adult's usual shot, and a
//      better or worse strike stays better or worse by the same share. Spin scales with
//      the speed (kept within half to twice the adult's for that club).
//      k comes from the junior's own shots (the median of the last 30 full shots, from
//      three on) or, before that, their age (a toy set: 60 % of that swing speed, an
//      estimate); a fixed boost overrides both.
//
// Both steps keep the launch angle, start direction and spin axis: a push, a slice or
// a thin one plays as just that.
//
// Reference adults: TrackMan PGA Tour averages (the long-standing table: driver 167 mph
// ball speed ... PW 102; https://hankhaney.com/app/uploads/2019/01/ball_data.pdf), and
// from TrackMan's Combine driver averages the male scratch golfer (161 mph, 2,896 rpm)
// and the average male amateur (133 mph, 3,275 rpm), their other clubs in the tour
// gaps (TrackMan: 7-iron carry is ~64 % of driver carry from tour players to amateurs).
// Junior driver club speed by age: U.S. Kids Golf (World Championship testing, via
// GolfWRX: 5: 51 mph ... 12: 86); 3, 4 and 13+ are estimates.

const { CLUB_DELIVERY } = require('./club-delivery');

const TOUR = Object.freeze({
  DR: { speed: 167, spin: 2686 }, W3: { speed: 158, spin: 3655 }, H3: { speed: 146, spin: 4437 },
  I4: { speed: 137, spin: 4836 }, I5: { speed: 132, spin: 5361 }, I6: { speed: 127, spin: 6231 },
  I7: { speed: 120, spin: 7097 }, I8: { speed: 115, spin: 7998 }, I9: { speed: 109, spin: 8647 },
  PW: { speed: 102, spin: 9304 },
  SW: { speed: 88, spin: 10000 }, LW: { speed: 80, spin: 10500 },   // estimates: no TrackMan row
});
const PLAY_LIKE = Object.freeze({
  tour: { label: 'Tour pro', factor: 1, driverSpin: 2686 },
  scratch: { label: 'Scratch golfer', factor: 161 / 167, driverSpin: 2896 },
  amateur: { label: 'Average adult', factor: 133 / 167, driverSpin: 3275 },
});
const AGE_DRIVER_MPH = Object.freeze({ 3: 40, 4: 46, 5: 51, 6: 58, 7: 62, 8: 68, 9: 73, 10: 76, 11: 82, 12: 86, 13: 90, 14: 93, 15: 96, 16: 99, 17: 102 });
const JUNIOR_SMASH = 1.40;        // a junior's driver (an estimate, under the amateur's 1.44)
const DEFAULT_TOUR_RATIO = 0.55;  // no age, no shots yet: about an 8-year-old's driver
const LEARN_MIN = 3;
const TOY_SWING = 0.6;          // a toy set swings slower than a real junior club (an estimate)
const K_MIN = 1, K_MAX = 5;
const TOY_HEAD_G = 100;
const STRIKE = 0.97;

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const r1 = (v) => Math.round(v * 10) / 10;
const ref = (club) => TOUR[club] || TOUR.I7;

function median(a) {
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Step 1. launch: lib/game.js launchFromBall's. ball: lib/balls.js resolveBall's.
// clubSpeedMph: the monitor's (null when not measured). toyHeadG: the club head's weight
// when it is a toy club the golfer weighed. Returns { launch, clubSpeedMph, how } with
// how null when the ball is a golf ball already.
function golfEquivalent(launch, ball, { clubKey = 'I7', clubSpeedMph = null, toyHeadG = null } = {}) {
  if (!ball || !ball.toy) return { launch, clubSpeedMph, how: null };
  const smashToy = (1 + ball.e) / (1 + ball.massG / (toyHeadG || TOY_HEAD_G));
  const measured = finite(clubSpeedMph) && clubSpeedMph >= 12 && clubSpeedMph <= 140;
  const club = measured ? clubSpeedMph : launch.speedMph / smashToy;
  const smash = (CLUB_DELIVERY[clubKey] || CLUB_DELIVERY.I7).smash * STRIKE;
  const speed = club * smash;
  const r = ref(clubKey);
  return {
    launch: { ...launch, speedMph: r1(speed), totalSpin: Math.round(r.spin * Math.min(1.2, speed / r.speed)) },
    clubSpeedMph: r1(club),
    how: measured ? 'club speed' : 'toy ball speed',
  };
}

// The factor a junior's golf-ball speed is multiplied by: { k, source }.
function boostFor(golfer, clubKey, { toy = false } = {}) {
  const j = (golfer && golfer.junior) || {};
  const play = PLAY_LIKE[j.playLike] || PLAY_LIKE.amateur;
  if (finite(j.boost)) return { k: clamp(j.boost, K_MIN, K_MAX), source: 'set' };
  const ratios = (golfer && golfer.learned && golfer.learned.ratios) || [];
  let tourRatio, source;
  if (ratios.length >= LEARN_MIN) { tourRatio = median(ratios); source = `your last ${ratios.length} shots`; }
  else if (finite(j.age) && AGE_DRIVER_MPH[Math.round(j.age)]) {
    tourRatio = (AGE_DRIVER_MPH[Math.round(j.age)] * JUNIOR_SMASH) / TOUR.DR.speed * (toy ? TOY_SWING : 1);
    source = `age ${Math.round(j.age)}${toy ? ', toy set' : ''}`;
  } else { tourRatio = DEFAULT_TOUR_RATIO * (toy ? TOY_SWING : 1); source = 'a starting guess'; }
  void clubKey;
  return { k: Math.round(clamp(play.factor / tourRatio, K_MIN, K_MAX) * 100) / 100, source };
}

// Step 2. Returns { launch, k, source, playLike }.
function adultEquivalent(launch, golfer, clubKey = 'I7', { spinMeasured = true, toy = false } = {}) {
  const { k, source } = boostFor(golfer, clubKey, { toy });
  const play = PLAY_LIKE[golfer?.junior?.playLike] || PLAY_LIKE.amateur;
  const r = ref(clubKey);
  const adultSpin = clubKey === 'DR' ? play.driverSpin : r.spin;
  const speed = launch.speedMph * k;
  const adultRefSpeed = r.speed * play.factor;
  const spin = spinMeasured && launch.totalSpin > 0
    ? clamp(launch.totalSpin * k, 0.5 * adultSpin, 2 * adultSpin)
    : adultSpin * clamp(speed / adultRefSpeed, 0.5, 1.3);
  return {
    launch: { ...launch, speedMph: r1(Math.min(220, speed)), totalSpin: Math.round(spin) },
    k: Math.round(k * 100) / 100,
    source,
    playLike: play.label,
  };
}

// What one shot teaches about a junior: its golf-ball speed as a share of the tour
// reference for the club, or null for a shot that teaches nothing (a putt, a duff).
function learnRatio(golfSpeedMph, clubKey, golfer) {
  if (!finite(golfSpeedMph) || !TOUR[clubKey]) return null;
  const ratio = golfSpeedMph / TOUR[clubKey].speed;
  const ratios = golfer?.learned?.ratios || [];
  const typical = ratios.length >= LEARN_MIN ? median(ratios) : null;
  if (ratio < 0.1 || ratio > 1.3) return null;
  if (typical && ratio < typical * 0.55) return null;   // a mishit: as lib/bag.js MISHIT_RATIO
  return ratio;
}

module.exports = { golfEquivalent, adultEquivalent, boostFor, learnRatio, TOUR_REFERENCE: TOUR, PLAY_LIKE, AGE_DRIVER_MPH };
