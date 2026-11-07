'use strict';
// Courses that ship with the game: drawn here, not mapped from OpenStreetMap, so they
// need no download. Identity "builtin:<slug>" (lib/course-identity.js); lib/course.js
// loadCourse hands these out instead of fetching anything.
//
// Dino Valley, the kids course: nine short holes (par 34, 2,860 yd) round a volcano,
// a castle hill, a lagoon, a pirate cove and a rainbow pond, with a landmark by every
// hole (course.theme, drawn by public/render/kids-theme.js) and power-ups to pick up
// on the way in Kids mode (lib/powerups.js). The holes are adult
// length on purpose: with junior distance scaling (lib/junior.js) a child's shots
// play like an adult's, so the course plays like a real one.
//
// Everything is generated from the hole plans below with a fixed seed: the same
// course to the centimetre every time (test/builtin-courses.test.js pins its shape).

const YD = 0.9144;
const CACHE_VERSION = 4;   // lib/course.js CACHE_VERSION: the shape every course has

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r2 = (v) => Math.round(v * 100) / 100;
const pt = (x, y) => [r2(x), r2(y)];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const smooth = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

function lineLength(line) {
  let L = 0;
  for (let i = 1; i < line.length; i++) L += dist(line[i - 1], line[i]);
  return L;
}

// The point d metres along a polyline and the unit direction there.
function along(line, d) {
  let left = d;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], L = dist(a, b);
    if (left <= L || i === line.length - 1) {
      const t = Math.min(1, Math.max(0, left / L));
      return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, dx: (b[0] - a[0]) / L, dy: (b[1] - a[1]) / L };
    }
    left -= L;
  }
  const a = line[0];
  return { x: a[0], y: a[1], dx: 0, dy: 1 };
}

// Distance from (x, y) to a polyline, and how far along it the nearest point is.
function toLine(line, x, y) {
  let best = Infinity, at = 0, acc = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i];
    const vx = b[0] - a[0], vy = b[1] - a[1], L2 = vx * vx + vy * vy, L = Math.sqrt(L2);
    const t = Math.min(1, Math.max(0, ((x - a[0]) * vx + (y - a[1]) * vy) / L2));
    const d = Math.hypot(a[0] + vx * t - x, a[1] + vy * t - y);
    if (d < best) { best = d; at = acc + t * L; }
    acc += L;
  }
  return { d: best, at };
}

function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// A wobbly ellipse: rx, ry in metres, rot in radians, wobble as a fraction of the radius.
function blob(cx, cy, rx, ry, rot, rnd, { n = 28, wobble = 0.08 } = {}) {
  const ph1 = rnd() * 6.28, ph2 = rnd() * 6.28;
  const c = Math.cos(rot), s = Math.sin(rot);
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const k = 1 + wobble * (0.6 * Math.sin(3 * a + ph1) + 0.4 * Math.sin(5 * a + ph2));
    const ex = Math.cos(a) * rx * k, ey = Math.sin(a) * ry * k;
    out.push(pt(cx + ex * c - ey * s, cy + ex * s + ey * c));
  }
  return out;
}

// A fairway: a band along the hole line from d0 to d1 metres, `half` metres either side
// (a function of the distance along), with rounded ends.
function corridor(line, d0, d1, half, rnd) {
  const ph = rnd() * 6.28;
  const left = [], right = [];
  const steps = Math.max(6, Math.ceil((d1 - d0) / 10));
  for (let i = 0; i <= steps; i++) {
    const d = d0 + ((d1 - d0) * i) / steps;
    const p = along(line, d);
    const w = half(d) * (1 + 0.07 * Math.sin(d / 23 + ph) + 0.04 * Math.sin(d / 9 + 2 * ph));
    left.push(pt(p.x - p.dy * w, p.y + p.dx * w));
    right.push(pt(p.x + p.dy * w, p.y - p.dx * w));
  }
  // end cap (forward), from the left side round to the right side
  const endCap = [];
  {
    const p = along(line, d1), w = half(d1), base = Math.atan2(p.dy, p.dx);
    for (let k = 1; k < 8; k++) {
      const a = base + Math.PI / 2 - (k * Math.PI) / 8;
      endCap.push(pt(p.x + Math.cos(a) * w, p.y + Math.sin(a) * w));
    }
  }
  const startCap = [];
  {
    const p = along(line, d0), w = half(d0), base = Math.atan2(p.dy, p.dx);
    for (let k = 1; k < 8; k++) {
      const a = base - Math.PI / 2 - (k * Math.PI) / 8;
      startCap.push(pt(p.x + Math.cos(a) * w, p.y + Math.sin(a) * w));
    }
  }
  return [...left, ...endCap, ...right.reverse(), ...startCap];
}

