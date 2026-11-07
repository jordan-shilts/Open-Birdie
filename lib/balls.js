'use strict';
// The ball a golfer is hitting (lib/golfers.js profile -> lib/gear-catalog.js) and how
// it flies.
//
// A golf ball (any conforming model) and a range ball fly on the standard air model
// (lib/physics.js, fitted to a Pro V1): the launch monitor measures what they come off
// the club with, which is where the models differ. A foam, perforated or toy plastic
// ball flies on its own numbers, `physics` below, handed to lib/physics.js as opts.ball:
//
//   massKg, radiusM  the ball's: measured by the golfer when they enter them, else the
//                    kind's typical ones (foam 4.5-10 g, ~42 mm; perforated 7.3 g, 43 mm,
//                    Decathlon's; a toy set's hard ball: no published figure, 12 g and
//                    42 mm until weighed)
//   cd               a constant drag coefficient: a smooth sphere's ~0.47 at the Reynolds
//                    numbers these balls fly at (NASA Glenn, "shape effects on drag");
//                    holes add drag, so a perforated ball 0.55 (an estimate: wind-tunnel
//                    work on Wiffle balls publishes forces, not a Cd)
//   clScale          the golf ball's lift curve scaled down: no dimples, little Magnus lift
//                    (an estimate)
//
// These light balls hit their terminal speed fast (a 5 g ball with Cd 0.5: ~10 m/s,
// against ~45 m/s for a golf ball), which is why they die in the air.

const { ballById } = require('./gear-catalog');

const KIND = Object.freeze({
  golf: { label: 'Golf ball', toy: false },
  range: { label: 'Range ball', toy: false },
  foam: { label: 'Foam ball', toy: true, massG: 7, diamMm: 42, cd: 0.5, clScale: 0.25, e: 0.45 },
  wiffle: { label: 'Plastic ball with holes', toy: true, massG: 7.3, diamMm: 43, cd: 0.55, clScale: 0.2, e: 0.6 },
  plastic: { label: 'Hard plastic ball', toy: true, massG: 12, diamMm: 42, cd: 0.47, clScale: 0.2, e: 0.7 },
});
const GOLF = Object.freeze({ name: 'Golf ball', kind: 'golf', toy: false, physics: null, id: null });

// The golfer's ball, resolved: { id, name, kind, toy, physics (null: the golf ball's),
// massG, diamMm, e (its restitution off a club face, for lib/junior.js), estimated:
// [which numbers are typical rather than measured], compression, cover }.
function resolveBall(spec) {
  if (!spec) return GOLF;
  let base = null, custom = null;
  if (spec.id) base = ballById(spec.id);
  if (spec.custom) custom = spec.custom;
  if (!base && !custom) return GOLF;
  const kind = (custom && custom.kind) || base.kind || 'golf';
  const k = KIND[kind] || KIND.golf;
  const name = custom ? custom.name : base.kind === 'golf' ? `${base.make} ${base.model}` : base.model;
  if (!k.toy) {
    return { id: base ? base.id : null, name, kind, toy: false, physics: null,
      compression: base?.compression ?? null, cover: base?.cover || null, pieces: base?.pieces ?? null };
  }
  const estimated = [];
  const massG = (custom && custom.massG) || (base && base.massG) || (estimated.push('weight'), k.massG);
  const diamMm = (custom && custom.diamMm) || (base && base.diamMm) || (estimated.push('size'), k.diamMm);
  const surface = custom?.surface || (kind === 'wiffle' ? 'holes' : 'smooth');
  const cd = surface === 'holes' ? KIND.wiffle.cd : surface === 'dimpled' ? 0.3 : k.cd;
  return {
    id: base ? base.id : null, name, kind, toy: true, massG, diamMm, surface, e: k.e,
    estimated,
    physics: Object.freeze({ massKg: massG / 1000, radiusM: diamMm / 2000, cd, clScale: k.clScale }),
  };
}

module.exports = { resolveBall, BALL_KINDS: KIND, GOLF_BALL: GOLF };
