'use strict';
// The kids course that ships with the game (lib/builtin-courses.js): its identity, its
// shape, and that it loads through the same loader and activation as a mapped course.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { builtinCourse, builtinCards } = require('../lib/builtin-courses');
const { normalizeCourseSource, courseCacheStem, isBuiltinSource } = require('../lib/course-identity');
const { parsePackageKey, packageKeyFor } = require('../lib/course-key');
const { makeSurfaceLookup, loadCourse } = require('../lib/course');
const { Game } = require('../lib/game');

test('a built-in course has its own identity, apart from OpenStreetMap ids', () => {
  const s = normalizeCourseSource({ kind: 'builtin', slug: 'dino-valley' });
  assert.deepEqual(s, { courseId: 'builtin:dino-valley', kind: 'builtin', slug: 'dino-valley' });
  assert.deepEqual(normalizeCourseSource({ courseId: 'builtin:dino-valley' }), s);
  assert.equal(courseCacheStem(s), 'builtin-dino-valley');
  assert.deepEqual(parsePackageKey('builtin-dino-valley'), s);
  assert.equal(packageKeyFor(s), 'builtin-dino-valley');
  assert.ok(isBuiltinSource(s));
  assert.ok(!isBuiltinSource({ osmType: 'way', osmId: 5 }));
  // OSM sources are exactly as before (no new fields: fingerprints stay the same)
  assert.deepEqual(normalizeCourseSource({ osmType: 'way', osmId: 5 }), { courseId: 'osm:way:5', osmType: 'way', osmId: 5 });
  assert.throws(() => normalizeCourseSource({ kind: 'builtin', slug: 'Bad Slug!' }));
  assert.throws(() => normalizeCourseSource({ courseId: 'builtin:x', kind: 'builtin', slug: 'y' }));
  assert.throws(() => normalizeCourseSource({ courseId: 'somewhere:else' }));
});

test('Dino Valley: nine holes, par 34, every tee on a tee and every pin on its green', () => {
  const c = builtinCourse('dino-valley');
  assert.equal(c.holes.length, 9);
  assert.equal(c.holes.reduce((a, h) => a + h.par, 0), 34);
  assert.equal(c.kids, true);
  const at = makeSurfaceLookup(c);
  for (const h of c.holes) {
    assert.equal(at(h.tee[0], h.tee[1]), 'tee', `hole ${h.ref} tee`);
    assert.equal(at(h.pin[0], h.pin[1]), 'green', `hole ${h.ref} pin`);
    assert.ok(h.lengthYd > 100 && h.lengthYd < 500, `hole ${h.ref} ${h.lengthYd} yd`);
  }
  for (const t of c.trees) assert.equal(at(t[0], t[1]), 'rough', `tree at ${t} stands in play`);
  assert.equal(c.theme.landmarks.length, 9);
  assert.ok(c.elevation.heights.every(Number.isFinite));
  assert.equal(c.elevation.heights.length, c.elevation.nx * c.elevation.ny);
});

test('the course is the same every time, and each call hands out its own copy', () => {
  const a = builtinCourse('dino-valley'), b = builtinCourse('dino-valley');
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  a.holes[0].par = 9;
  assert.equal(builtinCourse('dino-valley').holes[0].par, 4);
  assert.equal(builtinCourse('nope'), null);
  const [card] = builtinCards();
  assert.equal(card.courseId, 'builtin:dino-valley');
  assert.equal(card.par, 34);
});

test('it loads through the course loader and plays in a round', async () => {
  const c = await loadCourse({ source: { kind: 'builtin', slug: 'dino-valley' } });
  assert.equal(c.source.courseId, 'builtin:dino-valley');
  await assert.rejects(loadCourse({ source: { kind: 'builtin', slug: 'no-such-course' } }), /No built-in course/);
  const g = new Game();
  g.setCourse(c);
  const r = g.handleShot({ Speed: 150, VLA: 12, HLA: 0, TotalSpin: 2600, SpinAxis: 0 }, 'Driver');
  assert.equal(r.lie, 'fairway');
  assert.ok(r.sim.carryYd > 220);
});
