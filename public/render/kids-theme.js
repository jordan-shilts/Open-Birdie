// The kids course's look (geo.theme from lib/builtin-courses.js): a big friendly
// landmark by every hole, balloons over the first tee and the last green, and the
// power-up pick-ups (lib/powerups.js) as glowing orbs with a light beam so a child can
// see them from the tee. Low-poly shapes in bright colours, built from three.js
// primitives: nothing to download.
//
// Landmarks: { type, x, y, rot (deg, the way it faces, 0 = north, clockwise), scale }.
import * as THREE from 'three';

const DEG = Math.PI / 180;

function mat(color, { emissive = 0x000000, ei = 0, rough = 0.75, metal = 0, transparent = false, opacity = 1 } = {}) {
  return new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: ei, roughness: rough, metalness: metal, transparent, opacity });
}
function mesh(geom, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geom, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

// ---- landmarks: each built facing -z (north), its base at y = 0 ----
function dino() {
  const g = new THREE.Group();
  const skin = mat(0x5cc95c), belly = mat(0xd8f59a), spike = mat(0xff8c1a), white = mat(0xffffff), black = mat(0x111111);
  const body = mesh(new THREE.SphereGeometry(1, 20, 14), skin, 0, 6.2, 0); body.scale.set(2.6, 2.4, 4.2); g.add(body);
  const tum = mesh(new THREE.SphereGeometry(1, 16, 12), belly, 0, 5.6, -0.9); tum.scale.set(2.1, 1.9, 3.3); g.add(tum);
  const tail = mesh(new THREE.ConeGeometry(1.7, 7.5, 14), skin, 0, 5.2, 6.6); tail.rotation.x = -Math.PI / 2 - 0.25; g.add(tail);
  const neck = mesh(new THREE.CylinderGeometry(1.25, 1.7, 3.4, 14), skin, 0, 9.1, -2.6); neck.rotation.x = -0.45; g.add(neck);
  const head = mesh(new THREE.BoxGeometry(2.6, 2.2, 3.8), skin, 0, 11.2, -4.2); g.add(head);
  const jaw = mesh(new THREE.BoxGeometry(2.3, 0.8, 3.2), belly, 0, 9.9, -4.4); g.add(jaw);
  for (const s of [-1, 1]) {
    g.add(mesh(new THREE.SphereGeometry(0.45, 12, 10), white, s * 1.1, 11.9, -5.2));
    g.add(mesh(new THREE.SphereGeometry(0.22, 10, 8), black, s * 1.25, 11.95, -5.55));
    const leg = mesh(new THREE.CylinderGeometry(0.85, 1.05, 4.6, 12), skin, s * 1.5, 2.3, 0.8); g.add(leg);
    g.add(mesh(new THREE.BoxGeometry(1.6, 0.6, 2.4), skin, s * 1.5, 0.3, 0.1));
    const arm = mesh(new THREE.CylinderGeometry(0.28, 0.32, 1.8, 8), skin, s * 1.9, 7.3, -2.8); arm.rotation.x = 1.0; g.add(arm);
  }
  for (let k = 0; k < 6; k++) {
    const sp = mesh(new THREE.ConeGeometry(0.55, 1.4, 8), spike, 0, 8.4 - k * 0.35, -1.9 + k * 1.35); g.add(sp);
  }
  return g;
}

function volcanoTop() {
  // the mound is terrain (lib/builtin-courses.js MOUNDS); this is its lava and smoke (and
  // KidsTheme._volcanoSkin lays rock and lava streaks over the mound itself)
  const g = new THREE.Group();
  const lava = mesh(new THREE.CircleGeometry(7, 28), mat(0xff4500, { emissive: 0xff3300, ei: 1.6 }), 0, 0.3, 0);
  lava.rotation.x = -Math.PI / 2; lava.castShadow = false; g.add(lava);
  for (let k = 0; k < 5; k++) {
    const a = k * 1.3 + 0.4;
    const streak = mesh(new THREE.BoxGeometry(1.6, 0.25, 14), mat(0xff6a00, { emissive: 0xff4000, ei: 1.1 }), Math.sin(a) * 9, -3.2, Math.cos(a) * 9);
    streak.rotation.y = a; streak.rotation.x = 0.42; streak.castShadow = false; g.add(streak);
  }
  g.userData.smoke = [];
  const puffTex = softDot('rgba(96,92,96,1)');
  for (let k = 0; k < 8; k++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, transparent: true, depthWrite: false, opacity: 0.6 }));
    s.userData.phase = k / 7;
    g.add(s); g.userData.smoke.push(s);
  }
  return g;
}

