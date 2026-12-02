'use strict';
// The club is picked on the launch monitor (garage 2026-12-01). The player hit a
// 6-iron all session, picked on OpenFlight; the game's auto club picked a club for
// the distance at each new lie and sent it over Open Connect, so the monitor went to
// driver, then 5-iron, and 16 of 17 shots were tagged with the wrong club. With a monitor
// that names its club on the link, the game's own picks (auto club, the club a
// session's first lie starts on) now change nothing, here or there. A club the
// player picks by hand in the game still goes to the monitor, marked ClubPickedBy
// "player" so it follows; the greeting never carries the mark.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { once } = require('node:events');
const { OpenConnectServer } = require('../lib/openconnect');
const { pickClub } = require('../lib/club-pick');
const { Game } = require('../lib/game');

async function until(check, what = 'condition', ms = 2000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

async function gameAndLink(t) {
  const game = new Game();
  const oc = new OpenConnectServer(0);
  oc.on('club', (name) => { game.setSelectedClub(name); });
  oc.start();
  await once(oc.server, 'listening');
  t.after(() => { for (const s of oc.clients) s.destroy(); oc.server.close(); });
  return { game, oc };
}

// A launch monitor on a real socket; namesClub: send ClubName like OpenFlight does.
async function monitor(t, oc, { namesClub = 'I6' } = {}) {
  const sock = net.connect(oc.server.address().port, '127.0.0.1');
  t.after(() => sock.destroy());
  const m = { sock, replies: [] };
  let buf = '';
  sock.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let depth = 0, start = 0;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] === '{') depth++;
      else if (buf[i] === '}' && --depth === 0) {
        m.replies.push(JSON.parse(buf.slice(start, i + 1)));
        start = i + 1;
      }
    }
    buf = buf.slice(start);
  });
  m.playerInfo = () => m.replies.filter((r) => r.Code === 201).map((r) => r.Player);
  m.beat = async () => {
    const acks = m.replies.filter((r) => r.Code === 200).length;
    sock.write(JSON.stringify({
      DeviceID: 'OpenFlight', Units: 'Yards', ShotNumber: 0, APIversion: '1',
      ShotDataOptions: { ContainsBallData: false, ContainsClubData: false, IsHeartBeat: true },
      ...(namesClub ? { ClubName: namesClub } : {}),
    }));
    await until(() => m.replies.filter((r) => r.Code === 200).length > acks, 'the reply');
  };
  await once(sock, 'connect');
  await until(() => m.replies.length >= 1, 'the greeting');
  return m;
}

test("the game's own pick changes nothing while the monitor picks the club", async (t) => {
  const { game, oc } = await gameAndLink(t);
  const lm = await monitor(t, oc, { namesClub: 'I6' });
  await lm.beat();
  assert.equal(game.selectedClub, 'I6');

  const answer = pickClub({ game, oc }, { club: 'I5' });   // auto club at a new lie
  await lm.beat();

  assert.deepEqual(answer, { ok: true, selectedClub: 'I6', kept: 'launch monitor' });
  assert.equal(game.selectedClub, 'I6');
  assert.equal(lm.playerInfo().length, 1, 'nothing after the greeting');
});

test('a club picked by hand in the game goes to the monitor, marked as the player\'s', async (t) => {
  const { game, oc } = await gameAndLink(t);
  const lm = await monitor(t, oc, { namesClub: 'I6' });
  await lm.beat();

  const answer = pickClub({ game, oc }, { club: 'I7', by: 'player' });
  await lm.beat();

  assert.deepEqual(answer, { ok: true, selectedClub: 'I7' });
  assert.deepEqual(lm.playerInfo().at(-1), { Handed: 'RH', Club: 'I7', ClubPickedBy: 'player' });
});

test("the mark is never part of the greeting: the next link's greeting carries the club alone", async (t) => {
  const { game, oc } = await gameAndLink(t);
  const first = await monitor(t, oc, { namesClub: 'I6' });
  await first.beat();
  pickClub({ game, oc }, { club: 'I7', by: 'player' });

  const second = await monitor(t, oc, { namesClub: null });

  const greeting = second.playerInfo()[0];
  assert.equal(greeting.Club, 'I7');
  assert.ok(!('ClubPickedBy' in greeting), JSON.stringify(greeting));
});

test('with a monitor that never names a club, the game picks as before, unmarked', async (t) => {
  const { game, oc } = await gameAndLink(t);
  const lm = await monitor(t, oc, { namesClub: null });
  await lm.beat();

  const answer = pickClub({ game, oc }, { club: 'I5' });
  await lm.beat();

  assert.deepEqual(answer, { ok: true, selectedClub: 'I5' });
  assert.deepEqual(lm.playerInfo().at(-1), { Handed: 'RH', Club: 'I5' });
});

test('the monitor picks the club only while its link is up', async (t) => {
  const { oc } = await gameAndLink(t);
  assert.equal(oc.monitorPicksClub, false);
  const lm = await monitor(t, oc, { namesClub: 'I6' });
  assert.equal(oc.monitorPicksClub, false, 'not before it has named a club');
  await lm.beat();
  assert.equal(oc.monitorPicksClub, true);

  lm.sock.destroy();
  await until(() => oc.clientCount === 0, 'the drop');

  assert.equal(oc.monitorPicksClub, false);
});

test("the game's state says when the monitor picks the club, loaded or not", () => {
  const game = new Game();
  assert.equal(game.state().clubOnMonitor, false);
  game.clubOnMonitor = true;
  assert.equal(game.state().clubOnMonitor, true);
});
