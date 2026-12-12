// Lining up in 3D: yardage arcs draped on the ground ahead of the ball (labelled),
// the club's predicted flight as a dashed gold arc, its roll as a dotted line, the
// ~2-sigma landing zone as a soft gold patch on the terrain, and two markers, as the
// overhead map has them: the target, a crosshair where the shot stops with how far it
// goes, and the pin, its distance over the flag; plus a small front–back tag over each
// bunker and water hazard the club can reach. Round the green (a chip or a putt) it draws bare: the line, a small landing
// ring and the roll, with the cup ringed and its distance over the flag. Lines are
// camera-facing ribbons a fixed number of pixels wide, so they read the same at 20 m and
// 250 m. Unlit, no shadows, a handful of draw calls.
import * as THREE from 'three';

const YD = 0.9144;
// Labels are placed in this order each frame and a later one that would overlap an
// earlier one stays hidden: the prediction's, then the hazards', then the arcs'.
const LABEL_RANK = { cup: 0, pin: 0, pred: 0, haz: 1, arc: 2 };
const LABEL_HALF_W = { cup: 30, pin: 30, pred: 36, haz: 34, arc: 22 };   // px, for the overlap test
const POLE_M = 2.3;   // the pin's pole at scale 1 (pin-flag.js); its flag is about a third as wide