function rocket() {
  const g = new THREE.Group();
  const white = mat(0xf4f4f8, { rough: 0.4 }), red = mat(0xe63946, { rough: 0.5 }), blue = mat(0x3a86ff, { emissive: 0x1144aa, ei: 0.4 });
  g.add(mesh(new THREE.CylinderGeometry(6, 7, 1.2, 24), mat(0x8d99ae), 0, 0.6, 0));
  g.add(mesh(new THREE.CylinderGeometry(2.4, 2.6, 16, 20), white, 0, 9.2, 0));
  g.add(mesh(new THREE.ConeGeometry(2.4, 6.5, 20), red, 0, 20.4, 0));
  g.add(mesh(new THREE.CylinderGeometry(2.62, 2.62, 1.4, 20), red, 0, 13.5, 0));
  const win = mesh(new THREE.CylinderGeometry(1.0, 1.0, 0.5, 18), blue, 0, 15.2, -2.4); win.rotation.x = Math.PI / 2; g.add(win);
  for (let k = 0; k < 3; k++) {
    const fin = mesh(new THREE.BoxGeometry(0.35, 5, 3.4), red, 0, 3.6, 0);
    fin.geometry.translate(0, 0, 3.2);
    fin.rotation.y = (k * 2 * Math.PI) / 3; g.add(fin);
  }
  const flame = mesh(new THREE.ConeGeometry(1.6, 3.2, 14), mat(0xffb703, { emissive: 0xff7b00, ei: 1.5 }), 0, 0.2, 0);
  flame.rotation.x = Math.PI; flame.castShadow = false; g.add(flame);
  g.userData.flame = flame;
  return g;
}

function castle() {
  const g = new THREE.Group();
  const stone = mat(0xe9d8f4), roof = mat(0x7b2cbf), door = mat(0x6b3e26), flag = mat(0xffd60a, { emissive: 0x664400, ei: 0.3 });
  const W = 22, D = 16;
  g.add(mesh(new THREE.BoxGeometry(W, 8, D), stone, 0, 4, 0));
  g.add(mesh(new THREE.BoxGeometry(8, 14, 8), stone, 0, 7, 0));
  g.add(mesh(new THREE.ConeGeometry(6.2, 7, 4), roof, 0, 17.5, 0)).rotation.y = Math.PI / 4;
  for (const [x, z] of [[-W / 2, -D / 2], [W / 2, -D / 2], [-W / 2, D / 2], [W / 2, D / 2]]) {
    g.add(mesh(new THREE.CylinderGeometry(2.6, 2.9, 13, 16), stone, x, 6.5, z));
    g.add(mesh(new THREE.ConeGeometry(3.3, 5.5, 16), roof, x, 15.8, z));
    g.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, 3, 6), mat(0x333333), x, 19.8, z));
    const f = mesh(new THREE.PlaneGeometry(1.8, 1.1), flag, x + 0.9, 20.6, z); f.material.side = THREE.DoubleSide; g.add(f);
  }
  for (let k = -4; k <= 4; k++) g.add(mesh(new THREE.BoxGeometry(1.2, 1.4, 1.2), stone, k * 2.4, 8.7, -D / 2));
  g.add(mesh(new THREE.BoxGeometry(4, 5.5, 0.5), door, 0, 2.75, -D / 2 - 0.2));
  return g;
}

