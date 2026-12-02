'use strict';
// GSPro Open Connect v1 server. Uneekor VIEW -> GSPconnect normally sends
// shot data to GSPro on TCP 921 as JSON; we listen on that port and speak
// the same protocol, so GSPconnect feeds shots to us instead.

const net = require('net');
const EventEmitter = require('events');

// Every reply names this simulator in a field GSPro never sends, so a launch monitor
// that shows what it is connected to (OpenFlight) can say "Open-Birdie", not "GSPro".
// GSPro clients ignore unknown fields.
const SIMULATOR_NAME = 'Open-Birdie';

// A launch monitor that loses its link right after sending a shot can't tell
// whether it arrived, so it sends it again on the new link (OpenFlight does this
// when the network switches). The same numbered shot, with the same ball data,
// inside this window is that resend: acknowledged, never played twice.
const RESEND_WINDOW_MS = 60 * 1000;

// A player's name as both sides write it: one line, no stray spaces, at most 40
// characters (the roster's limit, lib/leagues.js). '' when it is no name.
const MAX_PLAYER_NAME = 40;
function playerName(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_PLAYER_NAME).trim() : '';
}

class OpenConnectServer extends EventEmitter {
  constructor(port = 921) {
    super();
    this.port = port;
    this.clients = new Set();
    this.player = { Handed: 'RH', Club: 'DR', DistanceToTarget: 0 };
    this._lastShot = null;   // { key, at } for spotting a resend
    this._monitorClubs = new Map();   // socket -> the club that monitor last named
    this._monitorPlayers = new Map(); // socket -> the player that monitor last named
    this.place = '';         // where this game runs ("Mac", "Pi"): lib/place.js, set by the server
    this.server = net.createServer((sock) => this._onClient(sock));
    this.server.on('error', (err) => this.emit('error', err));
  }

  start() {
    this.server.listen(this.port, () => this.emit('listening', this.port));
  }

