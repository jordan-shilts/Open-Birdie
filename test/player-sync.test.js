'use strict';
// Two players on one simulator, over a real local socket: the launch monitor and the
// game name the same player whichever side switches (lib/openconnect.js,
// lib/player-sync.js), the monitor's player stands when a link starts, no change is
// ever answered with a message of its own, a league round keeps its player, and every
// shot goes into the bag of the player who hit it.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { OpenConnectServer, playerName } = require('../lib/openconnect');
const { createLeagues } = require('../lib/leagues');
const { createPlayerBags } = require('../lib/bag');
const { createPlayerSync } = require('../lib/player-sync');
const { Game } = require('../lib/game');

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'birdie-players-'));
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

async function until(check, what = 'condition', ms = 2000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

async function listen(t, oc) {
  oc.start();
  await once(oc.server, 'listening');
  t.after(() => { for (const s of oc.clients) s.destroy(); oc.server.close(); });
  return oc;
}

// A launch monitor on a real socket. It keeps every reply in order; send() resolves
// once the game has answered that message, by when anything the game sent because of
// it (or before it) has arrived too. follow: act like OpenFlight and take the player
// from every 201 that names one.
async function monitor(t, oc, { player = null, follow = false } = {}) {
  const sock = net.connect(oc.server.address().port, '127.0.0.1');
  t.after(() => sock.destroy());
  const m = { sock, replies: [], player, shots: 0 };
  let buf = '';
  sock.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    // bare objects back to back: split by brace depth (no braces inside these strings)
    let depth = 0, start = 0;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] === '{') depth++;
      else if (buf[i] === '}' && --depth === 0) {
        const reply = JSON.parse(buf.slice(start, i + 1));
        m.replies.push(reply);
        if (follow && reply.Code === 201 && reply.Player.Name) m.player = reply.Player.Name;
        start = i + 1;
      }
    }
    buf = buf.slice(start);
  });
  m.playerInfo = () => m.replies.filter((r) => r.Code === 201).map((r) => r.Player);
  // the names the game sent after its greeting
  m.namesSent = () => m.playerInfo().slice(1).filter((p) => 'Name' in p).map((p) => p.Name);
  m.send = async (msg) => {
    const acks = m.replies.filter((r) => r.Code === 200).length;
    sock.write(JSON.stringify(msg));
    await until(() => m.replies.filter((r) => r.Code === 200).length > acks, 'the reply');
  };
  // a heartbeat naming `name` (default: the monitor's own player; null: no PlayerName)
  m.beat = (name = m.player) => m.send({
    DeviceID: 'OpenFlight', Units: 'Yards', ShotNumber: m.shots, APIversion: '1',
    ShotDataOptions: { ContainsBallData: false, ContainsClubData: false, IsHeartBeat: true },
    ClubName: 'I7', ...(name === null ? {} : { PlayerName: name }),
  });
  m.shot = (name = m.player, speed = 111) => m.send({
    DeviceID: 'OpenFlight', Units: 'Yards', ShotNumber: ++m.shots, APIversion: '1',
    BallData: { Speed: speed, VLA: 19, HLA: 0, TotalSpin: 7000, SpinAxis: 0 },
    ShotDataOptions: { ContainsBallData: true, ContainsClubData: false },
    ClubName: 'I7', ...(name === null ? {} : { PlayerName: name }),
  });
  await once(sock, 'connect');
  await until(() => m.replies.length >= 1, 'the greeting');
  return m;
}