function ship() {
  const g = new THREE.Group();
  const wood = mat(0x8b5a2b), dark = mat(0x5a3a1a), sail = mat(0xfff8e7, { rough: 0.9 }), black = mat(0x1b1b1b);
  const hull = mesh(new THREE.BoxGeometry(5.5, 3.2, 15), wood, 0, 0.9, 0); g.add(hull);
  const bow = mesh(new THREE.ConeGeometry(2.9, 4.5, 4), wood, 0, 1.0, -9.6); bow.rotation.x = -Math.PI / 2; bow.rotation.y = Math.PI / 4; bow.scale.set(1, 1, 0.7); g.add(bow);
  g.add(mesh(new THREE.BoxGeometry(5.7, 0.5, 15.2), dark, 0, 2.6, 0));
  g.add(mesh(new THREE.BoxGeometry(5, 2.2, 4), wood, 0, 3.8, 5.2));
  for (const [z, h] of [[-2.5, 13], [3.5, 10]]) {
    g.add(mesh(new THREE.CylinderGeometry(0.25, 0.3, h, 8), dark, 0, 2.5 + h / 2, z));
    const s1 = mesh(new THREE.PlaneGeometry(6.5, h * 0.42), sail, 0, 2.5 + h * 0.62, z + 0.2);
    s1.material.side = THREE.DoubleSide; g.add(s1);
  }
  const jolly = mesh(new THREE.PlaneGeometry(2.2, 1.4), black, 1.1, 16.2, -2.5); jolly.material.side = THREE.DoubleSide; g.add(jolly);
  g.userData.bob = true;
  return g;
}

function rainbow() {
  const g = new THREE.Group();
  const colors = [0xff3b30, 0xff9500, 0xffcc00, 0x34c759, 0x007aff, 0xaf52de];
  colors.forEach((c, k) => {
    const r = 19 - k * 1.15;
    const arc = mesh(new THREE.TorusGeometry(r, 0.58, 10, 64, Math.PI), mat(c, { emissive: c, ei: 0.25, rough: 0.5 }), 0, 0, 0);
    arc.castShadow = false; g.add(arc);
  });
  const cloud = mat(0xffffff, { rough: 0.95 });
  for (const s of [-1, 1]) {
    for (let k = 0; k < 5; k++) g.add(mesh(new THREE.SphereGeometry(2.4 - k * 0.2, 14, 10), cloud, s * (16 + (k % 3) * 1.8), 1 + (k % 2) * 1.4, (k - 2) * 1.6));
  }
  return g;
}

function windmill() {
  const g = new THREE.Group();
  const wall = mat(0xff8fab), cap = mat(0x5e60ce), blade = mat(0xfff3b0, { rough: 0.85 });
  g.add(mesh(new THREE.CylinderGeometry(3.2, 4.6, 13, 8), wall, 0, 6.5, 0));
  g.add(mesh(new THREE.ConeGeometry(4, 4, 8), cap, 0, 15, 0));
  g.add(mesh(new THREE.BoxGeometry(2, 3, 0.4), mat(0x6b3e26), 0, 1.5, -4.2));
  const hub = new THREE.Group(); hub.position.set(0, 12.5, -4.1);
  hub.add(mesh(new THREE.CylinderGeometry(0.7, 0.7, 1, 12), cap)).rotation.x = Math.PI / 2;
  for (let k = 0; k < 4; k++) {
    const b = mesh(new THREE.BoxGeometry(1.8, 8.5, 0.25), blade, 0, 4.5, -0.3);
    const arm = new THREE.Group(); arm.add(b); arm.rotation.z = (k * Math.PI) / 2; hub.add(arm);
  }
  g.add(hub); g.userData.blades = hub;
  return g;
}

function treasure() {
  const g = new THREE.Group();
  const wood = mat(0x9c6644), band = mat(0xffd60a, { metal: 0.6, rough: 0.35 }), gold = mat(0xffc300, { metal: 0.8, rough: 0.25, emissive: 0x553300, ei: 0.3 });
  g.add(mesh(new THREE.BoxGeometry(4.4, 2.4, 2.8), wood, 0, 1.2, 0));
  const lid = mesh(new THREE.CylinderGeometry(1.4, 1.4, 4.4, 16, 1, false, 0, Math.PI), wood, 0, 2.4, 0.0);
  lid.rotation.z = Math.PI / 2; lid.rotation.y = 0; lid.position.set(0, 2.4, 0.6); lid.rotation.x = -0.9; g.add(lid);
  for (const x of [-1.6, 1.6]) g.add(mesh(new THREE.BoxGeometry(0.35, 2.5, 2.9), band, x, 1.2, 0));
  for (let k = 0; k < 26; k++) {
    const a = k * 2.4, r = 1.2 + (k % 5) * 0.55;
    const coin = mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.12, 14), gold, Math.cos(a) * r, 0.1 + (k % 3) * 0.12, Math.sin(a) * r - 2.6);
    coin.rotation.x = (k % 4) * 0.3; g.add(coin);
  }
  g.add(mesh(new THREE.SphereGeometry(1.5, 14, 10), gold, 0, 2.5, 0)).scale.set(1.2, 0.5, 0.8);
  g.userData.sparkle = true;
  return g;
}