// A tee box: a rounded rectangle centred on c, `len` long along (dx, dy), `wid` wide.
function teeBox(c, dx, dy, len, wid) {
  const hl = len / 2, hw = wid / 2;
  const corners = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]];
  return corners.map(([u, v]) => pt(c[0] + dx * u - dy * v, c[1] + dy * u + dx * v));
}

// ---------------------------------------------------------------------------
// Dino Valley. Lines are [tee, (dogleg,) pin] in metres (x east, y north).
// bunkers: [metres along the line (negative: from the pin), metres off the line
// (+ right), rx, ry]; water: ponds [cx, cy, rx, ry, rot deg]; carry: a gap in the
// fairway [from m, to m] where the lagoon crosses it.
const DINO_VALLEY_HOLES = [
  { name: 'Dino Tracks', par: 4, line: [[0, 0], [0, 274]], fairway: [48, 252], half: 19,
    bunkers: [[188, 25, 10, 6], [-6, -19, 7, 5]],
    landmark: { type: 'dino', x: 42, y: 150, rot: 200, scale: 1.25 } },
  { name: 'Volcano', par: 3, line: [[35, 310], [160, 330]], green: [16, 12],
    bunkers: [[-16, -10, 7, 4.5], [-4, 16, 5, 4]],
    landmark: { type: 'volcano', x: 205, y: 400, rot: 0, scale: 1 } },
  { name: 'Lagoon Leap', par: 4, line: [[230, 268], [235, -12]], fairway: [42, 262], half: 18,
    carry: [150, 205], water: [[233, 94, 34, 16, 4]],
    bunkers: [[232, 22, 9, 5], [-14, 16, 6, 5]],
    landmark: { type: 'flamingo', x: 276, y: 96, rot: 250, scale: 2 } },
  { name: 'Rocket Run', par: 5, line: [[272, -36], [455, -26], [560, 200]], fairway: [50, 412], half: 20,
    bunkers: [[176, -22, 10, 6], [312, 22, 9, 6], [-18, 14, 7, 5]],
    landmark: { type: 'rocket', x: 498, y: -62, rot: 0, scale: 1.7 } },
  { name: 'Castle Hill', par: 3, line: [[585, 235], [615, 380]], green: [17, 13],
    bunkers: [[-15, -15, 6, 4.5], [-10, 17, 6, 4.5]],
    landmark: { type: 'castle', x: 646, y: 448, rot: 200, scale: 1 } },
  { name: 'Pirate Cove', par: 4, line: [[560, 420], [470, 560], [320, 590]], fairway: [44, 300], half: 18,
    water: [[436, 474, 40, 24, 30]],
    bunkers: [[205, 22, 9, 5], [-15, -16, 6, 5]],
    landmark: { type: 'ship', x: 438, y: 474, rot: 120, scale: 1 } },
  { name: 'Rainbow Bridge', par: 3, line: [[300, 556], [225, 470]], green: [15, 12],
    water: [[263, 514, 24, 15, -48]],
    bunkers: [[-12, 15, 6, 4]],
    landmark: { type: 'rainbow', x: 196, y: 440, rot: 40, scale: 1 } },
  { name: 'Windmill', par: 4, line: [[196, 522], [110, 602], [45, 700]], fairway: [40, 222], half: 17,
    bunkers: [[120, -21, 9, 5], [-13, 15, 6, 4]],
    landmark: { type: 'windmill', x: 150, y: 640, rot: 225, scale: 1.5 } },
  { name: 'Treasure Cove', par: 4, line: [[-10, 735], [-40, 400]], fairway: [45, 318], half: 19,
    bunkers: [[210, -24, 10, 6], [-8, 19, 7, 5]],
    landmark: { type: 'treasure', x: -78, y: 392, rot: 70, scale: 2 } },
];

