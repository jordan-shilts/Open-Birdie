// Aiming by the target: the player puts the target (where the shot is predicted to stop)
// on a spot, on the overhead map or in the 3D view, and the aim turns so the shot goes
// there. The prediction carries the player's own start line (their sand wedge starts a
// few degrees right, say), so the aim is not the spot's direction: it is the spot's
// direction less that push. Without this the crosshair landed beside the finger, by as
// much as the player's push (10 yd at 140 yd for a 4 degree push). Pure: unit-tested
// (test/aim-target.test.mjs).
//
// Sim coordinates: metres, x east, y north; headings clockwise from north (degrees).

export const AIM_LIMIT_DEG = 30;   // the aim control's range either side of the line

// heading from a to b, degrees clockwise from north
export function headingDeg(a, b) {
  return Math.atan2(b.x - a.x, b.y - a.y) * 180 / Math.PI;
}

// an angle folded into (-180, 180]
export function wrapDeg(d) {
  let w = ((d + 180) % 360 + 360) % 360 - 180;
  if (w === -180) w = 180;
  return w;
}

// How far right of its aim a prediction stops (degrees, + right): the player's push (or
// pull), wind and shape included. aimDeg: the heading the prediction was made for (its
// own aimDeg: the aim on screen may have moved on since). 0 without one to read.
export function pushDeg({ ball, rest, aimDeg }) {
  if (!ball || !rest || !Number.isFinite(aimDeg) || Math.hypot(rest.x - ball.x, rest.y - ball.y) < 1) return 0;
  return wrapDeg(headingDeg(ball, rest) - aimDeg);
}

// The aim offset (degrees from the default line, + right, to the half degree, within
// the control's range) that sends the shot to `target` ({x, y}). ball {x, y}; baseDeg:
// the default line's heading; push: pushDeg() for the swing (read once, when the drag
// starts, so the aim doesn't chase a prediction still on its way). Null for a target
// on the ball or behind it.
export function aimForTarget({ ball, baseDeg, target, push = 0 }) {
  if (!ball || !target || !Number.isFinite(baseDeg)) return null;
  if (Math.hypot(target.x - ball.x, target.y - ball.y) < 1) return null;
  const off = wrapDeg(headingDeg(ball, target) - baseDeg);
  if (Math.abs(off) > 90) return null;
  const aim = off - (push || 0);
  return Math.max(-AIM_LIMIT_DEG, Math.min(AIM_LIMIT_DEG, Math.round(aim * 2) / 2)) || 0;   // never -0
}