function flamingo() {
  const g = new THREE.Group();
  const pink = mat(0xff70a6), dark = mat(0x222222), beak = mat(0xffd166);
  const body = mesh(new THREE.SphereGeometry(1, 16, 12), pink, 0, 5.4, 0); body.scale.set(1.3, 1.1, 2.1); g.add(body);
  const neck = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 5.8, -1.6), new THREE.Vector3(0, 7.6, -2.4), new THREE.Vector3(0, 8.6, -1.2), new THREE.Vector3(0, 9.8, -1.8)]);
  g.add(mesh(new THREE.TubeGeometry(neck, 20, 0.32, 8), pink));
  g.add(mesh(new THREE.SphereGeometry(0.7, 12, 10), pink, 0, 10.1, -2.0));
  const b = mesh(new THREE.ConeGeometry(0.28, 1.2, 8), beak, 0, 9.8, -2.9); b.rotation.x = -2.2; g.add(b);
  for (const s of [-1, 1]) g.add(mesh(new THREE.SphereGeometry(0.12, 8, 6), dark, s * 0.45, 10.3, -2.4));
  g.add(mesh(new THREE.CylinderGeometry(0.12, 0.12, 4.6, 6), pink, 0.35, 2.3, 0.2));
  const knee = mesh(new THREE.CylinderGeometry(0.12, 0.12, 2.2, 6), pink, -0.35, 3.9, 0.6); knee.rotation.x = 1.1; g.add(knee);
  return g;
}

const BUILDERS = { dino, volcano: volcanoTop, rocket, castle, ship, rainbow, windmill, treasure, flamingo };

function softDot(color) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d');
  const gr = x.createRadialGradient(32, 32, 2, 32, 32, 31);
  gr.addColorStop(0, color); gr.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function emojiTexture(icon, ring) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = 'rgba(255,255,255,0.92)';
  x.beginPath(); x.arc(128, 128, 112, 0, Math.PI * 2); x.fill();
  x.lineWidth = 16; x.strokeStyle = ring; x.stroke();
  x.font = '136px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(icon, 128, 140);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// The icons match lib/powerups.js TYPES.
export const POWERUP_LOOK = Object.freeze({
  rocket: { icon: '🚀', color: '#ff5a36', label: 'Rocket Ball' },
  laser: { icon: '🎯', color: '#19c3ff', label: 'Laser Shot' },
  bounce: { icon: '🏀', color: '#ff9f1c', label: 'Super Bounce' },
  calm: { icon: '🍃', color: '#7bd389', label: 'Wind Stopper' },
  skipper: { icon: '🐸', color: '#2ec4b6', label: 'Water Skipper' },
  magnet: { icon: '🧲', color: '#e63946', label: 'Magnet Ball' },
  bigcup: { icon: '⭐', color: '#ffd60a', label: 'Giant Cup' },
});

export class KidsTheme {
  constructor(scene, V, hAt) {
    this.scene = scene; this.V = V; this.hAt = hAt;
    this.animated = [];
    this.tokenGroup = new THREE.Group();
    this.tokenGroup.name = 'powerup-tokens';
    scene.add(this.tokenGroup);
    this.tokens = new Map();   // id -> { group, orb, icon, beam, x, y, base, popT }
    this._tex = new Map();
  }