// Terrain features beyond the gentle roll: the volcano, the castle's hill.
const MOUNDS = [
  { x: 205, y: 400, r: 70, h: 26, crater: 10 },   // the volcano behind the 2nd green
  { x: 646, y: 448, r: 85, h: 10 },               // castle hill behind the 5th
];

function buildDinoValley() {
  const rnd = mulberry32(20261107);
  const surfaces = [];
  const holes = [];
  const greens = [];   // { c, rx, ry, rot, slope: [sx, sy] }
  const tees = [];     // { c, dx, dy }
  const ponds = [];    // polygons
  const corridors = []; // { line, half, par3 }

  DINO_VALLEY_HOLES.forEach((plan, i) => {
    const line = plan.line;
    const tee = line[0], pin = line[line.length - 1];
    const L = lineLength(line);
    const d0 = along(line, 0), dEnd = along(line, L);
    // tee box (a forward tee too on the longer holes, so it never looks bare)
    tees.push({ c: tee, dx: d0.dx, dy: d0.dy });
    surfaces.push({ kind: 'tee', poly: teeBox(tee, d0.dx, d0.dy, 14, 9) });
    // green: an oval square to the approach
    const [grx, gry] = plan.green || [15, 12.5];
    const rot = Math.atan2(dEnd.dy, dEnd.dx);
    const gpoly = blob(pin[0], pin[1], grx, gry, rot, rnd, { n: 32, wobble: 0.07 });
    surfaces.push({ kind: 'green', poly: gpoly });
    greens.push({ c: pin, rx: grx, ry: gry, rot, slope: [(rnd() - 0.5) * 0.03, -0.012 - rnd() * 0.012] });
    // fairway, with a gap where water crosses it
    if (plan.fairway) {
      const [f0, f1] = plan.fairway;
      const half = (d) => plan.half * (0.82 + 0.18 * smooth(f0, f0 + 60, d)) * (1 - 0.15 * smooth(f1 - 50, f1, d));
      const pieces = plan.carry ? [[f0, plan.carry[0]], [plan.carry[1], f1]] : [[f0, f1]];
      for (const [a, b] of pieces) surfaces.push({ kind: 'fairway', poly: corridor(line, a, b, half, rnd) });
      // a collar of fairway up to the green so the approach runs on
      const apron = corridor(line, Math.max(f1 - 6, L - 22), L - 6, () => Math.min(grx, gry) * 0.8, rnd);
      surfaces.push({ kind: 'fairway', poly: apron });
      corridors.push({ line, half: plan.half, par3: false });
    } else {
      corridors.push({ line, half: 14, par3: true });
    }
    for (const [at, off, rx, ry] of plan.bunkers || []) {
      const d = at < 0 ? L + at : at;
      const p = along(line, Math.min(L, Math.max(0, d)));
      const cx = p.x + p.dy * off, cy = p.y - p.dx * off;
      surfaces.push({ kind: 'bunker', poly: blob(cx, cy, rx, ry, Math.atan2(p.dy, p.dx) + (rnd() - 0.5) * 0.6, rnd, { n: 22, wobble: 0.14 }) });
    }
    for (const [cx, cy, rx, ry, deg] of plan.water || []) {
      const poly = blob(cx, cy, rx, ry, (deg * Math.PI) / 180, rnd, { n: 36, wobble: 0.1 });
      surfaces.push({ kind: 'water', poly, name: i === 5 ? 'Pirate Cove' : i === 6 ? 'Rainbow Pond' : 'The Lagoon' });
      ponds.push(poly);
    }
    holes.push({
      ref: i + 1,
      par: plan.par,
      name: plan.name,
      tee: pt(tee[0], tee[1]),
      pin: pt(pin[0], pin[1]),
      line: line.map(([x, y]) => pt(x, y)),
      lengthYd: Math.round(L / YD),
    });
  });

  // course outline: the hull of everything, 70 m out
  const allPts = [];
  for (const s of surfaces) for (const p of s.poly) allPts.push(p);
  for (const h of DINO_VALLEY_HOLES) allPts.push([h.landmark.x, h.landmark.y]);
  for (const m of MOUNDS) allPts.push([m.x, m.y]);
  const boundary = grownHull(allPts, 70);

  const terrain = makeHeights({ greens, tees, ponds, corridors, boundary });
  const trees = placeTrees({ boundary, surfaces, corridors, greens, tees, ponds, rnd });

  const landmarks = DINO_VALLEY_HOLES.map((h, i) => ({ ...h.landmark, hole: i + 1 }));
  return {
    version: CACHE_VERSION,
    name: 'Dino Valley (Kids Course)',
    source: { courseId: 'builtin:dino-valley', kind: 'builtin', slug: 'dino-valley' },
    origin: null,
    kids: true,
    surfaces,
    boundary,
    holes,
    trees,
    woods: [],
    buildings: [],
    elevation: terrain,
    theme: {
      kind: 'kids',
      landmarks,
      // balloons behind the first tee and the last green (never over the shot)
      balloons: [...balloonsAt(holes[0].tee, holes[0].line[1], rnd), ...balloonsAt(holes[8].pin, holes[8].line[0], rnd, -1)],
    },
  };
}

