// Play-framing predicate + gameplay-UI readability scales.
//
// Gameplay/debug UI (the dashed aim line; the distance-inflated pin) is
// an ADDRESS-VIEW aid. It must not leak into survey/overview/beauty framings —
// a dashed line or a 26x golf ball hovering over the course reads as a GIS
// viewer with its debug layer on. These pure helpers are the single source of
// truth for "is this a play framing", shared by scene.js and its unit test.
//
//   camMode: 'idle' (orbit ball at address) | 'static' (shot tracer, frozen cam)
//            | 'free' (course-creator fly / overview / beauty)
//   anim:    truthy while a shot replay is animating

export const isPlayFraming = (camMode, anim) => camMode === 'idle' && !anim;

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

// The ball is drawn at its true size (BALL_RADIUS_M: 42.7 mm across) wherever that
// reads, and never smaller on screen than MIN_BALL_VIEW of the view's height at address
// and through a shot's replay, so it can be found at range: ~3.5 px on a 720-line view,
// ~5.5 on 1080. That floor only lifts it once it is ~8 m off (58 degree lens); up close
// it is the real thing. Survey/overview/beauty framings draw it true size, no floor.
//   tanHalfFov: tan of half the camera's vertical field of view (zoom included)
export const BALL_RADIUS_M = 0.02135;
export const MIN_BALL_VIEW = 0.005;
const TAN_HALF_58 = Math.tan(29 * Math.PI / 180);
export const ballReadScale = (dist, camMode, anim, tanHalfFov = TAN_HALF_58) =>
  camMode === 'idle' || camMode === 'static'
    ? Math.max(1, (MIN_BALL_VIEW * dist * tanHalfFov) / BALL_RADIUS_M)
    : 1;

export const pinReadScale = (dist, camMode, anim) =>
  isPlayFraming(camMode, anim) ? clamp(dist * 0.013, 1, 6) : 1;
