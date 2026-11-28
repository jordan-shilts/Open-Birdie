'use strict';
// Where the game says it is running (lib/place.js), on the page and to the launch monitor.
const test = require('node:test');
const assert = require('node:assert');
const net = require('net');
const { placeName, MAX_PLACE } = require('../lib/place');
const { OpenConnectServer } = require('../lib/openconnect');

const system = (platform, hostname = 'box') => ({ platform: () => platform, hostname: () => hostname });

test('BIRDIE_PLACE names the place', () => {
  assert.strictEqual(placeName({ BIRDIE_PLACE: '  Pi  ' }, system('linux')), 'Pi');
  assert.strictEqual(placeName({ BIRDIE_PLACE: 'Mac   (for PC)' }, system('darwin')), 'Mac (for PC)');
});

test('unnamed, a Mac says Mac, a Windows PC says PC, anything else its host name', () => {
  assert.strictEqual(placeName({}, system('darwin', 'Jordans-MacBook-Pro-2.local')), 'Mac');
  assert.strictEqual(placeName({}, system('win32', 'SIM-PC')), 'PC');
  assert.strictEqual(placeName({}, system('linux', 'openflight.local')), 'openflight');
  assert.strictEqual(placeName({ BIRDIE_PLACE: '   ' }, system('linux', '')), 'this computer');
});

test('a long name is cut to fit the badge', () => {
  assert.strictEqual(placeName({ BIRDIE_PLACE: 'x'.repeat(80) }, system('linux')).length, MAX_PLACE);
});

async function firstReply(t, oc) {
  oc.start();
  await new Promise((resolve) => oc.server.once('listening', resolve));
  t.after(() => oc.server.close());
  const sock = net.connect(oc.server.address().port, '127.0.0.1');
  t.after(() => sock.destroy());
  const chunk = await new Promise((resolve, reject) => { sock.once('data', resolve); sock.once('error', reject); });
  return JSON.parse(chunk.toString('utf8'));
}

test('every reply to the launch monitor says where the game runs', async (t) => {
  const oc = new OpenConnectServer(0);
  oc.place = 'Mac';
  const greeting = await firstReply(t, oc);
  assert.strictEqual(greeting.Simulator, 'Open-Birdie');
  assert.strictEqual(greeting.Place, 'Mac');
});

test('with no place set the reply is as before', async (t) => {
  const greeting = await firstReply(t, new OpenConnectServer(0));
  assert.strictEqual(greeting.Simulator, 'Open-Birdie');
  assert.ok(!('Place' in greeting));
});