// Convex hull (monotone chain), every vertex pushed `grow` metres out.
function grownHull(points, grow) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  // grow: round each corner with a few points
  const out = [];
  for (let i = 0; i < hull.length; i++) {
    const prev = hull[(i - 1 + hull.length) % hull.length], cur = hull[i], next = hull[(i + 1) % hull.length];
    const a0 = Math.atan2(cur[1] - prev[1], cur[0] - prev[0]) - Math.PI / 2;
    let a1 = Math.atan2(next[1] - cur[1], next[0] - cur[0]) - Math.PI / 2;
    while (a1 < a0) a1 += Math.PI * 2;   // CCW hull: the outward normal turns left round a corner
    for (let k = 0; k <= 3; k++) {
      const a = a0 + ((a1 - a0) * k) / 3;
      out.push(pt(cur[0] + Math.cos(a) * grow, cur[1] + Math.sin(a) * grow));
    }
  }
  return out;
}

// The ground: a gentle roll, calmer down the holes, the volcano and the castle hill,
// tees flat, greens tilted gently back to front, ponds flat-bottomed below their banks.
function makeHeights({ greens, tees, ponds, corridors, boundary }) {
  const cellM = 2;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of boundary) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  minX = Math.floor((minX - 160) / cellM) * cellM; minY = Math.floor((minY - 160) / cellM) * cellM;
  maxX = Math.ceil((maxX + 160) / cellM) * cellM; maxY = Math.ceil((maxY + 160) / cellM) * cellM;
  const nx = Math.round((maxX - minX) / cellM) + 1, ny = Math.round((maxY - minY) / cellM) + 1;

  const roll = (x, y) => 3.2 * Math.sin(x / 118 + 0.7) + 2.6 * Math.cos(y / 93 - 0.3) + 1.4 * Math.sin((x - y) / 61);
  const bumps = (x, y) => 0.7 * Math.sin(x / 21) * Math.cos(y / 27) + 0.35 * Math.sin((x + 2 * y) / 13);
  const mound = (x, y) => {
    let h = 0;
    for (const m of MOUNDS) {
      const r = Math.hypot(x - m.x, y - m.y);
      if (r < m.r) {
        h += m.h * Math.pow(1 - r / m.r, 1.5);
        if (m.crater && r < m.crater) h -= (m.crater - r) * 1.3;
      }
    }
    return h;
  };
  // how much of a hole's corridor a point is in (1 in the middle of play, 0 well off it)
  const inPlay = (x, y) => {
    let w = 0;
    for (const c of corridors) {
      const { d } = toLine(c.line, x, y);
      w = Math.max(w, 1 - smooth(c.half * 0.8, c.half * 2.2, d));
    }
    return w;
  };
  const base = (x, y) => {
    const w = inPlay(x, y);
    return roll(x, y) + bumps(x, y) * (1 - 0.75 * w) + mound(x, y);
  };

  const heights = new Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    const y = minY + j * cellM;
    for (let i = 0; i < nx; i++) {
      const x = minX + i * cellM;
      let h = base(x, y);
      // tees: flat at their centre height, feathered 6 m
      for (const t of tees) {
        const d = Math.hypot(x - t.c[0], y - t.c[1]);
        if (d < 16) { const hc = base(t.c[0], t.c[1]) + 0.3; h = h + (hc - h) * (1 - smooth(9, 16, d)); }
      }
      // greens: a plane through the centre with a gentle tilt, feathered out to 1.7x
      for (const g of greens) {
        const dx = x - g.c[0], dy = y - g.c[1];
        const c = Math.cos(-g.rot), s = Math.sin(-g.rot);
        const u = (dx * c - dy * s) / g.rx, v = (dx * s + dy * c) / g.ry;
        const e = Math.hypot(u, v);
        if (e < 1.8) {
          const hc = base(g.c[0], g.c[1]) + 0.4;
          const plane = hc + g.slope[0] * dx + g.slope[1] * dy;
          h = h + (plane - h) * (1 - smooth(1.05, 1.8, e));
        }
      }
      heights[j * nx + i] = h;
    }
  }
  // ponds: flat water at 0.5 m under the lowest bank, banks sloping in over 5 m
  for (const poly of ponds) {
    let lo = Infinity, bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const [x, y] of poly) {
      lo = Math.min(lo, sample(x, y));
      bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y);
    }
    const level = lo - 0.5;
    const i0 = Math.max(0, Math.floor((bx0 - 8 - minX) / cellM)), i1 = Math.min(nx - 1, Math.ceil((bx1 + 8 - minX) / cellM));
    const j0 = Math.max(0, Math.floor((by0 - 8 - minY) / cellM)), j1 = Math.min(ny - 1, Math.ceil((by1 + 8 - minY) / cellM));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = minX + i * cellM, y = minY + j * cellM, k = j * nx + i;
        if (pointInPoly(x, y, poly)) heights[k] = Math.min(heights[k], level - 0.8);
        else {
          const d = edgeDist(poly, x, y);
          if (d < 6) heights[k] = Math.min(heights[k], level + 0.15 + (heights[k] - level) * smooth(0, 6, d));
        }
      }
    }
  }
  function sample(x, y) {
    const i = Math.min(nx - 1, Math.max(0, Math.round((x - minX) / cellM)));
    const j = Math.min(ny - 1, Math.max(0, Math.round((y - minY) / cellM)));
    return heights[j * nx + i];
  }
  // datum: the lowest ground at 0 (heights are metres above it)
  let lo = Infinity;
  for (const h of heights) lo = Math.min(lo, h);
  for (let k = 0; k < heights.length; k++) heights[k] = r2(heights[k] - lo + 2);
  return { minX, minY, cellM, nx, ny, heights, baseM: 0, patches: [] };
}

