'use strict';
// The Open Connect server (lib/openconnect.js) over a real local socket: replies stay
// GSPro-shaped and name Open-Birdie, so a launch monitor can show what it's connected to.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { OpenConnectServer, SIMULATOR_NAME } = require('../lib/openconnect');

// Every JSON reply the server sends, until `count` have arrived.
function collect(sock, count) {
  return new Promise((resolve) => {
    let buf = '';
    const replies = [];
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      // replies are bare objects back to back
      for (let end = buf.indexOf('}{'); end >= 0 || buf.endsWith('}'); end = buf.indexOf('}{')) {
        const cut = end >= 0 ? end + 1 : buf.length;
        replies.push(JSON.parse(buf.slice(0, cut)));
        buf = buf.slice(cut);
        if (end < 0) break;
      }
      if (replies.length >= count) resolve(replies);
    });
  });
}

test('replies keep the GSPro shape and name the simulator', async (t) => {
  const oc = new OpenConnectServer(0);
  oc.start();
  await new Promise((resolve) => oc.server.once('listening', resolve));
  t.after(() => oc.server.close());
  const sock = net.connect(oc.server.address().port, '127.0.0.1');
  t.after(() => sock.destroy());
  const replies = collect(sock, 2);
  await new Promise((resolve) => sock.once('connect', resolve));
  sock.write(JSON.stringify({ DeviceID: 'test', ShotNumber: 1, ShotDataOptions: { IsHeartBeat: true } }));
  const [greeting, heartbeat] = await replies;
  assert.equal(SIMULATOR_NAME, 'Open-Birdie');
  assert.equal(greeting.Code, 201);
  assert.equal(greeting.Message, 'GSPro Player Information', 'GSPro clients key on the code and message');
  assert.equal(greeting.Player.Club, 'DR');
  assert.equal(greeting.Simulator, 'Open-Birdie');
  assert.deepEqual(heartbeat, { Code: 200, Message: 'Heartbeat OK', Simulator: 'Open-Birdie' });
});

test('distance updates leave the club alone; a club pick is sent once', async (t) => {
  const oc = new OpenConnectServer(0);
  oc.start();
  await new Promise((resolve) => oc.server.once('listening', resolve));
  t.after(() => oc.server.close());
  const sock = net.connect(oc.server.address().port, '127.0.0.1');
  t.after(() => sock.destroy());
  const replies = collect(sock, 3);
  await new Promise((resolve) => sock.once('connect', resolve));
  await new Promise((resolve) => setTimeout(resolve, 50));   // the greeting first
  oc.setPlayer({ DistanceToTarget: 172 });                     // after a shot
  await new Promise((resolve) => setTimeout(resolve, 20));
  oc.setPlayer({ Club: 'I7' });                                // picked in Open-Birdie
  const [greeting, distance, club] = await replies;
  assert.equal(greeting.Player.Club, 'DR');
  assert.deepEqual(distance.Player, { Handed: 'RH', DistanceToTarget: 172 }, 'no Club: the monitor keeps its own');
  assert.equal(club.Player.Club, 'I7');
});

// A launch monitor that resends a shot after a dropped link (OpenFlight, when the
// network switches) must not have it played twice; a new shot still plays.
test('a resent shot is acknowledged but played once', async (t) => {
  const oc = new OpenConnectServer(0);
  oc.start();
  await new Promise((resolve) => oc.server.once('listening', resolve));
  t.after(() => oc.server.close());
  const shots = [];
  const dupes = [];
  oc.on('shot', (s) => shots.push(s.shotNumber));
  oc.on('duplicate', (d) => dupes.push(d.shotNumber));
  const shot = (n, speed = 140) => JSON.stringify({
    DeviceID: 'OpenFlight', ShotNumber: n, Units: 'Yards',
    BallData: { Speed: speed, VLA: 12, HLA: 0, TotalSpin: 2500, SpinAxis: 0 },
    ShotDataOptions: { ContainsBallData: true },
  });
  // first link: the shot arrives, then the link dies
  const a = net.connect(oc.server.address().port, '127.0.0.1');
  t.after(() => a.destroy());
  const aReplies = collect(a, 2);
  await new Promise((resolve) => a.once('connect', resolve));
  a.write(shot(5));
  const [, ackA] = await aReplies;
  assert.equal(ackA.Message, 'Shot received successfully');
  a.destroy();
  // second link: the same shot again, then the next one
  const b = net.connect(oc.server.address().port, '127.0.0.1');
  t.after(() => b.destroy());
  const bReplies = collect(b, 3);
  await new Promise((resolve) => b.once('connect', resolve));
  b.write(shot(5));
  await new Promise((resolve) => setTimeout(resolve, 30));
  b.write(shot(6, 150));
  const [, ackB, ackNext] = await bReplies;
  assert.equal(ackB.Code, 200, 'the resend is still acknowledged, so it stops');
  assert.equal(ackNext.Code, 200);
  assert.deepEqual(shots, [5, 6]);
  assert.deepEqual(dupes, [5]);
});