// The game's side as server.js wires it: roster, bags, game, Open Connect, the sync.
async function simulator(t, { roster = [], dataDir = tmpDir() } = {}) {
  const lines = [];
  const log = { log: (l) => lines.push(String(l)), warn: (l) => lines.push(String(l)), info() {} };
  const leagues = createLeagues({ dataDir, log });
  const ids = {};
  for (const name of roster) ids[name] = leagues.addPlayer({ name }).id;
  const bags = createPlayerBags({ dataDir, ownerId: () => leagues.ownerId, log });
  const game = new Game();
  const oc = new OpenConnectServer(0);
  const events = [];
  const players = createPlayerSync({ leagues, game, oc, bags, broadcast: (event, data) => events.push({ event, data }), log });
  players.apply();
  oc.on('player', (name, sock, before) => players.fromMonitor(name, sock, before));
  oc.on('shot', (shot) => game.bag.recordShot({ ball: shot.ball, clubName: shot.clubName, selectedClub: game.selectedClub }));
  await listen(t, oc);
  // the game's own switch, as /api/players/active makes it
  const pick = (name) => { leagues.setActivePlayer(ids[name] || leagues.playerNamed(name).id); players.apply(); };
  const bagFile = (name) => path.join(dataDir, bags.fileOf(name === null ? null : leagues.playerNamed(name).id));
  const shotsIn = async (name) => {
    await bags.bagOf(name === null ? null : leagues.playerNamed(name).id).flush();
    return fs.existsSync(bagFile(name)) ? readJson(bagFile(name)).shots.length : 0;
  };
  return { dataDir, leagues, bags, game, oc, players, events, lines, ids, pick, bagFile, shotsIn };
}

test("the monitor's player is reported from the first name on a link, then on every change of it", async (t) => {
  const oc = await listen(t, new OpenConnectServer(0));
  const named = [];
  oc.on('player', (name, sock, before) => named.push([before, name]));
  const m = await monitor(t, oc);
  const long = `${'Bartholomew '.repeat(4)}the Third`;
  for (const name of ['Morgan', 'Morgan', '  morgan ', 'Taylor', 'TAYLOR', 42, '', '   ', null, 'Taylor  Parker', long, long.slice(0, 40)]) await m.beat(name);
  assert.deepEqual(named, [
    [null, 'Morgan'],
    ['morgan', 'Taylor'],
    ['TAYLOR', 'Taylor Parker'],
    ['Taylor Parker', long.slice(0, 40).trim()],
  ], 'the first name counts; case, spaces, repeats and non-names are not changes; 40 characters at most');
  assert.equal(playerName(long).length <= 40, true);
  assert.equal(m.playerInfo().length, 1, 'only the greeting: a name is never answered');
  // another link starts over, and a shot can carry the name as well as a heartbeat
  const other = await monitor(t, oc);
  await other.shot('Taylor');
  await other.shot('Morgan');
  assert.deepEqual(named.slice(4), [[null, 'Taylor'], ['Taylor', 'Morgan']]);
});

test("the greeting carries the active player's name; a change is sent once on its own; distance updates never carry it", async (t) => {
  const oc = await listen(t, new OpenConnectServer(0));
  const nameless = await monitor(t, oc);
  assert.deepEqual(nameless.playerInfo()[0], { Handed: 'RH', Club: 'DR', DistanceToTarget: 0 }, 'nobody named: no Name at all');

  assert.equal(oc.setPlayerName('Morgan'), true);
  const m = await monitor(t, oc);
  assert.deepEqual(m.playerInfo()[0], { Handed: 'RH', Club: 'DR', DistanceToTarget: 0, Name: 'Morgan' });
  oc.setPlayer({ DistanceToTarget: 172 });          // after a shot
  assert.equal(oc.setPlayerName('Taylor'), true);   // the game's player changed
  assert.equal(oc.setPlayerName('Taylor'), false, 'the same name is not sent again');
  oc.setPlayer({ DistanceToTarget: 96 });
  oc.setPlayer({ Club: 'I7' });
  oc.rememberPlayerName('Morgan');                  // the monitor chose: nothing to send
  await m.beat(null);
  assert.deepEqual(m.playerInfo().slice(1), [
    { Handed: 'RH', DistanceToTarget: 172 },
    { Handed: 'RH', Name: 'Taylor' },
    { Handed: 'RH', DistanceToTarget: 96 },
    { Handed: 'RH', Club: 'I7' },
  ]);
  assert.equal((await monitor(t, oc)).playerInfo()[0].Name, 'Morgan', 'a remembered name rides the next greeting');
  assert.equal(oc.setPlayerName(null), false);
  assert.equal('Name' in (await monitor(t, oc)).playerInfo()[0], false, 'nobody playing: the name is left out, not sent empty');
});

