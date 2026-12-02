'use strict';
// What a club picked in the game (POST /api/club) does.
//
// With a launch monitor that names its club on the link (OpenFlight), the player picks
// clubs there. Garage 2026-12-01: the player hit a 6-iron all session; the auto club
// picked a club for the distance at each new lie and sent it over, so the monitor went
// to driver, then 5-iron, and 16 of 17 shots were tagged with the wrong club. So the game's
// own picks (the auto club, the club a session's first lie starts on) change nothing
// while such a monitor is on the link, here or there. A club the player picked by hand
// in the game ({by: 'player'}) still goes to the monitor, marked so it follows.

const { toOpenConnectClub } = require('./openconnect');

function pickClub({ game, oc }, body = {}) {
  const byPlayer = body.by === 'player';
  if (!byPlayer && oc.monitorPicksClub) {
    return { ok: true, selectedClub: game.selectedClub, kept: 'launch monitor' };
  }
  oc.playClub(toOpenConnectClub(body.club), { byPlayer });
  return { ok: true, selectedClub: game.setSelectedClub(body.club) };
}

module.exports = { pickClub };
