// End to end: two players, a real server and a launch monitor that is only a TCP socket.
//
//   node test/players.e2e.mjs
//
// Starts a throwaway Open-Birdie server (HTTP 8294, Open Connect 9294, an empty temp
// data dir with one made-up course; PLAYERS_E2E_HTTP_PORT / PLAYERS_E2E_OC_PORT to
// move it) and plays an evening on it the way OpenFlight would: the monitor names its
// club and Morgan as the link starts, then Taylor, each hits balls, the game switches
// back by its API, a league round holds its player, a new link starts on the other
// player. It checks that the active player follows, that each bag gets only its own
// player's shots, that every 201 the game sends is the one the protocol says, and that
// no change is ever answered by another (no ping-pong). Like OpenFlight, this monitor
// does not take Club or Name from the greeting. Not part of `npm test`: it uses fixed
// ports. The server is stopped and the data dir removed at the end, pass or fail.

import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const HTTP_PORT = Number(process.env.PLAYERS_E2E_HTTP_PORT || 8294);
const OC_PORT = Number(process.env.PLAYERS_E2E_OC_PORT || 9294);
const BASE = `http://127.0.0.1:${HTTP_PORT}`;
const GREETING = 'GSPro Player Information';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, what, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(10);
  }
}
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

function portFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
}

// One long hole, twice: nothing a 7-iron can finish, so every shot is played.
function madeUpCourse() {
  const hole = (ref) => ({ ref, par: 5, tee: [0, 0], pin: [0, 500], line: [[0, 0], [0, 500]], lengthYd: 547 });
  return {
    version: 4,
    name: 'Two Player Links',
    source: { courseId: 'osm:way:1', osmType: 'way', osmId: 1 },
    origin: { lat: 47, lon: -122 },
    surfaces: [],
    boundary: null,
    holes: [hole(1), hole(2)],
    elevation: null,
  };
}

// ---------- the launch monitor: a socket that speaks Open Connect ----------
async function connectMonitor() {
  const sock = net.connect(OC_PORT, '127.0.0.1');
  const m = { sock, replies: [], player: null, shotNumber: 0 };
  let buf = '';
  sock.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    // replies are bare JSON objects back to back: split by brace depth, minding strings
    let depth = 0, start = 0, inStr = false, esc = false;
    for (let i = 0; i < buf.length; i++) {
      const c = buf[i];
      if (esc) { esc = false; continue; }
      if (inStr) { if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) { m.replies.push(JSON.parse(buf.slice(start, i + 1))); start = i + 1; }
    }
    buf = buf.slice(start);
  });
  await new Promise((resolve, reject) => { sock.once('connect', resolve); sock.once('error', reject); });
  // The greeting is the first message on a link; the distance to the pin follows it.
  await until(() => m.replies.length >= 2, 'the greeting');
  m.greeting = m.replies[0];
  // every 201 after the greeting, and those of them that name a player
  m.updates = () => m.replies.slice(1).filter((r) => r.Code === 201);
  m.names = () => m.updates().filter((r) => 'Name' in r.Player).map((r) => r.Player.Name);
  // Resolves when the game has answered this message: anything it sent because of it,
  // or before it, has arrived by then (one socket, in order).
  m.send = async (msg) => {
    const acks = m.replies.filter((r) => r.Code === 200).length;
    sock.write(JSON.stringify(msg));
    await until(() => m.replies.filter((r) => r.Code === 200).length > acks, 'the reply');
    return m.replies.filter((r) => r.Code === 200).at(-1);
  };
  const named = (name) => (name ? { PlayerName: name } : {});
  m.heartbeat = (name = m.player) => m.send({
    DeviceID: 'OpenFlight', Units: 'Yards', ShotNumber: m.shotNumber, APIversion: '1',
    ShotDataOptions: { ContainsBallData: false, ContainsClubData: false, LaunchMonitorIsReady: true, LaunchMonitorBallDetected: false, IsHeartBeat: true },
    ClubName: 'I7', ...named(name),
  });
  // a shot, then a heartbeat: the game acknowledges a shot before it plays it, so the
  // heartbeat's reply is what says the distance update after the shot is in
  m.shot = async (speed, name = m.player) => {
    const ack = await m.send({
      DeviceID: 'OpenFlight', Units: 'Yards', ShotNumber: ++m.shotNumber, APIversion: '1',
      BallData: { Speed: speed, SpinAxis: 0, TotalSpin: 7000, BackSpin: 7000, SideSpin: 0, HLA: 0, VLA: 19 },
      ShotDataOptions: { ContainsBallData: true, ContainsClubData: false, LaunchMonitorIsReady: true, LaunchMonitorBallDetected: true, IsHeartBeat: false },
      ClubName: 'I7', ...named(name),
    });
    await m.heartbeat(name);
    return ack;
  };
  // OpenFlight takes the player from every 201 that names one
  m.follow = () => { const last = m.names().at(-1); if (last) m.player = last; };
  return m;
}

