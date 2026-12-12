'use strict';
// Golf ball flight + ground physics over real terrain.
// Coordinates: x = east (m), y = north (m), z = up (m, same datum as the
// course elevation grid). Launch data follows GSPro Open Connect conventions:
//   speed (mph), VLA deg (up), HLA deg (+ = right of aim), totalSpin rpm,
//   spinAxis deg (- = draw / curves left for RH).

const { treeContacts, shotSeed } = require('./tree-obstacles');

const MPH = 0.44704;           // mph -> m/s
const YD = 0.9144;             // yards -> m
const M = 0.04593;             // ball mass kg
const R = 0.02135;             // ball radius m
const AREA = Math.PI * R * R;
const RHO = 1.225;             // air density kg/m^3
const G = 9.81;
const ROLL_INERTIA = 5 / 7;    // rolling sphere: effective slope acceleration factor
const V_STOP = 0.05;           // m/s — candidate rest speed
const FT_M = 0.3048;
// The Stimpmeter rolls a ball off its ramp at ~1.83 m/s; on a green that reads S feet it
// stops S feet on: a rolling deceleration of v^2 / 2S. 10.5 ft is 0.523 m/s^2.
const STIMP_RAMP_MPS = 1.83;
const stimpDecel = (stimpFt) => (STIMP_RAMP_MPS * STIMP_RAMP_MPS) / (2 * stimpFt * FT_M);
// A putting surface is built to roll: a few per cent of slope, rarely more where a hole
// can be cut. The 1 m bare-earth ground under a green often isn't (a green's banks and
// the hillside it was cut into come with it: up to ~13 % on the Augusta par 3 greens),
// and on that every ball, a dead one too, rolls away down the green. The roll on a green
// feels at most this much slope: a ball still breaks and runs out downhill, and always
// comes to rest (5/7 g 5 % = 0.35 m/s^2 is less than the slowest green's rolling drag).
const GREEN_MAX_SLOPE = 0.05;
// The ball's bounce off a green: restitution falls with how hard it lands (the ball digs
// a pitch mark), e = 0.510 - 0.0375 v + 0.000903 v^2 to v = 20 m/s, 0.12 past it
// (Penner, "The run of a golf ball", Can. J. Phys. 80, 2002, v the landing's normal
// speed); the surface's own e is the soft-landing ceiling, so a chip pops up as before
// and a full iron's 15 m/s landing keeps ~half of it.
const greenBounceFactor = (vn) => {
  const e = vn >= 20 ? 0.12 : 0.510 - 0.0375 * vn + 0.000903 * vn * vn;
  return Math.min(1, e / 0.30);
};
// Spin-back. A ball zips back only off a fast, steep landing (it has to bite into the
// green): from nothing at a normal landing speed of ZIP_VN[0] (a chip lands at ~6 m/s,
// a 30 yd pitch at ~7) to the full zip at ZIP_VN[1] (a full wedge lands at ~14-16).
// Short of that, a spinning ball checks: it stops, or trickles on. And even a full
// wedge on a soft green comes back at most ZIP_MAX_MPS: ~3 yd on a flat 10.5 green.
const ZIP_VN = Object.freeze([9, 14]);
const ZIP_MAX_MPS = 1.7;
const CUP_RADIUS = 0.22;       // m — generous cup capture for sim play
const CUP_MAX_SPEED = 3.0;     // m/s — faster than this lips out

// Air phase: the same flight model as OpenFlight (src/openflight/ballistics.py),
// the launch monitor that feeds us shots, so the carry it shows is where the
// ball lands here. Same constants, coefficients, spin decay and RK4 at 500 Hz;
// test/flight-model.test.js pins the two together.
//
// Cd = CD_POLY[0] + CD_POLY[1]*Sp + CD_POLY[2]*Sp^2
// Cl = CL_POLY[0] + CL_POLY[1]*Sp + CL_POLY[2]*Sp^2, clamped at >= 0
//   Second-order polynomials in the spin parameter Sp = r*omega/v, the form
//   Ferguson, McNally & McPhee (2022, ISEA 14, doi:10.5703/1288284317493)
//   fitted to N=1040 shots (GCQuad launch conditions, FlightScope X3
//   carry/apex/offline, Pro V1, Sp 0.02-0.75). The coefficients are their
//   published values, not re-fitted. Lift peaks near Sp ~ 0.52 and turns over,
//   as in Bearman & Harvey (1976) and Lyu, Kensrud & Smith (2018). Beyond
//   Sp = SP_FIT_MAX both curves are held at their end value rather than
//   extrapolating a parabola into a region the fit never saw.
//   OpenFlight validated this against TrackMan captures (measured launch in,
//   simulated flight out): carry RMSE ~2-3 yd, apex RMSE ~1 yd.
const CD_POLY = [0.1304, 0.9287, -0.8259];
const CL_POLY = [0.0504, 1.2031, -1.1490];
const SP_FIT_MAX = 0.75;
// Exponential spin decay: omega(t) = omega0 * exp(-rate * t).
// ~4%/s per Kiratidis & Leinweber (2018).
const SPIN_DECAY_RATE = 0.04;  // 1/s