const LINE_VERT = /* glsl */`
  uniform float uPxWorld;   // world metres per pixel at 1 m (2 tan(fov/2) / viewport h)
  uniform float uPx;        // width in pixels
  attribute vec3 aDir;
  attribute float aSide;
  attribute float aS;       // metres along the line (dashes)
  varying float vSide;
  varying float vS;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec3 toCam = cameraPosition - wp.xyz;
    float dist = length(toCam);
    vec3 side = cross(aDir, toCam / max(dist, 1e-4));
    float sl = length(side);
    side = sl > 1e-4 ? side / sl : vec3(1.0, 0.0, 0.0);
    wp.xyz += side * aSide * dist * uPxWorld * uPx * 0.5;
    vSide = aSide;
    vS = aS;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
const LINE_FRAG = /* glsl */`
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform vec2 uDash;       // dash, gap (m); x = 0: solid
  uniform float uFadeFrom;  // metres along: fade in over the first few metres
  varying float vSide;
  varying float vS;
  void main() {
    float e = 1.0 - abs(vSide);
    float a = smoothstep(0.0, 0.5, e) * uAlpha * smoothstep(0.0, uFadeFrom, vS);
    if (uDash.x > 0.0 && mod(vS, uDash.x + uDash.y) > uDash.x) discard;
    gl_FragColor = vec4(uColor * a, a);
  }`;

function lineMesh(points, { color, alpha = 1, px = 3, dash = [0, 0], fadeFrom = 0.001, order = 10, depthTest = true }) {
  const n = points.length;
  const pos = new Float32Array(n * 6), dir = new Float32Array(n * 6), side = new Float32Array(n * 2), s = new Float32Array(n * 2);
  const d = new THREE.Vector3();
  let acc = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) acc += points[i].distanceTo(points[i - 1]);
    d.subVectors(points[Math.min(n - 1, i + 1)], points[Math.max(0, i - 1)]);
    if (d.lengthSq() < 1e-10) d.set(1, 0, 0);
    d.normalize();
    for (let k = 0; k < 2; k++) {
      const j = i * 2 + k;
      pos.set([points[i].x, points[i].y, points[i].z], j * 3);
      dir.set([d.x, d.y, d.z], j * 3);
      side[j] = k ? 1 : -1;
      s[j] = acc;
    }
  }
  const idx = [];
  for (let i = 0; i < n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aDir', new THREE.BufferAttribute(dir, 3));
  g.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
  g.setAttribute('aS', new THREE.BufferAttribute(s, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  const uniforms = {
    uPxWorld: { value: 0.0015 }, uPx: { value: px },
    uColor: { value: new THREE.Color(color) }, uAlpha: { value: alpha },
    uDash: { value: new THREE.Vector2(dash[0], dash[1]) }, uFadeFrom: { value: fadeFrom },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: LINE_VERT, fragmentShader: LINE_FRAG,
    transparent: true, depthWrite: false, depthTest, fog: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = order;
  m.userData.uniforms = uniforms;
  return m;
}

const PATCH_FRAG = /* glsl */`
  uniform vec3 uColor; uniform float uAlpha;
  varying float vR;
  void main() {
    float a = uAlpha * (0.35 + 0.65 * smoothstep(1.0, 0.55, vR)) * (0.75 + 0.25 * smoothstep(0.82, 1.0, vR));
    gl_FragColor = vec4(uColor * a, a);
  }`;

// a target this close to the pin carries the one number there (the pin's goes)
const PIN_SAME_M = 6;

export class LineupFx {
  // scene: THREE.Scene; layer: the DOM label layer over the canvas; hAt(x, y) ground
  // height; V(x, y, z): sim -> three
  constructor(scene, layer, { hAt, V }) {
    this.root = new THREE.Group();
    this.root.name = 'lineupFx';
    scene.add(this.root);
    this.hAt = hAt;
    this.V = V;
    this.layer = layer;
    this.arcs = new THREE.Group();
    this.pred = new THREE.Group();
    this.cup = new THREE.Group();
    this.root.add(this.arcs, this.pred, this.cup);
    this.labels = [];       // { el, world, kind }
    this._visible = true;
    this.flag = null;
  }

  // The pin (its Object3D: at the hole, scaled up to read far off): the carry and hazard
  // labels step aside off it. With the address view framed on the hole, a par 3's carry
  // label, over a landing spot by the pin, sat right on the flag the player aims at.
  setFlag(pin) { this.flag = pin || null; }

  _clear(group, kind) {
    for (const m of [...group.children]) {
      group.remove(m);
      m.geometry.dispose();
      m.material.dispose();
    }
    this._dropLabels(kind);
  }

  _dropLabels(kind) {
    this.labels = this.labels.filter((l) => {
      if (l.kind !== kind) return true;
      l.el.remove();
      return false;
    });
  }

  _label(world, html, cls, kind) {
    const el = document.createElement('div');
    el.className = `dist-marker ${cls}`;
    el.innerHTML = html;
    el.style.display = 'none';
    this.layer.appendChild(el);
    const rank = LABEL_RANK[kind] ?? 3;
    const at = this.labels.findIndex((l) => (LABEL_RANK[l.kind] ?? 3) > rank);
    this.labels.splice(at < 0 ? this.labels.length : at, 0, { el, world, kind });
  }

  // Front and back of the bunkers and water this club can reach (yardages.mjs): a small
  // tag over each, the way a yardage book marks them. Water tags sit a little higher, as
  // the ground under a pond is its bed.
  setHazards(list = []) {
    this._dropLabels('haz');
    for (const hz of list) {
      const [x, y] = hz.at;
      const lift = hz.kind === 'water' ? 3 : 1.2;
      const txt = hz.open ? `${Math.round(hz.frontYd)}+` : `${Math.round(hz.frontYd)}<i>–</i>${Math.round(hz.backYd)}`;
      this._label(this.V(x, y, this.hAt(x, y) + lift), txt, `haz ${hz.kind}`, 'haz');
    }
  }

  // a sim-space polyline [[x, y]] draped on the ground, lifted a little
  _drape(pts, lift = 0.22) {
    return pts.map(([x, y]) => this.V(x, y, this.hAt(x, y) + lift));
  }

  // Yardage arcs ahead of the ball along the aim: every 50 y (25 y on short shots) out
  // past the pin or the club's reach, each ~±32 m wide, labelled at the right end.
  setArcs({ ball, aimDeg, reachYd }) {
    this._clear(this.arcs, 'arc');
    if (!ball || !(reachYd > 30)) return;
    const step = reachYd > 160 ? 50 : 25;
    const a0 = aimDeg * Math.PI / 180;
    for (let yd = step; yd <= reachYd + 1e-6; yd += step) {
      const r = yd * YD;
      const half = Math.min(0.42, 32 / r);
      const pts = [];
      const n = Math.max(12, Math.ceil((2 * half * r) / 1.6));
      for (let i = 0; i <= n; i++) {
        const a = a0 - half + (2 * half * i) / n;
        pts.push([ball.x + Math.sin(a) * r, ball.y + Math.cos(a) * r]);
      }
      const major = yd % 50 === 0;
      this.arcs.add(lineMesh(this._drape(pts), { color: 0xffffff, alpha: major ? 0.42 : 0.22, px: major ? 2 : 1.4, order: 9 }));
      if (major) {
        const [x, y] = pts[pts.length - 1];
        this._label(this.V(x, y, this.hAt(x, y) + 0.9), `${yd}`, 'arc', 'arc');
      }
    }
  }

  // The cup, round the green: a ring on the ground and how far it is, over the flag, so
  // the hole reads at a glance. cup: { x, y, ft } or null.
  setCup(cup) {
    this._clear(this.cup, 'cup');
    if (!cup) return;
    const ring = (r) => {
      const pts = [];
      for (let i = 0; i <= 36; i++) {
        const a = (i / 36) * Math.PI * 2;
        pts.push([cup.x + Math.cos(a) * r, cup.y + Math.sin(a) * r]);
      }
      return this._drape(pts, 0.05);
    };
    this.cup.add(lineMesh(ring(0.45), { color: 0xffffff, alpha: 0.95, px: 2.6, order: 13 }));
    this.cup.add(lineMesh(ring(0.8), { color: 0xffffff, alpha: 0.35, px: 1.6, order: 13 }));
    this._label(this.V(cup.x, cup.y, this.hAt(cup.x, cup.y) + 2.75), `${Math.round(cup.ft)}<span>ft</span>`, 'cup', 'cup');
  }

  // The predicted shot (lib/predict.js) or null. near: a chip or pitch round the green,
  // drawn bare (the line, where it lands, the roll) so the cup stays clear. pin: {x, y}
  // (sim m), for the pin marker's distance.
  setPrediction(p, { near = false, pin = null, zone = false } = {}) {
    this._clear(this.pred, 'pred');
    this._dropLabels('pin');
    this.targetShown = false;   // the target's crosshair is drawn (it can be dragged: scene.js)
    if (!p || p.isPutt || !p.path || p.path.length < 2) return;
    // The line is drawn on the ground under the ball's flight: seen from behind, an arc
    // in the air is a spike straight up the screen; on the ground it shows the curve
    // (shape and wind) into the landing zone. The side view carries the height.
    const ft = p.flightTime ?? Infinity;
    const ground = (pts, tEnd) => {
      const out = [];
      for (const q of pts) {
        if (q.t > tEnd + 1e-6) break;
        const last = out[out.length - 1];
        if (!last || Math.hypot(q.x - last[0], q.y - last[1]) >= 1.2) out.push([q.x, q.y]);
      }
      return out;
    };
    const flight = ground(p.path, ft);
    const roll = p.path.filter((q) => q.t >= ft - 1e-6).map((q) => [q.x, q.y]);
    // calm-air ghost, when the conditions move the ball
    const std = p.standard && p.standard.path;
    if (!near && std && std.length > 1 && Math.abs((p.standard.carryYd ?? p.carryYd) - p.carryYd) + Math.abs((p.standard.offlineYd ?? p.offlineYd) - p.offlineYd) > 2) {
      const sp = ground(std, p.standard.flightTime ?? Infinity);
      if (sp.length > 1) this.pred.add(lineMesh(this._drape(sp, 0.2), { color: 0xffffff, alpha: 0.5, px: 2, dash: [1.4, 2.4], fadeFrom: 3, order: 10 }));
    }
    if (flight.length > 1) {
      const pts = this._drape(flight, 0.24);
      if (!near) this.pred.add(lineMesh(pts, { color: 0xffb81a, alpha: 0.32, px: 8, fadeFrom: 3, order: 11 }));
      this.pred.add(lineMesh(pts, { color: 0xffe27a, alpha: near ? 0.85 : 1, px: near ? 2.2 : 3, dash: near ? [0.9, 0.7] : [3.2, 2.2], fadeFrom: near ? 0.6 : 3, order: 12 }));
    }
    if (roll.length > 1) this.pred.add(lineMesh(this._drape(roll, 0.18), { color: 0xffd21f, alpha: near ? 0.8 : 0.95, px: near ? 2.4 : 3.2, dash: [0.5, 1.4], order: 12 }));
    // landing zone: a soft gold patch inside the dispersion outline, draped on the ground
    // (not round the green, where it would sit on the cup). Only with yardage details on:
    // a wide one (a long club, a generous band) lay across ponds and banks as an orange
    // slab in front of the shot, and the target's crosshair already marks the landing.
    const outline = zone && !near && p.dispersion && p.dispersion.land;
    // (no outline round it: the target's crosshair is the mark there)
    if (p.land && outline && outline.length >= 6) this.pred.add(this._patch(p.land, outline));
    if (near && p.land) {
      // round the green: a small gold ring where it lands (the white ring is the cup's)
      const pts = [];
      for (let i = 0; i <= 28; i++) {
        const a = (i / 28) * Math.PI * 2;
        pts.push([p.land.x + Math.cos(a) * 0.6, p.land.y + Math.sin(a) * 0.6]);
      }
      this.pred.add(lineMesh(this._drape(pts, 0.14), { color: 0xffd21f, alpha: 0.95, px: 2, order: 13 }));
    }
    if (near) return;
    // the target: a crosshair where the shot stops, as the map marks it, and how far
    if (p.rest) {
      const R = 3.5, { x, y } = p.rest;
      const ring = [];
      for (let i = 0; i <= 40; i++) {
        const a = (i / 40) * Math.PI * 2;
        ring.push([x + Math.cos(a) * R, y + Math.sin(a) * R]);
      }
      this.pred.add(lineMesh(this._drape(ring, 0.12), { color: 0xffffff, alpha: 0.95, px: 2.6, order: 13 }));
      for (const k of [1, 3, 5, 7]) {
        const a = (k * Math.PI) / 4;
        const tick = [[x + Math.cos(a) * R * 0.45, y + Math.sin(a) * R * 0.45], [x + Math.cos(a) * R * 0.95, y + Math.sin(a) * R * 0.95]];
        this.pred.add(lineMesh(this._drape(tick, 0.12), { color: 0xffffff, alpha: 0.95, px: 2.2, order: 13 }));
      }
      this._label(this.V(x, y, this.hAt(x, y) + 3.2), `${Math.round(p.totalYd)}<span>y</span>`, 'target', 'pred');
      this.targetShown = true;
    }
    // the pin: its distance from the ball, over the flag (placed each frame, update()).
    // Not when the target is at the pin: one number there, not 137 and 136 side by side.
    if (pin && p.path.length) {
      const b0 = p.path[0];
      const yd = Math.hypot(pin.x - b0.x, pin.y - b0.y) / YD;
      const onPin = p.rest && Math.hypot(pin.x - p.rest.x, pin.y - p.rest.y) < PIN_SAME_M;
      if (!onPin) this._label(new THREE.Vector3(), `${Math.round(yd)}<span>y</span>`, 'pin', 'pin');
    }
  }

  _patch(center, outline) {
    const rings = 5, segs = 48;
    const pos = [], rr = [], idx = [];
    const at = (u) => {   // outline point at fraction u around (linear between samples)
      const f = u * outline.length, i = Math.floor(f) % outline.length, j = (i + 1) % outline.length, t = f - Math.floor(f);
      return [outline[i].x + (outline[j].x - outline[i].x) * t, outline[i].y + (outline[j].y - outline[i].y) * t];
    };
    const push = (x, y, r) => { const v = this.V(x, y, this.hAt(x, y) + 0.12); pos.push(v.x, v.y, v.z); rr.push(r); };
    push(center.x, center.y, 0);
    for (let k = 1; k <= rings; k++) {
      const f = k / rings;
      for (let s = 0; s < segs; s++) {
        const [ox, oy] = at(s / segs);
        push(center.x + (ox - center.x) * f, center.y + (oy - center.y) * f, f);
      }
    }
    for (let s = 0; s < segs; s++) idx.push(0, 1 + s, 1 + ((s + 1) % segs));
    for (let k = 1; k < rings; k++) {
      const a0 = 1 + (k - 1) * segs, b0 = 1 + k * segs;
      for (let s = 0; s < segs; s++) {
        const s1 = (s + 1) % segs;
        idx.push(a0 + s, b0 + s, b0 + s1, a0 + s, b0 + s1, a0 + s1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aR', new THREE.Float32BufferAttribute(rr, 1));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(0xffc21a) }, uAlpha: { value: 0.3 } },
      vertexShader: 'attribute float aR; varying float vR; void main(){ vR = aR; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: PATCH_FRAG,
      transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    const m = new THREE.Mesh(g, mat);
    m.frustumCulled = false;
    m.renderOrder = 8;
    return m;
  }

  // per frame: pixel widths for this camera, visibility, labels projected to the screen
  update(camera, container, visible) {
    if (visible !== this._visible) { this._visible = visible; this.root.visible = visible; }
    const w = container.clientWidth, h = container.clientHeight;
    const pxWorld = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / Math.max(1, h);
    for (const g of [this.arcs, this.pred, this.cup]) for (const m of g.children) if (m.material.uniforms?.uPxWorld) m.material.uniforms.uPxWorld.value = pxWorld;
    const v = new THREE.Vector3();
    const shown = [];
    // the flag on screen: its pole from the cup to the top, with room for the flag either side
    let flag = null;
    if (visible && this.flag?.visible) {
      v.copy(this.flag.position).project(camera);
      if (v.z < 1) {
        const fx = (v.x * 0.5 + 0.5) * w, fy = (-v.y * 0.5 + 0.5) * h;
        v.copy(this.flag.position); v.y += POLE_M * (this.flag.scale.y || 1); v.project(camera);
        const ty = (-v.y * 0.5 + 0.5) * h;
        const fw = Math.max(5, (fy - ty) * 0.34);
        flag = { x0: fx - fw - 6, x1: fx + fw + 6, y0: ty - 6, y1: fy + 2, cx: fx };
      }
    }
    for (const l of this.labels) {
      if (!visible) { l.el.style.display = 'none'; continue; }
      if (l.kind === 'pin') {
        // over the flag, at the top of its pole as drawn (the pin grows with distance)
        if (!this.flag?.visible) { l.el.style.display = 'none'; continue; }
        l.world.copy(this.flag.position);
        l.world.y += POLE_M * 1.08 * (this.flag.scale.y || 1);
      }
      v.copy(l.world).project(camera);
      let sx = (v.x * 0.5 + 0.5) * w;
      const sy = (-v.y * 0.5 + 0.5) * h;
      let ok = !(v.z > 1 || sx < 8 || sx > w - 8 || sy < 60 || sy > h - 8);
      const hw = LABEL_HALF_W[l.kind] ?? 24;
      let y = sy;
      if (ok && l.kind !== 'pred' && l.kind !== 'cup' && l.kind !== 'pin') {
        // an arc number just gives way; a hazard tag stacks above what it would cover
        // (from the tee, bunkers past the landing sit right behind the carry label)
        ok = false;
        for (const dy of l.kind === 'haz' ? [0, -24, -48] : [0]) {
          if (shown.some((p) => Math.abs(sy + dy - p.y) < 22 && Math.abs(sx - p.x) < hw + p.hw)) continue;
          y = sy + dy; ok = true; break;
        }
      }
      if (!ok) { l.el.style.display = 'none'; continue; }
      // off the flag: to the side of it the label already leans (its pointer goes; it
      // would point at the flag, not the spot)
      let aside = false;
      if (flag && (l.kind === 'pred' || l.kind === 'haz') && sx + hw > flag.x0 && sx - hw < flag.x1 && y > flag.y0 && y - 30 < flag.y1) {
        sx = sx < flag.cx ? flag.x0 - hw : flag.x1 + hw;
        aside = true;
      }
      l.el.classList.toggle('aside', aside);
      shown.push({ x: sx, y, hw });
      l.el.style.display = '';
      l.el.style.transform = `translate(-50%,-100%) translate(${sx.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
  }

  dispose() {
    this._clear(this.arcs, 'arc');
    this._clear(this.pred, 'pred');
    this._clear(this.cup, 'cup');
    this._dropLabels('haz');
    this._dropLabels('pin');
    this.root.parent?.remove(this.root);
  }
}