  _onClient(sock) {
    sock.setNoDelay(true);
    this.clients.add(sock);
    // Greet with player info like GSPro does. It goes first, ahead of anything a
    // 'connected' listener sends: a monitor may treat the first 201 on a link apart
    // (OpenFlight ignores its Club and Name: what was picked on the monitor stands).
    this.sendPlayerInfo(sock);
    this.emit('connected', sock.remoteAddress);
    let buf = '';

    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      // Messages are bare JSON objects, possibly concatenated. Split by
      // brace depth (string-aware).
      let depth = 0, startIdx = -1, inStr = false, esc = false;
      for (let i = 0; i < buf.length; i++) {
        const c = buf[i];
        if (esc) { esc = false; continue; }
        if (inStr) {
          if (c === '\\') esc = true;
          else if (c === '"') inStr = false;
          continue;
        }
        if (c === '"') { inStr = true; continue; }
        if (c === '{') { if (depth === 0) startIdx = i; depth++; }
        else if (c === '}') {
          depth--;
          if (depth === 0 && startIdx >= 0) {
            const raw = buf.slice(startIdx, i + 1);
            try { this._onMessage(sock, JSON.parse(raw)); }
            catch (e) { this._send(sock, { Code: 501, Message: 'Bad JSON: ' + e.message }); }
            buf = buf.slice(i + 1);
            i = -1; startIdx = -1;
          }
        }
      }
      if (buf.length > 65536) buf = ''; // safety: drop runaway garbage
    });

    const drop = () => {
      this.clients.delete(sock);
      this._monitorClubs.delete(sock);
      this._monitorPlayers.delete(sock);
      this.emit('disconnected');
    };
    sock.on('close', drop);
    sock.on('error', drop);
  }

  _onMessage(sock, msg) {
    // the player first: a shot that names a new player is that player's shot
    this._noteMonitorPlayer(sock, msg.PlayerName);
    this._noteMonitorClub(sock, msg.ClubName);
    const opts = msg.ShotDataOptions || {};
    if (opts.IsHeartBeat) {
      this._send(sock, { Code: 200, Message: 'Heartbeat OK' });
      this.emit('heartbeat', msg);
      return;
    }
    if (opts.ContainsBallData && msg.BallData) {
      this._send(sock, { Code: 200, Message: 'Shot received successfully' });
      if (this._isResend(msg)) {
        this.emit('duplicate', { shotNumber: msg.ShotNumber, device: msg.DeviceID });
        return;
      }
      this.emit('shot', {
        shotNumber: msg.ShotNumber,
        device: msg.DeviceID,
        units: msg.Units || 'Yards',
        ball: msg.BallData,   // Speed mph, SpinAxis, TotalSpin, BackSpin, SideSpin, HLA, VLA
        club: opts.ContainsClubData ? msg.ClubData : null,
        clubName: msg.ClubName || null,   // club TYPE from the bridge (e.g. "DRIVER")
      });
      return;
    }
    // status-only message (monitor ready / ball detected)
    this._send(sock, { Code: 200, Message: 'OK' });
    this.emit('status', {
      ready: !!opts.LaunchMonitorIsReady,
      ballDetected: !!opts.LaunchMonitorBallDetected,
    });
  }

  // A launch monitor that names its club (OpenFlight sends ClubName with heartbeats and
  // shots, as a GSPro code) leads: the first club it names on a link, and every change
  // after, is the club here too. The club and the player are picked on the monitor, so
  // when a link starts the monitor's stand, not the greeting's: a game just started
  // would otherwise greet the monitor back to Driver. (OpenFlight ignores Club and Name
  // in our greeting. A monitor that takes them from it says so with its next
  // heartbeat, a change like any other, and that is followed too.) Nothing is ever sent
  // back for a name the monitor gave, so the two cannot answer each other for ever.
  _noteMonitorClub(sock, name) {
    if (typeof name !== 'string' || !name.trim()) return;
    const club = name.trim().toUpperCase();
    const before = this._monitorClubs.get(sock);
    this._monitorClubs.set(sock, club);
    if (before !== club) this.emit('club', club);
  }

  // The same for the player (OpenFlight sends PlayerName, its active profile, beside
  // ClubName): 'player' carries the name, the socket, and the name that link had before
  // (null: this is its first). Names compare without case.
  _noteMonitorPlayer(sock, value) {
    const name = playerName(value);
    if (!name) return;
    const before = this._monitorPlayers.get(sock);
    this._monitorPlayers.set(sock, name);
    if (before === undefined || before.toLowerCase() !== name.toLowerCase()) this.emit('player', name, sock, before ?? null);
  }

  _isResend(msg, now = Date.now()) {
    const n = Number(msg.ShotNumber);
    if (!Number.isFinite(n) || n <= 0) return false;   // unnumbered shots can't be told apart
    const key = JSON.stringify([msg.DeviceID ?? null, n, msg.BallData]);
    const last = this._lastShot;
    this._lastShot = { key, at: now };
    return !!last && last.key === key && now - last.at <= RESEND_WINDOW_MS;
  }

  _send(sock, obj) {
    // Place: which computer this game is on, so the monitor's screen can say which game
    // it is feeding (another field GSPro never sends and its clients ignore).
    const named = this.place ? { ...obj, Simulator: SIMULATOR_NAME, Place: this.place } : { ...obj, Simulator: SIMULATOR_NAME };
    try { sock.write(JSON.stringify(named)); } catch (_) { /* client gone */ }
  }

  // The greeting carries the whole player (handedness, club, distance, and the name
  // when there is one). Later updates carry only what changed: the club and the name
  // are commands, not state to repeat. A launch monitor that changes club on its own
  // side (OpenFlight's Change Club) applies the Club field of every 201, so re-sending
  // ours with each post-shot distance update snapped it back to Driver after every
  // shot; a 201 without Name likewise leaves the monitor's player alone.
  sendPlayerInfo(sock, fields = null) {
    const player = fields ? { Handed: this.player.Handed, ...fields } : this.player;
    const msg = { Code: 201, Message: 'GSPro Player Information', Player: player };
    if (sock) this._send(sock, msg);
    else for (const s of this.clients) this._send(s, msg);
  }

  setPlayer(patch) {
    Object.assign(this.player, patch);
    this.sendPlayerInfo(null, patch);
  }

  // A club the monitor chose: the next greeting carries it, and nothing is sent now
  // (the monitor already has it).
  rememberClub(code) {
    this.player.Club = code;
  }

  // A club picked here (lib/club-pick.js), sent to the monitor at once. One the player
  // picked by hand carries ClubPickedBy "player": a monitor that picks clubs itself
  // (OpenFlight) follows only those, never the game's own picks (garage 2026-12-01:
  // auto club moved a 6-iron session to driver, then 5-iron). The mark is for this
  // message only; the greeting carries the club alone.
  playClub(code, { byPlayer = false } = {}) {
    this.player.Club = code;
    this.sendPlayerInfo(null, byPlayer ? { Club: code, ClubPickedBy: 'player' } : { Club: code });
  }

  // Whether a monitor on the link picks the club: it has named one (ClubName, as
  // OpenFlight sends with its heartbeats and shots). Its link going down ends that.
  get monitorPicksClub() {
    return this._monitorClubs.size > 0;
  }

  // The active player's name (null: nobody named). It rides every greeting as
  // Player.Name, and is sent once, on its own, when it changes here. True when sent.
  setPlayerName(value) {
    const name = playerName(value);
    if (!name) { delete this.player.Name; return false; }
    if (this.player.Name === name) return false;
    this.setPlayer({ Name: name });
    return true;
  }

  // A player the monitor chose: the next greeting carries the name, and nothing is sent
  // now (the monitor already has it).
  rememberPlayerName(value) {
    const name = playerName(value);
    if (name) this.player.Name = name;
    else delete this.player.Name;
  }

  get clientCount() { return this.clients.size; }
}

// GSPro Open Connect club codes are type-first ("I5", "W3", "H3"). The UI shows golfer
// labels ("5i", "3W", "3H"); a launch monitor that maps codes (e.g. OpenFlight) reads
// a label as an unknown club, so normalise anything we are handed before sending it.
function toOpenConnectClub(club) {
  const s = String(club || '').trim().toUpperCase();
  if (!s) return 'DR';
  const m = /^(\d{1,2})([IWH])$/.exec(s);
  return m ? m[2] + m[1] : s;
}

module.exports = { OpenConnectServer, SIMULATOR_NAME, MAX_PLAYER_NAME, playerName, toOpenConnectClub };