test('a player picked on the monitor becomes the active player here, with their own bag, and nothing is sent back', async (t) => {
  const sim = await simulator(t, { roster: ['Morgan', 'Taylor'] });
  const m = await monitor(t, sim.oc, { player: 'Morgan' });
  assert.equal(m.playerInfo()[0].Name, 'Morgan');
  await m.beat();
  for (let k = 0; k < 3; k++) await m.shot();
  assert.equal(sim.game.bag.model('I7').source, 'player', "three 7-irons: Morgan's own numbers");
  const jordans = sim.game.bag;

  m.player = 'taylor';   // the monitor's spelling; the roster's is used here
  await m.beat();
  assert.equal(sim.leagues.activePlayer.name, 'Taylor');
  assert.deepEqual(sim.game.player, { id: sim.ids.Taylor, name: 'Taylor', initials: 'TA', handicap: 0 });
  assert.notEqual(sim.game.bag, jordans);
  assert.equal(sim.game.bag.model('I7').source, 'typical', 'predictions are from her bag now: no shots yet');
  await m.shot();
  await m.beat();
  assert.equal(await sim.shotsIn('Morgan'), 3);
  assert.equal(await sim.shotsIn('Taylor'), 1);
  assert.equal(path.basename(sim.bagFile('Morgan')), 'bag.json');
  assert.equal(path.basename(sim.bagFile('Taylor')), `bag-${sim.ids.Taylor}.json`);
  assert.deepEqual(m.namesSent(), [], 'the monitor made the change: it is not told');
  assert.deepEqual(sim.events.filter((e) => e.event !== 'bag').map((e) => e.event), ['state', 'leagues']);
  assert.deepEqual(sim.events.filter((e) => e.event === 'bag').at(-1).data, { switched: true, player: sim.ids.Taylor, total: 0 });
  assert.ok(sim.lines.some((l) => l === '[OC] player picked on the launch monitor: Taylor'), sim.lines.join('\n'));
  // the name she goes by here rides the next greeting
  assert.equal((await monitor(t, sim.oc)).playerInfo()[0].Name, 'Taylor');
});

test('a shot that names a new player is already that player\'s shot', async (t) => {
  const sim = await simulator(t, { roster: ['Morgan', 'Taylor'] });
  const m = await monitor(t, sim.oc, { player: 'Morgan' });
  await m.beat();
  await m.shot('Taylor');   // no heartbeat between the switch and the swing
  assert.equal(sim.leagues.activePlayer.name, 'Taylor');
  assert.equal(await sim.shotsIn('Taylor'), 1);
  assert.equal(await sim.shotsIn('Morgan'), 0);
});

test('a player picked here is sent to the monitor once, and its answer starts nothing', async (t) => {
  const sim = await simulator(t, { roster: ['Morgan', 'Taylor'] });
  const m = await monitor(t, sim.oc, { player: 'Morgan', follow: true });
  await m.beat();
  sim.pick('Taylor');
  await m.beat('Morgan');   // a heartbeat that left before the monitor read our message
  assert.equal(sim.leagues.activePlayer.name, 'Taylor', 'the old name again is not a change');
  assert.equal(m.player, 'Taylor', 'the monitor took the name');
  for (let k = 0; k < 4; k++) await m.beat();   // now it says Taylor: a change on its link, to the player already active
  assert.equal(sim.leagues.activePlayer.name, 'Taylor');
  assert.deepEqual(m.namesSent(), ['Taylor']);
  assert.deepEqual(m.playerInfo().at(-1), { Handed: 'RH', Name: 'Taylor' }, 'the name alone: no club, no distance');
  sim.players.apply();      // the same player again (a handicap edit, say)
  await m.beat();
  assert.deepEqual(m.namesSent(), ['Taylor'], 'nothing is repeated');
  assert.equal(sim.events.filter((e) => e.event === 'state').length, 0, 'the monitor never changed the player here');
});