  // Landmarks and balloons into the course group (freed with the course). waterLevel(x, y):
  // the pond level there (the ship floats), else null.
  build(geo, group, waterLevel = () => null) {
    this.animated = [];
    const theme = geo.theme;
    if (!theme || theme.kind !== 'kids') return;
    for (const l of theme.landmarks || []) {
      const make = BUILDERS[l.type];
      if (!make) continue;
      const obj = make();
      const s = l.scale || 1;
      obj.scale.setScalar(s);
      let z = this.hAt(l.x, l.y);
      if (l.type === 'ship') z = waterLevel(l.x, l.y) ?? z;
      if (l.type === 'volcano') { z = this._craterFloor(l.x, l.y); group.add(this._volcanoSkin(l.x, l.y)); }
      obj.position.copy(this.V(l.x, l.y, z));
      obj.rotation.y = -(l.rot || 0) * DEG;
      obj.userData.kind = l.type; obj.userData.baseY = obj.position.y;
      group.add(obj);
      this.animated.push(obj);
    }
    // balloons: a sphere on a string, swaying
    const stringMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 });
    for (const b of theme.balloons || []) {
      const g = new THREE.Group();
      const ball = mesh(new THREE.SphereGeometry(1.3, 16, 12), mat(b.color, { rough: 0.3, emissive: b.color, ei: 0.12 }), 0, 0, 0);
      ball.scale.set(1, 1.18, 1); ball.castShadow = false; g.add(ball);
      const ground = this.hAt(b.x, b.y);
      const geom = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, -1.5, 0), new THREE.Vector3(0, -(b.z), 0)]);
      g.add(new THREE.Line(geom, stringMat));
      g.position.copy(this.V(b.x, b.y, ground + b.z));
      g.userData.kind = 'balloon'; g.userData.baseY = g.position.y; g.userData.phase = (b.x * 0.13 + b.y * 0.07) % 6.28;
      group.add(g); this.animated.push(g);
    }
    // a balloon arch over the first tee
    if (theme.arch) {
      const a = theme.arch, g = new THREE.Group();
      const colors = [0xff4d6d, 0xffb703, 0x3a86ff, 0x8ac926, 0xb5179e];
      for (let k = 0; k <= 24; k++) {
        const t = (k / 24) * Math.PI;
        const m = mesh(new THREE.SphereGeometry(0.75, 12, 10), mat(colors[k % colors.length], { rough: 0.3 }), Math.cos(t) * 7.5, Math.sin(t) * 6.5, 0);
        m.castShadow = false; g.add(m);
      }
      g.position.copy(this.V(a.x, a.y, this.hAt(a.x, a.y)));
      g.rotation.y = -(a.rot || 0) * DEG;
      group.add(g);
    }
  }

  // Rock over the volcano mound, following the ground 25 cm up (so a ball lands on what it
  // sees): dark basalt near the top fading into the grass, with five glowing lava streaks.
  _volcanoSkin(cx, cy, R = 58) {
    const rings = 22, segs = 72;
    const pos = [], col = [], idx = [];
    const rock = new THREE.Color(0x4a3b36), ash = new THREE.Color(0x7a6a5e), lava = new THREE.Color(0xff5a1a);
    const streaks = [0.4, 1.7, 2.9, 4.1, 5.3];
    for (let i = 0; i <= rings; i++) {
      const r = (i / rings) * R;
      for (let j = 0; j <= segs; j++) {
        const a = (j / segs) * Math.PI * 2;
        const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        const v = this.V(x, y, this.hAt(x, y) + 0.25);
        pos.push(v.x, v.y, v.z);
        const t = r / R;
        const c = rock.clone().lerp(ash, Math.min(1, t * 1.2));
        const near = Math.min(...streaks.map((s) => Math.abs(((a - s + Math.PI * 3) % (Math.PI * 2)) - Math.PI)));
        const w = Math.max(0, 1 - near / (0.07 + 0.05 * t)) * (1 - t) * (t > 0.12 ? 1 : 0);
        c.lerp(lava, Math.min(1, w * 1.6));
        col.push(c.r, c.g, c.b);
      }
    }
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < segs; j++) {
        const a = i * (segs + 1) + j, b = a + segs + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // the outer rings fade into the grass
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, emissive: 0x220800, emissiveIntensity: 0.6 });
    m.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n totalEmissiveRadiance += max(vec3(0.0), vColor.rgb - vec3(0.55, 0.45, 0.4)) * 2.2;');
    };
    const mesh = new THREE.Mesh(geo, m);
    mesh.receiveShadow = true;
    mesh.name = 'volcano-skin';
    return mesh;
  }

  _craterFloor(x, y) {
    // the lowest ground within 8 m of the crater's centre
    let lo = Infinity;
    for (let r = 0; r <= 8; r += 2) for (let a = 0; a < 6.28; a += 0.8) lo = Math.min(lo, this.hAt(x + Math.cos(a) * r, y + Math.sin(a) * r));
    return lo + 0.4;
  }

  // The hole's pick-ups (state.powerups.tokens): build new ones, drop collected ones
  // (popped first when `popId` names one).
  setTokens(list = [], { animatePop = true } = {}) {
    const keep = new Set(list.map((t) => t.id));
    for (const [id, t] of this.tokens) {
      if (keep.has(id)) continue;
      if (animatePop && t.popT == null) t.popT = 0;   // pop then go (update)
      else if (!animatePop) this._dropToken(id);
    }
    for (const t of list) if (!this.tokens.has(t.id)) this._addToken(t);
  }

  clearTokens() { for (const id of [...this.tokens.keys()]) this._dropToken(id); }

  _addToken(t) {
    const look = POWERUP_LOOK[t.type] || POWERUP_LOOK.rocket;
    const g = new THREE.Group();
    const color = new THREE.Color(look.color);
    const orb = new THREE.Mesh(new THREE.SphereGeometry(1.1, 20, 14),
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.9, roughness: 0.25, transparent: true, opacity: 0.9 }));
    g.add(orb);
    if (!this._tex.has(t.type)) this._tex.set(t.type, emojiTexture(look.icon, look.color));
    const icon = new THREE.Sprite(new THREE.SpriteMaterial({ map: this._tex.get(t.type), transparent: true, depthWrite: false }));
    icon.scale.set(3.2, 3.2, 1); icon.position.y = 3.1; g.add(icon);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.9, 34, 16, 1, true),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    beam.position.y = 17; g.add(beam);
    const ground = this.hAt(t.x, t.y);
    g.position.copy(this.V(t.x, t.y, ground + 2.2));
    this.tokenGroup.add(g);
    this.tokens.set(t.id, { group: g, orb, icon, beam, base: g.position.y, popT: null, phase: (t.x + t.y) % 6.28 });
  }

  _dropToken(id) {
    const t = this.tokens.get(id);
    if (!t) return;
    this.tokenGroup.remove(t.group);
    t.group.traverse((o) => { o.geometry?.dispose(); if (o.material && o.material.map == null) o.material.dispose?.(); else o.material?.dispose?.(); });
    this.tokens.delete(id);
  }

  update(time, dt) {
    for (const o of this.animated) {
      const k = o.userData.kind;
      if (k === 'balloon') {
        o.position.y = o.userData.baseY + Math.sin(time * 0.9 + o.userData.phase) * 0.6;
        o.rotation.z = Math.sin(time * 0.6 + o.userData.phase) * 0.05;
      } else if (k === 'windmill' && o.userData.blades) o.userData.blades.rotation.z += dt * 0.9;
      else if (k === 'ship') { o.rotation.z = Math.sin(time * 0.8) * 0.03; o.position.y = o.userData.baseY + Math.sin(time * 1.1) * 0.12; }
      else if (k === 'rocket' && o.userData.flame) o.userData.flame.scale.y = 0.85 + 0.3 * Math.abs(Math.sin(time * 9));
      else if (k === 'volcano') {
        for (const s of o.userData.smoke || []) {
          const p = (time * 0.07 + s.userData.phase) % 1;
          s.position.set(Math.sin(p * 9 + s.userData.phase * 6) * 2.5, 3 + p * 38, Math.cos(p * 7) * 2);
          const sc = 6 + p * 22; s.scale.set(sc, sc, 1);
          s.material.opacity = 0.7 * (1 - p) * Math.min(1, p * 6);
        }
      } else if (k === 'dino') o.rotation.y += Math.sin(time * 0.5) * 0.0008;
    }
    for (const [id, t] of this.tokens) {
      t.group.position.y = t.base + Math.sin(time * 2 + t.phase) * 0.45;
      t.orb.rotation.y += dt * 1.6;
      t.beam.material.opacity = 0.16 + 0.08 * Math.sin(time * 3 + t.phase);
      if (t.popT != null) {
        t.popT += dt;
        const s = 1 + t.popT * 4;
        t.group.scale.setScalar(s);
        t.orb.material.opacity = Math.max(0, 0.9 - t.popT * 2);
        t.icon.material.opacity = Math.max(0, 1 - t.popT * 2);
        t.beam.material.opacity = Math.max(0, 0.2 - t.popT);
        if (t.popT > 0.55) this._dropToken(id);
      }
    }
  }
}