const smooth01 = (u) => { const x = Math.min(1, Math.max(0, u)); return x * x * (3 - 2 * x); };

function poly(c, sp) {
  return c[0] + c[1] * sp + c[2] * sp * sp;
}
function dragCoeff(S) {
  return poly(CD_POLY, Math.min(S, SP_FIT_MAX));
}
function liftCoeff(S) {
  if (S <= 0) return 0;
  return Math.max(0, poly(CL_POLY, Math.min(S, SP_FIT_MAX)));
}

// Air acceleration (drag + Magnus + gravity) at ball velocity (vx, vy, vz),
// relative to the wind, with spin rate omega (rad/s) about the launch-fixed
// unit axis. kq = 0.5 * air density * AREA (the shot's air). Writes into `out`
// to keep the RK4 loop allocation-free.
function airAccel(vx, vy, vz, wind, omega, axis, kq, out) {
  const rvx = vx - wind.x, rvy = vy - wind.y, rvz = vz - wind.z;
  const v = Math.hypot(rvx, rvy, rvz) || 1e-6;
  const S = omega * R / v;
  const q = kq * v * v;
  const cd = dragCoeff(S), cl = liftCoeff(S);

  out.x = -q * cd * (rvx / v) / M;
  out.y = -q * cd * (rvy / v) / M;
  out.z = -q * cd * (rvz / v) / M - G;

  const mx = axis.y * rvz - axis.z * rvy;
  const my = axis.z * rvx - axis.x * rvz;
  const mz = axis.x * rvy - axis.y * rvx;
  const mlen = Math.hypot(mx, my, mz);
  if (mlen > 1e-9) {
    out.x += q * cl * (mx / mlen) / M;
    out.y += q * cl * (my / mlen) / M;
    out.z += q * cl * (mz / mlen) / M;
  }
  return out;
}

const SURFACES = {
  green:   { e: 0.30, keep: 0.35, roll: stimpDecel(10.5), spinBite: 1.0 },
  tee:     { e: 0.40, keep: 0.55, roll: 2.0,  spinBite: 0.5 },
  fairway: { e: 0.40, keep: 0.55, roll: 2.0,  spinBite: 0.6 },
  rough:   { e: 0.28, keep: 0.30, roll: 4.5,  spinBite: 0.2 },
  bunker:  { e: 0.10, keep: 0.12, roll: 9.0,  spinBite: 0.0 },
  water:   { e: 0,    keep: 0,    roll: 99,   spinBite: 0 },
  ob:      { e: 0.28, keep: 0.30, roll: 4.5,  spinBite: 0.2 },
};

const FLAT = { flat: true, h: () => 0, grad: () => ({ dx: 0, dy: 0 }) };