test('no ping-pong: both sides switching, in every order, settle on one player and go quiet', async (t) => {
  const orders = [
    // [who moves first, then], the monitor reading the game's message before or after its own next heartbeat
    { name: 'game then monitor, message read late', steps: ['game:Alex', 'monitor:Taylor', 'read'] },
    { name: 'game then monitor, message read first', steps: ['game:Alex', 'read', 'monitor:Taylor'] },
    { name: 'monitor then game', steps: ['monitor:Taylor', 'game:Alex', 'read'] },
    { name: 'monitor then game, same player', steps: ['monitor:Taylor', 'game:Taylor', 'read'] },
    { name: 'game then monitor, same player', steps: ['game:Taylor', 'monitor:Taylor', 'read'] },
    { name: 'both twice', steps: ['game:Alex', 'monitor:Taylor', 'game:Morgan', 'monitor:Alex', 'read', 'game:Taylor', 'read'] },
    { name: 'monitor names someone new while the game switches', steps: ['game:Taylor', 'monitor:Sam', 'read'] },
    // a link that starts with the monitor on another player than the game's (start);
    // takesGreeting: a monitor that takes the greeting's name too (OpenFlight does not)
    { name: 'link starts on another player', start: 'Taylor', steps: ['read'] },
    { name: 'link starts on another player, the monitor takes the greeting', start: 'Taylor', takesGreeting: true, steps: ['read'] },
    { name: 'link starts on another player as the game switches', start: 'Taylor', steps: ['game:Alex', 'read'] },
    { name: 'link starts on another player as the game switches, the monitor takes the greeting', start: 'Taylor', takesGreeting: true, steps: ['game:Alex', 'read'] },
    { name: 'link starts on someone new as the game switches', start: 'Sam', steps: ['game:Alex', 'monitor:Taylor', 'read'] },
  ];
  for (const order of orders) {
    await t.test(order.name, async (t2) => {
      const sim = await simulator(t2, { roster: ['Morgan', 'Taylor', 'Alex'] });
      // this monitor takes the game's names only when told to read (below), so a
      // heartbeat can leave before or after it has seen them
      const m = await monitor(t2, sim.oc, { player: order.start || 'Morgan' });
      await m.beat();
      let read = order.takesGreeting ? 0 : 1, gameChanges = 0;
      const readNames = () => { for (const p of m.playerInfo().slice(read)) if (p.Name) m.player = p.Name; read = m.playerInfo().length; };
      for (const step of order.steps) {
        const [who, name] = step.split(':');
        if (who === 'game') { if (sim.leagues.activePlayer.name !== name) gameChanges++; sim.pick(name); }
        else if (who === 'monitor') { m.player = name; await m.beat(); }
        else { await m.beat(m.player); readNames(); await m.beat(); }
      }
      // let it settle: the monitor reads whatever it was sent and keeps beating
      for (let k = 0; k < 3; k++) { readNames(); await m.beat(); }
      const sent = m.namesSent().length;
      const switches = sim.events.filter((e) => e.event === 'state').length;
      assert.equal(sim.leagues.activePlayer.name.toLowerCase(), m.player.toLowerCase(), 'both name the same player');
      assert.equal(sim.game.player.name, sim.leagues.activePlayer.name);
      assert.equal(sim.game.bag, sim.bags.bagOf(sim.leagues.activePlayer.id));
      assert.ok(sent <= gameChanges, `${sent} names sent for ${gameChanges} changes made here: none for a change the monitor made`);
      for (let k = 0; k < 10; k++) { readNames(); await m.beat(); }
      assert.equal(m.namesSent().length, sent, 'quiet: ten more heartbeats, nothing more sent');
      assert.equal(sim.events.filter((e) => e.event === 'state').length, switches, 'and no more switching here');
    });
  }
});