// ---------- the game's own side: its HTTP API and event stream ----------
const get = async (route) => (await fetch(`${BASE}${route}`)).json();
async function post(route, body = {}) {
  const res = await fetch(`${BASE}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, ...(await res.json()) };
}
// Every server-sent event from now on, as { event, data }.
async function watchEvents() {
  const controller = new AbortController();
  const res = await fetch(`${BASE}/events`, { signal: controller.signal });
  const events = [];
  (async () => {
    let buf = '';
    try {
      for await (const chunk of res.body) {
        buf += Buffer.from(chunk).toString('utf8');
        for (let cut = buf.indexOf('\n\n'); cut >= 0; cut = buf.indexOf('\n\n')) {
          const block = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          const event = /^event: (.*)$/m.exec(block), data = /^data: (.*)$/m.exec(block);
          if (event && data) events.push({ event: event[1], data: JSON.parse(data[1]) });
        }
      }
    } catch (_) { /* closed */ }
  })();
  return { events, close: () => controller.abort() };
}

const report = [];
const step = (text) => { report.push(text); console.log(`ok  ${text}`); };

async function main() {
  for (const port of [HTTP_PORT, OC_PORT]) {
    if (!(await portFree(port))) throw new Error(`port ${port} is in use: stop whatever holds it, or set PLAYERS_E2E_HTTP_PORT / PLAYERS_E2E_OC_PORT`);
  }
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'birdie-players-e2e-'));
  fs.mkdirSync(path.join(dataDir, 'courses'));
  fs.writeFileSync(path.join(dataDir, 'courses', 'osm-way-1.json'), JSON.stringify(madeUpCourse()));

  // only what this run sets: no cloud, no keys, no data dir from the caller's shell
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(BIRDIE_|GOOGLE_)/.test(k)));
  Object.assign(env, {
    BIRDIE_PORT: String(HTTP_PORT), BIRDIE_OC_PORT: String(OC_PORT), BIRDIE_HOST: '127.0.0.1',
    BIRDIE_DATA_DIR: dataDir, BIRDIE_ART_DIR: path.join(dataDir, 'no-art'),
    BIRDIE_NO_WATCH: '1', BIRDIE_ENRICH: '0', BIRDIE_PLACE: 'E2E',
  });
  const server = childProcess.spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  server.stdout.on('data', (d) => { out += d; });
  server.stderr.on('data', (d) => { out += d; });
  const exited = new Promise((resolve) => server.once('exit', resolve));
  const sockets = [];
  let stream = null;

  try {
    await until(() => (server.exitCode !== null ? Promise.reject(new Error(`the server stopped:\n${out}`)) : /\[HTTP\] Open-Birdie UI/.test(out) && /\[OC\] Open Connect listening/.test(out)), 'the server to start', 20000);
    const state0 = await get('/api/state');
    assert.equal(state0.loaded, true, 'the made-up course is loaded');
    assert.equal(state0.player, null);
    assert.deepEqual((await get('/api/leagues')).players, [], 'a new data dir: nobody on the roster');
    stream = await watchEvents();
    const playerOf = async () => (await get('/api/state')).player?.name ?? null;
    const bagFile = (name) => path.join(dataDir, name);
    const speeds = (name) => (fs.existsSync(bagFile(name)) ? readJson(bagFile(name)).shots.map((s) => s.speedMph) : []);
    const bagSpeeds = (name, want) => until(() => JSON.stringify(speeds(name)) === JSON.stringify(want), `${name} to hold ${JSON.stringify(want)} (has ${JSON.stringify(speeds(name))})`);

    // ---- the monitor connects: the greeting
    const m = await connectMonitor();
    sockets.push(m.sock);
    const greeting0 = m.greeting;
    assert.deepEqual(greeting0, { Code: 201, Message: GREETING, Player: { Handed: 'RH', Club: 'DR', DistanceToTarget: 547 }, Simulator: 'Open-Birdie', Place: 'E2E' },
      'nobody on the roster: the greeting names no player');
    assert.deepEqual(m.updates(), [{ Code: 201, Message: GREETING, Player: { Handed: 'RH', DistanceToTarget: 547 }, Simulator: 'Open-Birdie', Place: 'E2E' }],
      'after it: the distance for the new link, and nothing else');
    assert.equal((await get('/api/state')).selectedClub, null);
    step(`greeting with nobody on the roster (first message on the link): ${JSON.stringify(greeting0)}`);

    // ---- the monitor's club and player as the link starts are the game's
    m.player = 'Morgan';
    const beforeFirst = m.updates().length;
    assert.deepEqual(await m.heartbeat(), { Code: 200, Message: 'Heartbeat OK', Simulator: 'Open-Birdie', Place: 'E2E' });
    assert.equal(await playerOf(), 'Morgan');
    assert.equal((await get('/api/state')).selectedClub, 'I7', 'the first ClubName on the link is the club here');
    let roster = await get('/api/leagues');
    assert.deepEqual(roster.players.map((p) => p.name), ['Morgan']);
    const morgan = roster.players[0];
    assert.equal(roster.activePlayerId, morgan.id);
    assert.deepEqual(m.updates().slice(beforeFirst), [], 'nothing is sent back for what the monitor named');
    assert.equal((await get('/api/bag')).player.name, 'Morgan');
    step('first heartbeat (ClubName "I7", PlayerName "Morgan"): 7-iron selected, Morgan added to the empty roster and active, nothing sent back');

    // ---- Morgan hits three
    for (const speed of [111, 112, 113]) {
      const before = m.updates().length;
      assert.equal((await m.shot(speed)).Message, 'Shot received successfully');
      const [after, ...more] = m.updates().slice(before);
      assert.deepEqual(more, [], 'one update a shot');
      assert.deepEqual(Object.keys(after.Player).sort(), ['DistanceToTarget', 'Handed'], `a distance update carries no Name and no Club: ${JSON.stringify(after)}`);
    }
    await bagSpeeds('bag.json', [111, 112, 113]);
    step(`after a shot, distance only: ${JSON.stringify(m.updates().at(-1))}`);

    // ---- the monitor switches to Taylor
    m.player = 'Taylor';
    const beforeSwitch = m.updates().length;
    await m.heartbeat();
    assert.equal(await playerOf(), 'Taylor');
    roster = await get('/api/leagues');
    assert.deepEqual(roster.players.map((p) => p.name), ['Morgan', 'Taylor']);
    const taylor = roster.players[1];
    assert.equal(roster.activePlayerId, taylor.id);
    assert.deepEqual(m.updates().slice(beforeSwitch), [], 'the monitor made the change: it is not told');
    const taylorBag = `bag-${taylor.id}.json`;
    let bag = await get('/api/bag');
    assert.deepEqual(bag.player, { id: taylor.id, name: 'Taylor' });
    assert.equal(bag.total, 0, 'her bag starts empty');
    for (const speed of [81, 82, 83]) await m.shot(speed);
    await bagSpeeds(taylorBag, [81, 82, 83]);
    await bagSpeeds('bag.json', [111, 112, 113]);
    bag = await get('/api/bag');
    assert.equal(bag.clubs.find((c) => c.club === 'I7').n, 3);
    assert.equal(bag.clubs.find((c) => c.club === 'I7').launch.speedMph, 82);
    const taylorCarry = (await get('/api/carries')).clubs.find((c) => c.club === 'I7');
    assert.equal(taylorCarry.source, 'player');
    assert.deepEqual(m.names(), [], 'still nothing sent about the player');
    step(`heartbeat PlayerName "Taylor": Taylor is added and active, her shots go to ${taylorBag}, bag.json keeps Morgan's three`);

    // ---- the game switches back, by its API
    const beforeApi = m.updates().length;
    assert.equal((await post('/api/players/active', { id: morgan.id })).ok, true);
    await m.heartbeat('Taylor');   // a heartbeat that left before the monitor read the message
    assert.equal(await playerOf(), 'Morgan', 'the old name again is not a change');
    const change = m.updates().slice(beforeApi);
    assert.deepEqual(change, [{ Code: 201, Message: GREETING, Player: { Handed: 'RH', Name: 'Morgan' }, Simulator: 'Open-Birdie', Place: 'E2E' }],
      'the name, once, on its own');
    step(`POST /api/players/active (Morgan), the player change: ${JSON.stringify(change[0])}`);
    m.follow();
    assert.equal(m.player, 'Morgan');
    for (let k = 0; k < 5; k++) await m.heartbeat();   // the monitor now says Morgan
    assert.equal(await playerOf(), 'Morgan');
    assert.deepEqual(m.names(), ['Morgan'], 'its answer starts nothing');
    bag = await get('/api/bag');
    assert.deepEqual(bag.player, { id: morgan.id, name: 'Morgan' });
    assert.equal(bag.clubs.find((c) => c.club === 'I7').launch.speedMph, 112, 'predictions are from his bag again');
    const jordanCarry = (await get('/api/carries')).clubs.find((c) => c.club === 'I7');
    assert.ok(jordanCarry.carryYd > taylorCarry.carryYd + 20, `his 7-iron (${jordanCarry.carryYd} yd) against hers (${taylorCarry.carryYd} yd)`);
    await m.shot(114);
    await bagSpeeds('bag.json', [111, 112, 113, 114]);
    await bagSpeeds(taylorBag, [81, 82, 83]);
    step(`back on Morgan: 7-iron carry ${jordanCarry.carryYd} yd from his bag (hers: ${taylorCarry.carryYd} yd); his next shot is in bag.json`);

    // ---- a shot that names the other player is already theirs
    m.player = 'Taylor';
    await m.shot(84);
    assert.equal(await playerOf(), 'Taylor');
    await bagSpeeds(taylorBag, [81, 82, 83, 84]);
    await bagSpeeds('bag.json', [111, 112, 113, 114]);
    assert.deepEqual(m.names(), ['Morgan']);
    step('a shot carrying PlayerName "Taylor" switches first, then counts: it is in her bag');

    // ---- a league round holds its player
    const course = { cached: 'osm-way-1.json', name: 'Two Player Links', courseId: 'osm:way:1' };
    const made = await post('/api/leagues', { name: 'Garage League', scoring: 'gross', playerIds: [morgan.id, taylor.id], weeks: [{ course }] });
    assert.equal(made.ok, true, JSON.stringify(made));
    const beforeLeague = m.names().length;
    const play = await post('/api/leagues/play', { leagueId: made.league.id, week: 1, playerId: morgan.id });
    assert.equal(play.ok, true, JSON.stringify(play));
    await m.heartbeat();           // still says Taylor: not a change
    assert.deepEqual(m.names().slice(beforeLeague), ['Morgan'], 'starting his round made Morgan active: sent once');
    m.follow();
    await m.heartbeat();
    m.player = 'Taylor';           // picked on the monitor mid-round
    await m.heartbeat();
    assert.equal(await playerOf(), 'Morgan', 'the round keeps its player');
    const reminder = m.updates().at(-1);
    assert.deepEqual(reminder, { Code: 201, Message: GREETING, Player: { Handed: 'RH', Name: 'Morgan' }, Simulator: 'Open-Birdie', Place: 'E2E' });
    assert.deepEqual(m.names().slice(beforeLeague), ['Morgan', 'Morgan']);
    await m.heartbeat();           // it has not followed yet: no second reminder
    m.follow();
    for (let k = 0; k < 3; k++) await m.heartbeat();
    assert.deepEqual(m.names().slice(beforeLeague), ['Morgan', 'Morgan']);
    assert.equal(out.split('\n').filter((l) => /league round/.test(l)).length, 1, 'one line in the log');
    await m.shot(115);
    await bagSpeeds('bag.json', [111, 112, 113, 114, 115]);
    assert.equal((await post('/api/leagues/leave')).ok, true);
    step(`league round for Morgan: the monitor picking Taylor is sent back once: ${JSON.stringify(reminder)}`);

    // ---- the link drops; a new one starts with the monitor on Taylor
    m.sock.destroy();
    const again = await connectMonitor();
    sockets.push(again.sock);
    const greeting = again.greeting;
    assert.deepEqual(greeting, { Code: 201, Message: GREETING, Player: { Handed: 'RH', Club: 'I7', DistanceToTarget: greeting.Player.DistanceToTarget, Name: 'Morgan' }, Simulator: 'Open-Birdie', Place: 'E2E' },
      'the greeting names the game\'s player and club, for monitors that take them');
    step(`greeting on a new link: ${JSON.stringify(greeting)}`);
    again.player = 'Taylor';       // picked on the monitor while the link was down
    await again.shot(85);          // the first message that names her is a shot
    assert.equal(await playerOf(), 'Taylor', 'when a link starts the monitor\'s player stands');
    await bagSpeeds(taylorBag, [81, 82, 83, 84, 85]);
    await bagSpeeds('bag.json', [111, 112, 113, 114, 115]);
    assert.deepEqual(again.names(), [], 'and nothing is sent back');
    step('new link, first message a shot with PlayerName "Taylor" (greeting said Morgan): Taylor is active, the shot is in her bag, nothing sent back');

    // ---- quiet: nothing more is sent, nothing more switches
    const stateEvents = () => stream.events.filter((e) => e.event === 'state' && e.data.player).map((e) => e.data.player.name);
    const flips = (names) => names.filter((n, i) => i === 0 || n !== names[i - 1]);
    for (let k = 0; k < 10; k++) await again.heartbeat();
    await sleep(200);
    assert.deepEqual(again.names(), [], 'ten heartbeats on: still nothing');
    assert.deepEqual(m.names(), ['Morgan', 'Morgan', 'Morgan'], 'three names in the whole evening: the API switch, the league round starting, the league round holding');
    assert.deepEqual(flips(stateEvents()), ['Morgan', 'Taylor', 'Morgan', 'Taylor', 'Morgan', 'Taylor'], 'the game changed player six times: four after the monitor, two by itself');
    const switched = stream.events.filter((e) => e.event === 'bag' && e.data.switched).map((e) => e.data.player);
    assert.deepEqual(switched, [taylor.id, morgan.id, taylor.id, morgan.id, taylor.id], 'and its bag with it (Morgan took over bag.json without a switch)');
    assert.deepEqual(fs.readdirSync(dataDir).filter((f) => f.startsWith('bag')).sort(), ['bag.json', taylorBag].sort());
    assert.deepEqual(speeds('bag.json'), [111, 112, 113, 114, 115]);
    assert.deepEqual(speeds(taylorBag), [81, 82, 83, 84, 85]);
    const saved = readJson(path.join(dataDir, 'leagues.json'));
    assert.equal(saved.ownerId, morgan.id, 'bag.json is Morgan\'s, on disk');
    assert.equal(saved.activePlayerId, taylor.id);
    step(`no ping-pong: 3 names sent all evening (the API switch, the league round starting, the league round holding its player), none for the monitor's own 4 picks; bags: bag.json ${JSON.stringify(speeds('bag.json'))}, ${taylorBag} ${JSON.stringify(speeds(taylorBag))}`);
  } finally {
    if (stream) stream.close();
    for (const s of sockets) s.destroy();
    server.kill('SIGTERM');
    await Promise.race([exited, sleep(3000).then(() => server.kill('SIGKILL'))]);
    await exited;
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  console.log(`\nplayers e2e: ${report.length} steps passed; server stopped, ${dataDir} removed`);
}

main().catch((error) => {
  console.error(`\nplayers e2e FAILED: ${error.stack || error.message}`);
  process.exitCode = 1;
});