function edgeDist(poly, x, y) {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j], b = poly[i];
    const vx = b[0] - a[0], vy = b[1] - a[1], L2 = vx * vx + vy * vy || 1;
    const t = Math.min(1, Math.max(0, ((x - a[0]) * vx + (y - a[1]) * vy) / L2));
    best = Math.min(best, Math.hypot(a[0] + vx * t - x, a[1] + vy * t - y));
  }
  return best;
}

// Trees between the holes, in clumps with clearings; never in play, on the volcano or
// round a landmark.
function placeTrees({ boundary, surfaces, corridors, greens, tees, ponds, rnd }) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of boundary) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  const landmarks = DINO_VALLEY_HOLES.map((h) => h.landmark);
  const clump = (x, y) => Math.sin(x / 37 + 1.3) * Math.cos(y / 43 - 0.4) + 0.6 * Math.sin((x + y) / 29);
  const trees = [];
  const step = 12;
  for (let y = minY; y <= maxY; y += step) {
    for (let x = minX; x <= maxX; x += step) {
      const tx = x + (rnd() - 0.5) * step * 0.9, ty = y + (rnd() - 0.5) * step * 0.9;
      if (!pointInPoly(tx, ty, boundary)) continue;
      if (clump(tx, ty) < -0.15 && rnd() > 0.12) continue;   // clearings
      let ok = true;
      for (const c of corridors) {
        const { d, at } = toLine(c.line, tx, ty);
        const L = lineLength(c.line);
        const clear = c.par3 ? 24 : c.half + 16 + (at < 30 ? 6 : 0);
        if (d < clear || (at >= L - 1 && Math.hypot(tx - c.line[c.line.length - 1][0], ty - c.line[c.line.length - 1][1]) < 40)) { ok = false; break; }
      }
      if (!ok) continue;
      if (greens.some((g) => Math.hypot(tx - g.c[0], ty - g.c[1]) < 38)) continue;
      if (tees.some((t) => Math.hypot(tx - t.c[0], ty - t.c[1]) < 22)) continue;
      if (ponds.some((p) => pointInPoly(tx, ty, p) || edgeDist(p, tx, ty) < 6)) continue;
      if (MOUNDS.some((m) => Math.hypot(tx - m.x, ty - m.y) < m.r * (m.crater ? 0.85 : 0.35))) continue;
      if (landmarks.some((l) => Math.hypot(tx - l.x, ty - l.y) < (l.type === 'ship' ? 10 : 24))) continue;
      if (surfaces.some((s) => s.kind !== 'water' && pointInPoly(tx, ty, s.poly))) continue;
      trees.push(pt(tx, ty));
    }
  }
  return trees;
}