test('a league round keeps its player: the monitor is sent back to them, once', async (t) => {
  const sim = await simulator(t, { roster: ['Morgan', 'Taylor'] });
  const course = { cached: 'osm-way-1.json', name: 'Test Links', courseId: 'osm:way:1' };
  const league = sim.leagues.createLeague({ name: 'Tuesday', playerIds: [sim.ids.Morgan, sim.ids.Taylor], weeks: [{ course }] });
  sim.game.leagueRound = { leagueId: league.id, leagueName: 'Tuesday', week: 1, playerId: sim.ids.Morgan, playerName: 'Morgan', course: course.name };
  const m = await monitor(t, sim.oc, { player: 'Morgan' });
  await m.beat();

  await m.beat('Taylor');   // switched on the monitor mid-round
  assert.equal(sim.leagues.activePlayer.name, 'Morgan', 'the round is still Morgan\'s');
  assert.equal(sim.game.player.name, 'Morgan');
  assert.deepEqual(m.playerInfo().slice(1), [{ Handed: 'RH', Name: 'Morgan' }], 'the round\'s player again, so the monitor follows the round');
  await m.shot('Taylor');   // it has not followed yet
  await m.beat('Taylor');
  assert.equal(await sim.shotsIn('Morgan'), 1, 'the round\'s shots are its player\'s');
  assert.equal(await sim.shotsIn('Taylor'), 0);
  await m.beat('Morgan');   // now it has
  await m.beat('Morgan');
  assert.deepEqual(m.namesSent(), ['Morgan'], 'told once, never again');
  assert.equal(sim.lines.filter((l) => /league round/.test(l)).length, 1, sim.lines.join('\n'));
  assert.match(sim.lines.find((l) => /league round/.test(l)), /^\[OC\] Taylor picked on the launch monitor, but Morgan is playing a league round/);

  await m.beat('Sam');      // someone not on the roster: not added during the round
  assert.equal(sim.leagues.playerNamed('Sam'), null);
  assert.deepEqual(m.namesSent(), ['Morgan', 'Morgan']);
  await m.beat('Morgan');

  // a link that starts mid-round with someone else: sent to the round's player too
  const late = await monitor(t, sim.oc, { player: 'Taylor' });
  await late.beat();
  assert.equal(sim.leagues.activePlayer.name, 'Morgan');
  assert.deepEqual(late.playerInfo().slice(1), [{ Handed: 'RH', Name: 'Morgan' }]);
  assert.deepEqual(m.namesSent(), ['Morgan', 'Morgan'], 'only the link that strayed is told');
  late.sock.destroy();

  sim.game.leagueRound = null;   // the round is over
  await m.beat('Taylor');
  assert.equal(sim.leagues.activePlayer.name, 'Taylor');
  assert.deepEqual(m.namesSent(), ['Morgan', 'Morgan']);
});

test('an empty roster: the monitor\'s first player starts it and owns bag.json; the next gets a bag of their own', async (t) => {
  const dataDir = tmpDir();
  // the shots hit before anyone was on a roster
  const before = { version: 1, shots: [1, 2, 3].map((k) => ({ club: 'I7', speedMph: 110 + k, vla: 19, hla: 0, totalSpin: 7000, spinAxis: 0, at: 1700000000000 + k })) };
  fs.writeFileSync(path.join(dataDir, 'bag.json'), JSON.stringify(before));
  const sim = await simulator(t, { dataDir });
  const m = await monitor(t, sim.oc, { player: 'Morgan' });
  assert.equal('Name' in m.playerInfo()[0], false, 'nobody to name yet');
  assert.equal(sim.leagues.activePlayer, null);

  await m.beat();   // the first name on the link
  assert.deepEqual(sim.leagues.state().players.map((p) => p.name), ['Morgan']);
  assert.equal(sim.leagues.activePlayer.name, 'Morgan');
  assert.equal(sim.leagues.ownerId, sim.leagues.activePlayer.id);
  assert.equal(sim.game.player.name, 'Morgan');
  assert.equal(path.basename(sim.bagFile('Morgan')), 'bag.json');
  assert.equal(await sim.shotsIn('Morgan'), 3, 'the history so far is his');
  assert.ok(sim.lines.includes('[OC] player picked on the launch monitor: Morgan'), sim.lines.join('\n'));
  await m.shot();

  m.player = 'Taylor';
  await m.beat();
  await m.shot();
  await m.beat();
  assert.deepEqual(sim.leagues.state().players.map((p) => p.name), ['Morgan', 'Taylor']);
  assert.equal(sim.leagues.ownerId, sim.leagues.playerNamed('Morgan').id, 'bag.json is still Morgan\'s');
  assert.equal(sim.leagues.activePlayer.name, 'Taylor');
  assert.equal(await sim.shotsIn('Morgan'), 4);
  assert.deepEqual(readJson(sim.bagFile('Morgan')).shots.slice(0, 3), before.shots, 'nothing lost');
  assert.equal(await sim.shotsIn('Taylor'), 1);
  assert.equal(path.basename(sim.bagFile('Taylor')), `bag-${sim.leagues.playerNamed('Taylor').id}.json`);
  assert.deepEqual(m.namesSent(), [], 'all of it from the monitor: nothing sent back');

  m.player = 'Morgan';
  await m.shot();
  assert.equal(await sim.shotsIn('Morgan'), 5);
  assert.equal(await sim.shotsIn('Taylor'), 1);
});

