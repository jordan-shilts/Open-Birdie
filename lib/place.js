'use strict';
// Where this game is running, in a word or two, for the people looking at it: the same
// build runs on the Mac and on the launch monitor's own computer, and from the mat the
// two look alike. BIRDIE_PLACE names it ("Mac", "Pi"); unset, a Mac says "Mac", a
// Windows PC "PC", anything else its host name. Shown beside the monitor status on the
// page and in the browser tab, and sent to the launch monitor with every reply (the
// Place field, lib/openconnect.js) so its screen can say which game it is feeding.

const os = require('os');

const MAX_PLACE = 24;

function cleanPlace(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_PLACE).trim() : '';
}

function placeName(env = process.env, system = os) {
  const named = cleanPlace(env.BIRDIE_PLACE);
  if (named) return named;
  const platform = system.platform();
  if (platform === 'darwin') return 'Mac';
  if (platform === 'win32') return 'PC';
  return cleanPlace(String(system.hostname() || '').replace(/\.local$/i, '')) || 'this computer';
}

module.exports = { placeName, cleanPlace, MAX_PLACE };