// A bunch of balloons at `at`, on the far side from `toward` (behind a tee as the player
// faces the hole; behind a green as seen from its fairway: sign -1), 28-46 m off.
function balloonsAt(at, toward, rnd, sign = 1) {
  const colors = ['#ff4d6d', '#ffb703', '#3a86ff', '#8ac926', '#b5179e', '#ff7b00'];
  const dx = toward[0] - at[0], dy = toward[1] - at[1], L = Math.hypot(dx, dy) || 1;
  const bx = (sign > 0 ? -dx : dx) / L, by = (sign > 0 ? -dy : dy) / L;   // the "behind" direction
  const out = [];
  for (let k = 0; k < 10; k++) {
    const back = 28 + rnd() * 18, side = (rnd() - 0.5) * 50;
    out.push({ x: r2(at[0] + bx * back - by * side), y: r2(at[1] + by * back + bx * side), z: r2(7 + rnd() * 12), color: colors[k % colors.length] });
  }
  return out;
}

const BUILTIN = Object.freeze({
  'dino-valley': { name: 'Dino Valley (Kids Course)', place: 'Kids course · 9 holes', kids: true, build: buildDinoValley },
});
const cache = new Map();

// The course for a built-in slug (a fresh copy every time; the build is cached), or null.
function builtinCourse(slug) {
  const entry = BUILTIN[slug];
  if (!entry) return null;
  if (!cache.has(slug)) cache.set(slug, JSON.stringify(entry.build()));
  return JSON.parse(cache.get(slug));
}

// Cards for the course picker.
function builtinCards() {
  return Object.entries(BUILTIN).map(([slug, e]) => {
    const c = builtinCourse(slug);
    return {
      courseId: `builtin:${slug}`,
      builtin: slug,
      name: e.name,
      place: e.place,
      kids: !!e.kids,
      holes: c.holes.length,
      par: c.holes.reduce((a, h) => a + h.par, 0),
      yards: c.holes.reduce((a, h) => a + h.lengthYd, 0),
      sketch: c.holes.map((h) => ({ par: h.par, line: h.line })),
    };
  });
}

module.exports = { builtinCourse, builtinCards, BUILTIN_SLUGS: Object.freeze(Object.keys(BUILTIN)) };