test('when a link starts the monitor\'s player stands, whatever the greeting said; nothing is sent back', async (t) => {
  const sim = await simulator(t, { roster: ['Morgan', 'Taylor'] });
  // OpenFlight: Club and Name of the greeting are not taken, later ones are
  const m = await monitor(t, sim.oc, { player: 'Taylor' });
  assert.equal(m.playerInfo()[0].Name, 'Morgan', 'the greeting names the game\'s player, as for any monitor');
  await m.shot();           // the first message that names her is a shot
  assert.equal(sim.leagues.activePlayer.name, 'Taylor');
  assert.equal(sim.game.player.name, 'Taylor');
  assert.equal(await sim.shotsIn('Taylor'), 1, 'and it is already hers');
  assert.equal(await sim.shotsIn('Morgan'), 0);
  for (let k = 0; k < 3; k++) await m.beat();
  assert.deepEqual(m.namesSent(), []);
  assert.equal(sim.events.filter((e) => e.event === 'state').length, 1);

  // the link drops and comes back with the game on someone else: the monitor's stands again
  m.sock.destroy();
  await until(() => sim.oc.clientCount === 0, 'the link to drop');
  sim.pick('Morgan');
  const back = await monitor(t, sim.oc, { player: 'Taylor' });
  assert.equal(back.playerInfo()[0].Name, 'Morgan');
  await back.beat();
  assert.equal(sim.leagues.activePlayer.name, 'Taylor');
  assert.deepEqual(back.namesSent(), []);

  // a monitor that does take the greeting's name says so next, and that is followed too
  const obedient = await monitor(t, sim.oc, { player: 'Morgan' });
  await obedient.beat();    // sent before it read the greeting (Taylor)
  assert.equal(sim.leagues.activePlayer.name, 'Morgan');
  obedient.player = 'Taylor';   // it applied the greeting
  for (let k = 0; k < 3; k++) await obedient.beat();
  assert.equal(sim.leagues.activePlayer.name, 'Taylor', 'settled on the name both have');
  assert.deepEqual(obedient.namesSent(), [], 'without a message from here');
});

test('a roster emptied while the monitor kept its player: on its next switch that player goes on first', async (t) => {
  const sim = await simulator(t, { roster: ['Morgan'] });
  const m = await monitor(t, sim.oc, { player: 'Morgan' });
  await m.beat();
  await m.shot();
  sim.leagues.removePlayer(sim.ids.Morgan);   // in the roster screen
  sim.players.apply();
  assert.equal(sim.game.player, null);
  await m.shot();                             // nobody named: bag.json, as ever
  assert.equal(await sim.shotsIn(null), 2);

  m.player = 'Taylor';
  await m.beat();
  await m.shot();
  assert.deepEqual(sim.leagues.state().players.map((p) => p.name), ['Morgan', 'Taylor'], 'Morgan first: he was the one hitting');
  assert.equal(sim.leagues.ownerId, sim.leagues.playerNamed('Morgan').id);
  assert.equal(sim.leagues.activePlayer.name, 'Taylor');
  assert.equal(await sim.shotsIn('Morgan'), 2, 'bag.json did not become Taylor\'s');
  assert.equal(await sim.shotsIn('Taylor'), 1);
});

test('a name the roster cannot take is logged, and the shot that carried it still plays', async (t) => {
  const sim = await simulator(t, { roster: ['Morgan'] });
  sim.leagues.addPlayer = () => { throw new Error('disk full'); };
  const m = await monitor(t, sim.oc, { player: 'Morgan' });
  await m.beat();
  await m.shot('Taylor');
  assert.equal(m.replies.at(-1).Message, 'Shot received successfully');
  assert.equal(sim.leagues.activePlayer.name, 'Morgan');
  assert.equal(await sim.shotsIn('Morgan'), 1);
  assert.ok(sim.lines.some((l) => /could not follow the launch monitor's player: disk full/.test(l)));
});