test('resend check: same number with different data, unnumbered shots, and old shots all play', () => {
  const oc = new OpenConnectServer(0);
  const ball = { Speed: 140 };
  assert.equal(oc._isResend({ DeviceID: 'x', ShotNumber: 1, BallData: ball }, 0), false);
  assert.equal(oc._isResend({ DeviceID: 'x', ShotNumber: 1, BallData: { Speed: 141 } }, 10), false);
  assert.equal(oc._isResend({ DeviceID: 'x', ShotNumber: 0, BallData: ball }, 20), false);
  assert.equal(oc._isResend({ DeviceID: 'x', ShotNumber: 0, BallData: ball }, 30), false);
  assert.equal(oc._isResend({ DeviceID: 'x', ShotNumber: 2, BallData: ball }, 40), false);
  assert.equal(oc._isResend({ DeviceID: 'x', ShotNumber: 2, BallData: ball }, 40 + 61000), false);
});

test("the launch monitor's club is followed, from the first one it names on a link; nothing is sent back", async (t) => {
  const oc = new OpenConnectServer(0);
  oc.start();
  await new Promise((resolve) => oc.server.once('listening', resolve));
  t.after(() => oc.server.close());
  const followed = [];
  oc.on('club', (club) => followed.push(club));
  const sock = net.connect(oc.server.address().port, '127.0.0.1');
  t.after(() => sock.destroy());
  const replies = collect(sock, 6);   // greeting + five heartbeat replies, nothing else
  await new Promise((resolve) => sock.once('connect', resolve));
  const beat = (club) => JSON.stringify({ DeviceID: 'OpenFlight', ShotNumber: 0, ShotDataOptions: { IsHeartBeat: true }, ClubName: club });
  for (const club of ['H3', 'H3', 'i5', 'I5', 'I8']) {
    sock.write(beat(club));
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  const got = await replies;
  assert.deepEqual(followed, ['H3', 'I5', 'I8'], 'what the monitor has as the link starts stands; repeats are not changes');
  assert.equal(got.filter((r) => r.Code === 201).length, 1, 'following the monitor sends nothing back');
});

test('a remembered club rides the next greeting without being sent now', async (t) => {
  const oc = new OpenConnectServer(0);
  oc.start();
  await new Promise((resolve) => oc.server.once('listening', resolve));
  t.after(() => oc.server.close());
  const first = net.connect(oc.server.address().port, '127.0.0.1');
  t.after(() => first.destroy());
  const firstReplies = [];
  first.on('data', (chunk) => firstReplies.push(chunk.toString('utf8')));
  await new Promise((resolve) => first.once('connect', resolve));
  await new Promise((resolve) => setTimeout(resolve, 30));
  oc.rememberClub('I5');
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(firstReplies.join('').split('"Code":201').length - 1, 1, 'only the greeting');
  const second = net.connect(oc.server.address().port, '127.0.0.1');
  t.after(() => second.destroy());
  const [greeting] = await collect(second, 1);
  assert.equal(greeting.Player.Club, 'I5');
});

// A launch monitor may take its club and player from the first 201 on a link only (the
// greeting) or ignore them there (OpenFlight), so the greeting has to be that first
// message, whatever the game sends as the link comes up (server.js sends the distance
// to the pin from its 'connected' handler).
test('the greeting is the first message on a link, ahead of anything sent as it connects', async (t) => {
  const oc = new OpenConnectServer(0);
  oc.setPlayer({ DistanceToTarget: 180 });
  oc.on('connected', () => oc.setPlayer({ DistanceToTarget: 172 }));
  oc.start();
  await new Promise((resolve) => oc.server.once('listening', resolve));
  t.after(() => oc.server.close());
  const sock = net.connect(oc.server.address().port, '127.0.0.1');
  t.after(() => sock.destroy());
  const [first, second] = await collect(sock, 2);
  assert.deepEqual(first.Player, { Handed: 'RH', Club: 'DR', DistanceToTarget: 180 }, 'the whole player first');
  assert.deepEqual(second.Player, { Handed: 'RH', DistanceToTarget: 172 });
});