// Ground conditions (lib/conditions.js): firmness 0 (soft) .. 0.5 (normal) .. 1 (firm,
// links) and the green's Stimpmeter reading. 0.5 and 10.5 are the SURFACES table
// exactly, so a shot in standard conditions is the same shot to the last bit.
//   firmness: k = 2 * firmness - 1 in [-1, 1], scaling every surface but water by
//   (1 + c * k) with c from FIRM when firmer than normal, from SOFT when softer:
//     e        restitution: firm ground kicks the ball up, soft ground plugs it;
//     keep     tangential speed kept at a bounce: firm ground lets the ball release;
//     bite     spin bite (soft ground grabs a spinning ball, firm ground lets it skid);
//     roll     rolling resistance off the green (the green's is the Stimpmeter's);
//     zip      a high-spin ball zipping back on a green: -8 % of its speed when normal,
//              -20 % on a soft green, a dead check (+2 %) on a firm one (full zip: a
//              fast, steep landing only, ZIP_VN; never more than ZIP_MAX_MPS back).
//   Soft costs more than firm gains, as on a real course. A standard driver
//   (CLUB_FULL.DR) on a flat fairway rolls 21.5 yd at 0.5, 28.4 yd (+32 %) at 1 and
//   12.8 yd (-41 %) at 0; a 7-iron +39 % / -46 %; a pitching wedge +45 % / -49 %.
//   Stimpmeter: a ball rolled off the stimp ramp at ~1.83 m/s goes S feet on a flat
//   green, so the green's rolling deceleration is v^2 / 2S: proportional to 1/S. 0.523
//   m/s^2 is a 10.5 green; a 13 rolls putts 24 % farther, a 9 14 % shorter.
const FIRMNESS_STD = 0.5;
const STIMP_STD = 10.5;
const ZIP_STD = -0.08;
const FIRM = Object.freeze({ e: 0.15, keep: 0.08, bite: 0.15, roll: 0.22, zip: 0.10 });
const SOFT = Object.freeze({ e: 0.30, keep: 0.10, bite: 0.20, roll: 0.30, zip: 0.12 });
const GROUND_STD = Object.freeze({ s: SURFACES, zip: ZIP_STD });
const groundCache = new Map();

function groundModel(firmness, greenStimp) {
  const f = Number.isFinite(firmness) ? Math.min(1, Math.max(0, firmness)) : FIRMNESS_STD;
  const st = Number.isFinite(greenStimp) && greenStimp > 0 ? greenStimp : STIMP_STD;
  if (f === FIRMNESS_STD && st === STIMP_STD) return GROUND_STD;
  const key = `${f}|${st}`;
  let ground = groundCache.get(key);
  if (ground) return ground;
  const k = 2 * f - 1;
  const c = k > 0 ? FIRM : SOFT;
  const s = {};
  for (const [name, sp] of Object.entries(SURFACES)) {
    s[name] = name === 'water' ? sp : Object.freeze({
      e: sp.e * (1 + c.e * k),
      keep: sp.keep * (1 + c.keep * k),
      roll: name === 'green' ? sp.roll * (STIMP_STD / st) : sp.roll * (1 - c.roll * k),
      spinBite: sp.spinBite * (1 - c.bite * k),
    });
  }
  ground = Object.freeze({ s: Object.freeze(s), zip: ZIP_STD + c.zip * k });
  if (groundCache.size >= 64) groundCache.clear();
  groundCache.set(key, ground);
  return ground;
}

