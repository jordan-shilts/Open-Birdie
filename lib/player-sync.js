'use strict';
// Who is playing, kept the same in three places: the roster (lib/leagues.js, its active
// player), the game (game.player, and game.bag: that player's own bag, lib/bag.js) and
// the launch monitor (lib/openconnect.js).
//
// Game -> monitor: the active player's name is Player.Name of the greeting, and is sent
// once, on its own, whenever the active player changes here (the UI, /api/players/active,
// a league round). Monitor -> game: the monitor names its player (PlayerName) with its
// heartbeats and shots. The first name on a link, and every change of it after, is the
// player picked on the monitor: the game follows, adding the player when the roster has
// nobody of that name, and sends nothing back. So neither side ever answers the other's
// change with a message of its own, whatever order the two arrive in; when both change
// at once the later one stands on both.
//
// The first player ever added to an empty roster owns bag.json, the shots hit before
// the game knew players (lib/leagues.js ownerId). With the monitor naming its player
// as a link starts, that is whoever is hitting.
//
// A league round belongs to its player: a monitor that switches away from them during
// the round is told that player's name again instead, once, and the round goes on.

const { initials } = require('./leagues');

function createPlayerSync({ leagues, game, oc, bags, broadcast = () => {}, log = console }) {
  // The game's player and bag from the roster's active player. fromMonitor: the monitor
  // made the change, so it is not told.
  function apply({ fromMonitor = false } = {}) {
    const p = leagues.activePlayer;
    game.player = p ? { id: p.id, name: p.name, initials: initials(p.name), handicap: p.handicap } : null;
    const bag = bags.bagOf(p ? p.id : null);
    if (game.bag !== bag) {
      game.bag = bag;
      const player = p ? p.id : null;
      // every prediction changes with the bag: say so once its history is in
      bag.ready.then(() => { if (game.bag === bag) broadcast('bag', { switched: true, player, total: bag.total }); });
    }
    if (fromMonitor) oc.rememberPlayerName(p ? p.name : null);
    else oc.setPlayerName(p ? p.name : null);
    return game.player;
  }

  // The monitor on `sock` names the player `name` (`before`: the name it had until
  // now; null when this is the first on its link). True when the game's player changed.
  function fromMonitor(name, sock = null, before = null) {
    try {
      let p = leagues.playerNamed(name);
      const round = game.leagueRound;
      if (round && (!p || p.id !== round.playerId)) {
        const held = leagues.player(round.playerId);
        const stay = held ? held.name : round.playerName;
        log.log(`[OC] ${name} picked on the launch monitor, but ${stay} is playing a league round: the monitor is sent back to ${stay}`);
        oc.sendPlayerInfo(sock, { Name: stay });
        return false;
      }
      const active = leagues.activePlayer;
      if (p && active && p.id === active.id) return false;   // the one already playing
      if (!p) {
        // Nobody on the roster, and the monitor had another player until now (the
        // roster was emptied since): that player has been hitting into bag.json, so
        // they go on first and it stays theirs.
        if (!active && before && !leagues.playerNamed(before)) leagues.addPlayer({ name: before });
        p = leagues.addPlayer({ name });
      }
      leagues.setActivePlayer(p.id);
      apply({ fromMonitor: true });
      log.log(`[OC] player picked on the launch monitor: ${p.name}`);
      broadcast('state', game.state());
      broadcast('leagues', leagues.state());
      return true;
    } catch (error) {
      log.warn(`[OC] could not follow the launch monitor's player: ${error.message}`);
      return false;
    }
  }

  return { apply, fromMonitor };
}

module.exports = { createPlayerSync };
