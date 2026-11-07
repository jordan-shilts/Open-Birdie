'use strict';
// Golfer profiles (lib/golfers.js) and the shot log's gear comparison (lib/shot-log.js).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createGolfers, cleanGolfer } = require('../lib/golfers');
const { createShotLog, gearStats } = require('../lib/shot-log');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'birdie-golfers-'));
const quiet = { warn() {} };

test('one golfer to start; add, change, pick and remove them; it all survives a restart', () => {
  const dir = tmp();
  const a = createGolfers({ dataDir: dir, log: quiet });
  assert.equal(a.list().golfers.length, 1);
  const kid = a.save({ name: 'Sam', kids: true, junior: { age: 6 }, ball: { id: 'toy-plastic' } });
  a.save({ id: kid.id, clubs: { DR: { id: 'toy-plastic-club-set-toy', toy: { headG: 80, lengthIn: 24 } } } });
  a.select(kid.id);
  a.learn(kid.id, 0.25);
  const b = createGolfers({ dataDir: dir, log: quiet });
  const sam = b.active();
  assert.equal(sam.name, 'Sam');
  assert.equal(sam.kids, true);
  assert.equal(sam.junior.age, 6);
  assert.deepEqual(sam.ball, { id: 'toy-plastic' });
  assert.equal(sam.clubs.DR.toy.headG, 80);
  assert.deepEqual(sam.learned.ratios, [0.25]);
  b.remove(sam.id);
  assert.equal(b.list().golfers.length, 1);
  assert.throws(() => b.remove(b.active().id), /at least one/);
});

test('bad input is cleaned, not stored', () => {
  const g = cleanGolfer({ name: '  ', kids: 'yes', junior: { boost: 99, playLike: 'god', age: 40 }, ball: { custom: { kind: 'lava', massG: -3 } } });
  assert.equal(g.name, 'Golfer');
  assert.equal(g.kids, true);
  assert.equal(g.junior.boost, 'auto');
  assert.equal(g.junior.playLike, 'amateur');
  assert.equal(g.junior.age, null);
  assert.equal(g.ball.custom.kind, 'plastic');
  assert.equal(g.ball.custom.massG, null);
});

const line = (o) => ({
  at: 1, golfer: { id: 'g1', name: 'Jo' }, kids: false, putt: false,
  club: { key: 'DR', name: 'Titleist GT2', toy: false }, ball: { id: 'pv1', name: 'Titleist Pro V1', kind: 'golf' },
  measured: { speed: 150, vla: 12, hla: 0, spin: 2600, spinAxis: 0, clubSpeed: 101 },
  result: { carry: 245, total: 265, offline: 2, apex: 90 }, ...o,
});

test('the gear comparison counts only real gear: no Kids mode, toy balls, toy clubs or putts', () => {
  const rows = [
    line({}), line({ measured: { speed: 151, vla: 12, hla: 0, spin: 2650, spinAxis: 0, clubSpeed: 101 }, result: { carry: 248, total: 266, offline: -3 } }),
    line({ result: { carry: 242, total: 262, offline: 5 } }),
    ...[0, 1, 2].map(() => line({ ball: { id: 'cs', name: 'Callaway Chrome Soft', kind: 'golf' }, measured: { speed: 147, vla: 12.5, hla: 0, spin: 2900, spinAxis: 0, clubSpeed: 101 }, result: { carry: 238, total: 255, offline: 1 } })),
    line({ kids: true }), line({ ball: { id: 't', name: 'Toy', kind: 'plastic' } }), line({ club: { key: 'DR', toy: true } }), line({ putt: true }),
  ];
  const st = gearStats(rows);
  assert.equal(st.shots, 6);
  const pv1 = st.balls.find((b) => b.ball === 'Titleist Pro V1');
  const cs = st.balls.find((b) => b.ball === 'Callaway Chrome Soft');
  assert.equal(pv1.n, 3);
  assert.ok(pv1.ballSpeed > cs.ballSpeed);
  assert.equal(pv1.smash, 1.49);
  assert.equal(st.byClub.DR.length, 2);
  assert.ok(gearStats(rows, { golferId: 'nobody' }).shots === 0);
});

test('the shot log appends one line a shot and reads them back', () => {
  const dir = tmp();
  const a = createShotLog({ dataDir: dir, log: quiet });
  a.append(line({})); a.append(line({}));
  const b = createShotLog({ dataDir: dir, log: quiet });
  assert.equal(b.all().length, 2);
  assert.equal(fs.readFileSync(path.join(dir, 'shot-log.jsonl'), 'utf8').trim().split('\n').length, 2);
});