// A shot's gust: a fraction in [0, 1) hashed from the shot's own seed (lowbias32 over
// shotSeed), so the same swing always meets the same gust and tests stay deterministic.
const GUST_SALT = 0x9e3779b9;
function gustFraction(seed) {
  let h = (seed ^ GUST_SALT) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15; h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Simulate one shot.
 * @param {object} launch {speedMph, vla, hla, totalSpin, spinAxis}
 * @param {object} start  {x, y} starting position (z from terrain)
 * @param {number} aimDeg compass heading of aim line, deg clockwise from north
 * @param {function} surfaceAt (x, y) => 'green'|'fairway'|...
 * @param {object} opts {terrain, pin: {x,y}, putt,
 *   wind: {speedMps, fromDeg (compass, where it blows FROM), gustMps}: gustMps > 0 adds
 *     a gust in [-gustMps, +gustMps] to the wind speed, seeded by the shot,
 *   airDensity: kg/m^3 (default 1.225) — scales drag and lift,
 *   firmness: 0 soft .. 0.5 normal .. 1 firm, greenStimp: green speed (feet, 10.5),
 *   carryOnly: stop at the first landing (end = where it lands),
 *   speedFactor: ball speed multiplier for any stroke but a putt (lib/carry-boost.js),
 *   trees: the course's tree obstacles (lib/tree-obstacles.js), or null for none}
 */
function simulateShot(launch, start, aimDeg, surfaceAt, opts = {}) {
  const terrain = opts.terrain || FLAT;
  const rho = Number.isFinite(opts.airDensity) && opts.airDensity > 0 ? opts.airDensity : RHO;
  const kq = 0.5 * rho * AREA;
  const turf = groundModel(opts.firmness, opts.greenStimp);
  const surfaces = turf.s;
  const headRad = (aimDeg + launch.hla) * Math.PI / 180;
  const dir = { x: Math.sin(headRad), y: Math.cos(headRad) };
  const aimRad = aimDeg * Math.PI / 180;
  const aimDir = { x: Math.sin(aimRad), y: Math.cos(aimRad) };

  const startSurface = surfaceAt(start.x, start.y);
  const isPutt = opts.putt || (startSurface === 'green' && launch.vla < 2 && launch.speedMph < 40);
  // the carry boost (lib/carry-boost.js) speeds up every stroke but a putt
  const speedFactor = !isPutt && Number.isFinite(opts.speedFactor) && opts.speedFactor > 0 ? opts.speedFactor : 1;
  const v0 = launch.speedMph * MPH * speedFactor;

  const events = [];
  const points = [];
  const startZ = terrain.h(start.x, start.y);
  let t = 0;
  let pos = { x: start.x, y: start.y, z: startZ };
  let vel, omega, omegaAxis;

  if (isPutt) {
    vel = { x: dir.x * v0, y: dir.y * v0, z: 0 };
    omega = 0;
    omegaAxis = { x: 0, y: 0, z: 0 };
  } else {
    const vlaRad = launch.vla * Math.PI / 180;
    vel = {
      x: dir.x * v0 * Math.cos(vlaRad),
      y: dir.y * v0 * Math.cos(vlaRad),
      z: v0 * Math.sin(vlaRad),
    };
    omega = (launch.totalSpin || 0) * 2 * Math.PI / 60;
    // Pure backspin axis points RIGHT of travel; tilt by -spinAxis around the
    // travel direction so negative spinAxis (draw) curves the ball left.
    const right = { x: dir.y, y: -dir.x, z: 0 };
    const a = -(launch.spinAxis || 0) * Math.PI / 180;
    omegaAxis = {
      x: right.x * Math.cos(a),
      y: right.y * Math.cos(a),
      z: Math.sin(a),
    };
  }

  const wind = { x: 0, y: 0, z: 0 };
  let windMps = 0, gustMps = 0;
  if (opts.wind) {
    windMps = opts.wind.speedMps > 0 ? opts.wind.speedMps : 0;
    if (opts.wind.gustMps > 0) {
      gustMps = (2 * gustFraction(shotSeed(launch, start, aimDeg)) - 1) * opts.wind.gustMps;
      windMps = Math.max(0, windMps + gustMps);
    }
  }
  if (windMps > 0) {
    const wr = (opts.wind.fromDeg + 180) * Math.PI / 180;
    wind.x = Math.sin(wr) * windMps;
    wind.y = Math.cos(wr) * windMps;
  }

  // Trees: trunks and crowns along the way. Branch hits are random, seeded by the
  // shot, so the same shot always plays out the same way.
  const trees = opts.trees ? treeContacts(opts.trees, terrain, shotSeed(launch, start, aimDeg)) : null;

  const dt = 0.002;
  const k1 = { x: 0, y: 0, z: 0 }, k2 = { x: 0, y: 0, z: 0 };
  const k3 = { x: 0, y: 0, z: 0 }, k4 = { x: 0, y: 0, z: 0 };
  let carryPos = null;
  let carryZ = startZ;
  let apex = 0;
  let flightTime = 0;
  let bounces = 0;
  let phase = isPutt ? 'roll' : 'air';
  let sampleAcc = 0;
  let lowSpeedT = 0;
  let holed = false;
  let zipped = false;   // a ball spins back once, off the landing that bit

  points.push({ t, x: pos.x, y: pos.y, z: pos.z });

  sim:
  while (t < 60) {
    t += dt;

    if (phase === 'air') {
      // Classic RK4 on (pos, vel). Acceleration depends only on velocity
      // (uniform wind, launch-fixed spin axis), and omega is held over the step
      // then decayed, exactly as OpenFlight does.
      const vx = vel.x, vy = vel.y, vz = vel.z, h = dt / 2;
      const px = pos.x, py = pos.y, pz = pos.z;   // step start, for tree sweeps
      airAccel(vx, vy, vz, wind, omega, omegaAxis, kq, k1);
      airAccel(vx + h * k1.x, vy + h * k1.y, vz + h * k1.z, wind, omega, omegaAxis, kq, k2);
      airAccel(vx + h * k2.x, vy + h * k2.y, vz + h * k2.z, wind, omega, omegaAxis, kq, k3);
      airAccel(vx + dt * k3.x, vy + dt * k3.y, vz + dt * k3.z, wind, omega, omegaAxis, kq, k4);
      // position: dt/6 * (v + 2(v + h*k1) + 2(v + h*k2) + (v + dt*k3))
      pos.x += dt * (vx + dt * (k1.x + k2.x + k3.x) / 6);
      pos.y += dt * (vy + dt * (k1.y + k2.y + k3.y) / 6);
      pos.z += dt * (vz + dt * (k1.z + k2.z + k3.z) / 6);
      vel.x += dt * (k1.x + 2 * k2.x + 2 * k3.x + k4.x) / 6;
      vel.y += dt * (k1.y + 2 * k2.y + 2 * k3.y + k4.y) / 6;
      vel.z += dt * (k1.z + 2 * k2.z + 2 * k3.z + k4.z) / 6;
      omega *= Math.exp(-SPIN_DECAY_RATE * dt);
      if (trees) {
        const hit = trees.air(px, py, pz, pos, vel);
        if (hit) {
          omega *= hit.spin;
          events.push({ type: 'tree', t, x: pos.x, y: pos.y, z: pos.z, part: hit.part });
          points.push({ t, x: pos.x, y: pos.y, z: pos.z });   // keep the deflection crisp
          sampleAcc = 0;
        }
      }
      if (pos.z - startZ > apex) apex = pos.z - startZ;

      const ground = terrain.h(pos.x, pos.y);
      if (pos.z <= ground) {
        pos.z = ground;
        const g = terrain.grad(pos.x, pos.y);
        const nl = Math.hypot(g.dx, g.dy, 1);
        const n = { x: -g.dx / nl, y: -g.dy / nl, z: 1 / nl };
        const vDotN = vel.x * n.x + vel.y * n.y + vel.z * n.z;
        if (vDotN >= 0) { pos.z = ground + 0.001; continue; } // skimming away

        const surf = surfaceAt(pos.x, pos.y);
        if (!carryPos) { carryPos = { x: pos.x, y: pos.y }; carryZ = pos.z; flightTime = t; }
        // the replay meets the ground at every contact (between 50 Hz samples it would
        // turn round in the air above it: up to ~10 cm at a drive's first bounce)
        points.push({ t, x: pos.x, y: pos.y, z: pos.z });
        sampleAcc = 0;
        if (surf === 'water') { events.push({ type: 'water', x: pos.x, y: pos.y }); break; }
        const sp = surfaces[surf] || surfaces.rough;
        bounces++;
        events.push({ type: 'bounce', x: pos.x, y: pos.y, surface: surf });
        if (opts.carryOnly) break;

        // split velocity into normal + tangential parts
        const vn = { x: n.x * vDotN, y: n.y * vDotN, z: n.z * vDotN };
        const vt = { x: vel.x - vn.x, y: vel.y - vn.y, z: vel.z - vn.z };
        const bite = sp.spinBite * Math.min(1, omega / 900);
        let keep = sp.keep * (1 - 0.8 * bite);
        let e = sp.e;
        if (surf === 'green') {
          e *= greenBounceFactor(-vDotN);
          if (!zipped && bite > 0.55) {
            // zip back: as much as the landing's pace allows (a chip checks), capped
            const k = smooth01((-vDotN - ZIP_VN[0]) / (ZIP_VN[1] - ZIP_VN[0]));
            if (k > 0) {
              zipped = true;
              keep += (turf.zip - keep) * k;
              const vtLen = Math.hypot(vt.x, vt.y, vt.z);
              if (keep < 0 && -keep * vtLen > ZIP_MAX_MPS) keep = -ZIP_MAX_MPS / vtLen;
            }
          }
        }
        const reboundV = -vDotN * e;
        omega *= 0.55;

        // a ball that zips back has bitten into the green: it comes back along the ground
        if (reboundV < 0.7 || bounces >= 6 || keep < 0) {
          vel = { x: vt.x * keep, y: vt.y * keep, z: 0 };
          phase = 'roll';
        } else {
          vel = {
            x: vt.x * keep + n.x * reboundV,
            y: vt.y * keep + n.y * reboundV,
            z: vt.z * keep + n.z * reboundV,
          };
        }
      }
    } else { // roll — 2D velocity glued to the terrain surface
      const v = Math.hypot(vel.x, vel.y);
      const surf = surfaceAt(pos.x, pos.y);
      if (surf === 'water') { events.push({ type: 'water', x: pos.x, y: pos.y }); break; }
      const sp = surfaces[surf] || surfaces.rough;
      const g = terrain.grad(pos.x, pos.y);
      // clamp slope to 45 deg, and a green's to what a putting surface is built to
      const maxSlope = surf === 'green' ? GREEN_MAX_SLOPE : 1;
      const rawMag = Math.hypot(g.dx, g.dy);
      const gmag = Math.min(rawMag, maxSlope);
      const gx = rawMag > maxSlope ? g.dx * maxSlope / rawMag : g.dx;
      const gy = rawMag > maxSlope ? g.dy * maxSlope / rawMag : g.dy;

      if (v < V_STOP) {
        lowSpeedT += dt;
        // static friction holds, or the ball has dithered long enough
        if (ROLL_INERTIA * G * gmag <= sp.roll || lowSpeedT > 0.5) break;
      } else {
        lowSpeedT = 0;
      }

      let ax = -ROLL_INERTIA * G * gx;
      let ay = -ROLL_INERTIA * G * gy;
      if (v > 1e-6) {
        ax -= sp.roll * vel.x / v;
        ay -= sp.roll * vel.y / v;
      }
      vel.x += ax * dt; vel.y += ay * dt;
      // friction can't reverse direction within a step
      if ((vel.x * (vel.x - ax * dt) + vel.y * (vel.y - ay * dt)) < 0 && gmag < 0.02) {
        vel.x = 0; vel.y = 0;
      }
      const rx = pos.x, ry = pos.y;
      pos.x += vel.x * dt; pos.y += vel.y * dt;
      const hit = trees && trees.roll(rx, ry, pos, vel);   // off a trunk, into a fir's skirt
      pos.z = terrain.h(pos.x, pos.y);
      if (hit) {
        events.push({ type: 'tree', t, x: pos.x, y: pos.y, z: pos.z, part: hit.part });
        points.push({ t, x: pos.x, y: pos.y, z: pos.z });
        sampleAcc = 0;
      }

      // cup capture
      if (opts.pin) {
        const dp = Math.hypot(opts.pin.x - pos.x, opts.pin.y - pos.y);
        if (dp < CUP_RADIUS && Math.hypot(vel.x, vel.y) < CUP_MAX_SPEED) {
          holed = true;
          events.push({ type: 'holed', x: pos.x, y: pos.y });
          pos.x = opts.pin.x; pos.y = opts.pin.y;
          break;
        }
      }
    }

    sampleAcc += dt;
    if (sampleAcc >= 0.02) {
      sampleAcc = 0;
      points.push({ t, x: pos.x, y: pos.y, z: pos.z });
    }
  }
  points.push({ t, x: pos.x, y: pos.y, z: pos.z });

  if (!carryPos) { carryPos = { x: pos.x, y: pos.y }; carryZ = pos.z; flightTime = t; }

  const dx = pos.x - start.x, dy = pos.y - start.y;
  const cdx = carryPos.x - start.x, cdy = carryPos.y - start.y;
  const offline = dx * -aimDir.y + dy * aimDir.x;   // + = left, flipped below

  return {
    points,
    carryYd: Math.hypot(cdx, cdy) / YD,
    totalYd: Math.hypot(dx, dy) / YD,
    offlineYd: -offline / YD,                       // + = right of aim line
    apexFt: apex * 3.28084,
    flightTime,
    end: { x: pos.x, y: pos.y },
    endZ: pos.z,
    endSurface: surfaceAt(pos.x, pos.y),
    events,
    isPutt,
    holed,
    startZ,
    land: { x: carryPos.x, y: carryPos.y, z: carryZ }, // first ground contact (putts: the end)
    windMps,                                        // the wind this ball flew in, gust included
    gustMps,                                        // its gust: + stronger, - weaker than steady
  };
}

module.exports = { simulateShot, groundModel, stimpDecel, SURFACES, MPH, YD, RHO, STIMP_STD, FIRMNESS_STD, GREEN_MAX_SLOPE, ZIP_MAX_MPS };
